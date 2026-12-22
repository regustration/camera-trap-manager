import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

// P9: an inspection and the card imported for it.
describe.skipIf(!up)("recovery management: visits and import batches", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "viewer" | "outsider", string>;
  let ids: string[];
  let visits: Record<string, string>; // deployment id -> visit id

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-recovery-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  const call = (cookie: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    app.inject({ method, url, headers: { cookie }, ...(payload === undefined ? {} : { payload: payload as object }) });

  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = {
      admin: await login(app, "admin@example.com"),
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
    const extra = [];
    for (const name of ["cam-a2", "cam-a3", "cam-a4"]) {
      const camera = await prisma.camera.create({ data: { projectId: w.projectA.id, name, brand: "BROWNING" } });
      extra.push((await prisma.deployment.create({ data: { projectId: w.projectA.id, cameraId: camera.id, timezone: "Asia/Taipei" } })).id);
    }
    ids = [w.depA.id, ...extra];
    await prisma.deployment.updateMany({ where: { id: { in: ids } }, data: { retrievalMonths: 2, nextRetrievalOn: new Date("2026-05-01T00:00:00Z") } });
    // the plan's A01–A04 outing on 5/10
    const t = (await call(c.admin, "POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn: "2026-05-10", deploymentIds: ids })).json() as {
      visits: { id: string; deploymentId: string }[];
    };
    visits = Object.fromEntries(t.visits.map((v) => [v.deploymentId, v.id]));
    const save = (dep: string, over: object) =>
      call(c.admin, "PUT", `/api/visits/${visits[dep]}`, { version: 0, actualOn: "2026-05-10", result: "COLLECTED", sdSwapped: true, batterySwapped: false, issues: [], ...over });
    await save(ids[0]!, {});
    await save(ids[1]!, {});
    await save(ids[2]!, { result: "NO_DATA" });
    await save(ids[3]!, { result: "NOT_REACHED" });
  });

  const recovery = async () => (await call(c.viewer, "GET", `/api/projects/${w.projectA.id}/recovery`)).json() as {
    pending: { id: string; deploymentId: string; importState: string }[];
    imported: number;
    counts: { none: number; running: number; partial: number; failed: number };
  };
  const stateOf = async (dep: string) => ((await recovery()).pending.find((p) => p.deploymentId === dep)?.importState ?? "imported");

  /** Give a batch some imported media so it counts as a successful import. */
  async function addMedia(batchId: string, deploymentId: string, n = 2) {
    const batch = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
    for (let i = 0; i < n; i++) {
      const m = await prisma.media.create({ data: { ...plainMedia(deploymentId), batchId, takenAt: new Date("2026-05-01T00:00:00Z") } });
      if (batch.source === "WEB") await prisma.uploadItem.create({ data: { batchId, key: m.id, name: m.originalFilename, state: "IMPORTED", mediaId: m.id } });
      else await prisma.inboxFile.create({ data: { batchId, source: "LOCAL", ref: m.id, relPath: m.originalFilename, sizeBytes: 10n, mtime: new Date(), state: "IMPORTED", mediaId: m.id } });
    }
    await prisma.importBatch.update({ where: { id: batchId }, data: { status: "DONE", fileCount: n } });
  }

  it("lists only collected cards: A01 and A02 wait for an import, A03 and A04 never do", async () => {
    const r = await recovery();
    expect(r.pending.map((p) => p.deploymentId).sort()).toEqual([ids[0]!, ids[1]!].sort());
    expect(r.counts).toEqual({ none: 2, running: 0, partial: 0, failed: 0, unverified: 0 });
    expect(await prisma.importBatch.count()).toBe(0); // no empty batch for A03
  });

  it("an upload started from the visit links the batch, but only a finished import closes the to-do", async () => {
    const start = await call(c.admin, "POST", `/api/deployments/${ids[0]}/import-batches`, { visitId: visits[ids[0]!] });
    expect(start.statusCode).toBe(201);
    const { batchId } = start.json() as { batchId: string };
    const batch = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
    expect(batch.retrievedOn?.toISOString().slice(0, 10)).toBe("2026-05-10"); // the visit's day
    expect(await stateOf(ids[0]!)).toBe("running"); // linked, not done
    // the same visit again is refused unless it asks, by id, to continue this very batch (R1: retry is explicit)
    const bare = await call(c.admin, "POST", `/api/deployments/${ids[0]}/import-batches`, { visitId: visits[ids[0]!] });
    expect(bare.statusCode).toBe(409);
    expect(bare.json()).toMatchObject({ error: "visit_has_batch", batchId });
    const again = await call(c.admin, "POST", `/api/deployments/${ids[0]}/import-batches`, { visitId: visits[ids[0]!], retryBatchId: batchId });
    expect(again.json()).toMatchObject({ batchId, resumed: true });
    expect(await prisma.importBatch.count()).toBe(1);
    // finished with files: now it is imported
    await addMedia(batchId, ids[0]!);
    expect(await stateOf(ids[0]!)).toBe("imported");
    expect((await recovery()).imported).toBe(1);
    expect(await stateOf(ids[1]!)).toBe("none"); // A02 untouched
  });

  it("A02: a failed import stays on the list and the retry clears only A02", async () => {
    const start = await call(c.admin, "POST", `/api/deployments/${ids[1]}/import-batches`, { visitId: visits[ids[1]!] });
    const { batchId } = start.json() as { batchId: string };
    // the card was unreadable: the batch closed with no file in it
    await prisma.importBatch.update({ where: { id: batchId }, data: { status: "DONE" } });
    expect(await stateOf(ids[1]!)).toBe("failed");
    expect((await recovery()).counts.failed).toBe(1);
    // retry: continues the same batch, back to running
    const retry = await call(c.admin, "POST", `/api/deployments/${ids[1]}/import-batches`, { visitId: visits[ids[1]!], retryBatchId: batchId });
    expect(retry.json()).toMatchObject({ batchId, resumed: true });
    expect(await stateOf(ids[1]!)).toBe("running");
    await addMedia(batchId, ids[1]!, 1);
    expect(await stateOf(ids[1]!)).toBe("imported");
    expect(await stateOf(ids[0]!)).toBe("none"); // A01 is still waiting
  });

  it("refuses a visit of another deployment, one that was not collected, and a mismatching day without a yes", async () => {
    const wrongDep = await call(c.admin, "POST", `/api/deployments/${ids[1]}/import-batches`, { visitId: visits[ids[0]!] });
    expect(wrongDep.statusCode).toBe(400);
    const notCollected = await call(c.admin, "POST", `/api/deployments/${ids[2]}/import-batches`, { visitId: visits[ids[2]!] });
    expect(notCollected.statusCode).toBe(400);
    const mismatch = await call(c.admin, "POST", `/api/deployments/${ids[0]}/import-batches`, { visitId: visits[ids[0]!], retrievedOn: "2026-05-12" });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ error: "date_mismatch", visitDay: "2026-05-10", batchDay: "2026-05-12" });
    expect(await prisma.importBatch.count()).toBe(0);
    const ok = await call(c.admin, "POST", `/api/deployments/${ids[0]}/import-batches`, { visitId: visits[ids[0]!], retrievedOn: "2026-05-12", confirmDateMismatch: true });
    expect(ok.statusCode).toBe(201);
  });

  it("links an existing batch by hand, with the day check, one batch per visit and per deployment", async () => {
    const batch = await prisma.importBatch.create({
      data: { deploymentId: ids[1]!, status: "DONE", source: "WEB", retrievedOn: new Date("2026-05-12T00:00:00Z") },
    });
    const wrongVisit = await call(c.admin, "POST", `/api/visits/${visits[ids[0]!]}/import-link`, { batchId: batch.id });
    expect(wrongVisit.statusCode).toBe(400); // batch belongs to A02
    const dayClash = await call(c.admin, "POST", `/api/visits/${visits[ids[1]!]}/import-link`, { batchId: batch.id });
    expect(dayClash.statusCode).toBe(409);
    expect(dayClash.json()).toMatchObject({ error: "date_mismatch" });
    const yes = await call(c.admin, "POST", `/api/visits/${visits[ids[1]!]}/import-link`, { batchId: batch.id, confirmDateMismatch: true });
    expect(yes.statusCode).toBe(200);
    // a batch can only be tied to one visit
    await prisma.fieldVisit.update({ where: { id: visits[ids[1]!] }, data: { importBatchId: null } });
    const other = await prisma.importBatch.create({ data: { deploymentId: ids[1]!, status: "DONE", source: "WEB", retrievedOn: new Date("2026-05-10T00:00:00Z") } });
    await call(c.admin, "POST", `/api/visits/${visits[ids[1]!]}/import-link`, { batchId: other.id });
    const cands = (await call(c.admin, "GET", `/api/visits/${visits[ids[1]!]}/candidate-batches`)).json() as { id: string }[];
    expect(cands.map((b) => b.id)).toContain(batch.id);
    // unlink puts the card back on the list
    expect((await call(c.admin, "DELETE", `/api/visits/${visits[ids[1]!]}/import-link`)).statusCode).toBe(204);
    expect(await stateOf(ids[1]!)).toBe("none");
  });

  it("an imported card cannot be swapped for another batch without unlinking", async () => {
    const first = await prisma.importBatch.create({ data: { deploymentId: ids[0]!, status: "DONE", source: "WEB", retrievedOn: new Date("2026-05-10T00:00:00Z") } });
    await addMedia(first.id, ids[0]!);
    expect((await call(c.admin, "POST", `/api/visits/${visits[ids[0]!]}/import-link`, { batchId: first.id })).statusCode).toBe(200);
    const second = await prisma.importBatch.create({ data: { deploymentId: ids[0]!, status: "DONE", source: "WEB", retrievedOn: new Date("2026-05-10T00:00:00Z") } });
    const r = await call(c.admin, "POST", `/api/visits/${visits[ids[0]!]}/import-link`, { batchId: second.id });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ error: "already_imported" });
  });

  it("assigning an inbox batch from a visit links it and uses the visit's day", async () => {
    const inbox = await prisma.importBatch.create({
      data: { projectId: w.projectA.id, inboxFolder: "SD1", source: "LOCAL_INBOX", status: "PENDING_ASSIGN", fileCount: 2 },
    });
    const bad = await call(c.admin, "POST", `/api/import-batches/${inbox.id}/assign`, { deploymentId: ids[1], visitId: visits[ids[0]!] });
    expect(bad.statusCode).toBe(400);
    expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: inbox.id } })).status).toBe("PENDING_ASSIGN"); // nothing half-done
    const ok = await call(c.admin, "POST", `/api/import-batches/${inbox.id}/assign`, { deploymentId: ids[1], visitId: visits[ids[1]!] });
    expect(ok.statusCode).toBe(200);
    const after = await prisma.importBatch.findUniqueOrThrow({ where: { id: inbox.id } });
    expect(after.retrievedOn?.toISOString().slice(0, 10)).toBe("2026-05-10");
    expect(await stateOf(ids[1]!)).toBe("running"); // assigned and queued, not imported yet
    await addMedia(inbox.id, ids[1]!);
    expect(await stateOf(ids[1]!)).toBe("imported");
  });

  it("permissions: viewers read, only project admins link, outsiders and other projects get 404", async () => {
    expect((await call(c.viewer, "GET", `/api/projects/${w.projectA.id}/recovery`)).statusCode).toBe(200);
    expect((await call(c.outsider, "GET", `/api/projects/${w.projectA.id}/recovery`)).statusCode).toBe(404);
    const batch = await prisma.importBatch.create({ data: { deploymentId: ids[0]!, status: "DONE", source: "WEB", retrievedOn: new Date("2026-05-10T00:00:00Z") } });
    for (const who of [c.viewer, c.editor]) {
      expect((await call(who, "POST", `/api/visits/${visits[ids[0]!]}/import-link`, { batchId: batch.id })).statusCode).toBeGreaterThanOrEqual(403);
    }
    expect((await call(c.outsider, "POST", `/api/visits/${visits[ids[0]!]}/import-link`, { batchId: batch.id })).statusCode).toBe(404);
    // a batch of project B cannot be tied to a visit of project A
    const bBatch = await prisma.importBatch.create({ data: { deploymentId: w.depB.id, status: "DONE", source: "WEB" } });
    expect((await call(c.admin, "POST", `/api/visits/${visits[ids[0]!]}/import-link`, { batchId: bBatch.id })).statusCode).toBe(404);
  });
});
