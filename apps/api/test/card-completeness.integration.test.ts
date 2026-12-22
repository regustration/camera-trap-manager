// R1 (review 01 and 02): a card leaves the to-do list only when every picked file is accounted for, and a retry of the
// same card is a different act from the next card. Each case builds its own A01–A04 outing.
import { LocalStorage } from "@ctm/core";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const samples = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../tmp");
const FILE_A = join(samples, "bushnell-07090001.MOV");
const FILE_B = join(samples, "bushnell-07220012.MOV");
const { prisma, up } = await connect();
const run = up && existsSync(FILE_A) && existsSync(FILE_B);

describe.skipIf(!run)("card completeness and retry versus next card", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let cookie: Record<"admin" | "editor" | "viewer" | "outsider", string>;
  let ids: string[];
  let visits: Record<string, string>;
  const bytes: Record<string, Buffer> = {};
  const lm = { a: 1_700_000_000_000, b: 1_700_000_000_001 };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-card-"));
    bytes.a = await readFile(FILE_A);
    bytes.b = await readFile(FILE_B);
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  const call = (who: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    app.inject({ method, url, headers: { cookie: who }, ...(payload === undefined ? {} : { payload: payload as object }) });

  beforeEach(async () => {
    await truncateAll(prisma);
    await rm(root, { recursive: true, force: true });
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    cookie = {
      admin: await login(app, "admin@example.com"),
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
    const extra: string[] = [];
    for (const name of ["cam-a2", "cam-a3", "cam-a4"]) {
      const camera = await prisma.camera.create({ data: { projectId: w.projectA.id, name, brand: "BROWNING" } });
      extra.push((await prisma.deployment.create({ data: { projectId: w.projectA.id, cameraId: camera.id, timezone: "Asia/Taipei" } })).id);
    }
    ids = [w.depA.id, ...extra];
    await prisma.deployment.updateMany({ where: { id: { in: ids } }, data: { retrievalMonths: 2, nextRetrievalOn: new Date("2026-05-01T00:00:00Z") } });
    const trip = (await call(cookie.admin, "POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn: "2026-05-10", deploymentIds: ids })).json() as {
      visits: { id: string; deploymentId: string }[];
    };
    visits = Object.fromEntries(trip.visits.map((v) => [v.deploymentId, v.id]));
    for (const [i, dep] of ids.entries()) {
      const result = i === 2 ? "NO_DATA" : i === 3 ? "NOT_REACHED" : "COLLECTED";
      await call(cookie.admin, "PUT", `/api/visits/${visits[dep]}`, { version: 0, actualOn: "2026-05-10", result, sdSwapped: true, batterySwapped: false, issues: [], scheduleAfter: "ACTIVE" });
    }
  });

  const recovery = async () =>
    (await call(cookie.viewer, "GET", `/api/projects/${w.projectA.id}/recovery`)).json() as {
      pending: { deploymentId: string; importState: string; importBatch: { id: string; missing: number; expected: number | null } | null }[];
      counts: Record<string, number>;
      imported: number;
    };
  const stateOf = async (dep: string) => (await recovery()).pending.find((p) => p.deploymentId === dep)?.importState ?? "imported";
  const start = (dep: string, body: object, who = cookie.admin) => call(who, "POST", `/api/deployments/${dep}/import-batches`, body);
  const send = (batchId: string, name: string, which: "a" | "b" | "text", who = cookie.admin) => {
    const body = which === "text" ? Buffer.from("not a video") : bytes[which]!;
    const stamp = which === "text" ? 1_700_000_000_009 : lm[which];
    return app.inject({
      method: "PUT",
      url: `/api/import-batches/${batchId}/files?name=${encodeURIComponent(name)}&size=${body.length}&lastModified=${stamp}`,
      headers: { cookie: who, "content-type": "application/octet-stream" },
      payload: body,
    });
  };
  const listed = (name: string, which: "a" | "b" | "text") => ({
    name,
    size: which === "text" ? 11 : bytes[which]!.length,
    lastModified: which === "text" ? 1_700_000_000_009 : lm[which],
  });
  const finish = (batchId: string) => call(cookie.admin, "POST", `/api/import-batches/${batchId}/finish`);

  it("every picked file failing keeps the card waiting and counts it once", async () => {
    const files = [listed("one.txt", "text"), listed("two.txt", "text")];
    const batchId = (await start(ids[0]!, { visitId: visits[ids[0]!], files })).json().batchId as string;
    expect((await send(batchId, "one.txt", "text")).statusCode).toBe(415);
    expect((await send(batchId, "two.txt", "text")).statusCode).toBe(415);
    expect((await finish(batchId)).json()).toMatchObject({ imported: 0, expected: 2, missing: 2, complete: false });
    expect(await stateOf(ids[0]!)).toBe("failed");
    expect((await recovery()).counts).toMatchObject({ none: 1, failed: 1 }); // A01 failed, A02 untouched
  });

  it("a file that never left the browser (cancelled) keeps the card partial, and a retry of the missing file completes only that card", async () => {
    const files = [listed("a.MOV", "a"), listed("b.MOV", "b")];
    const batchId = (await start(ids[0]!, { visitId: visits[ids[0]!], files })).json().batchId as string;
    expect((await send(batchId, "a.MOV", "a")).json()).toMatchObject({ status: "imported" });
    const first = await finish(batchId); // b.MOV was never sent
    expect(first.json()).toMatchObject({ imported: 1, expected: 2, missing: 1, complete: false });
    expect(await stateOf(ids[0]!)).toBe("partial");
    expect(await stateOf(ids[1]!)).toBe("none");

    // restart: the same facts come back from the database
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    cookie.admin = await login(app, "admin@example.com");
    cookie.viewer = await login(app, "viewer@example.com");
    expect(await stateOf(ids[0]!)).toBe("partial");

    // retrying with only the missing file does not shrink the expected list
    const retry = await start(ids[0]!, { visitId: visits[ids[0]!], retryBatchId: batchId, files: [listed("b.MOV", "b")] });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toMatchObject({ batchId, resumed: true });
    expect(await prisma.uploadItem.count({ where: { batchId } })).toBe(2);
    expect((await send(batchId, "b.MOV", "b")).json()).toMatchObject({ status: "imported" });
    expect((await finish(batchId)).json()).toMatchObject({ imported: 2, expected: 2, missing: 0, complete: true });
    expect(await stateOf(ids[0]!)).toBe("imported");
    expect(await stateOf(ids[1]!)).toBe("none"); // only this card was cleared
    expect(await prisma.media.count({ where: { batchId } })).toBe(2);
  });

  it("sending the same file again does not count it twice, and a duplicate of a stored file is accounted for", async () => {
    const batchId = (await start(ids[0]!, { visitId: visits[ids[0]!], files: [listed("a.MOV", "a")] })).json().batchId as string;
    expect((await send(batchId, "a.MOV", "a")).json()).toMatchObject({ status: "imported" });
    expect((await send(batchId, "a.MOV", "a")).json()).toMatchObject({ status: "duplicate" });
    expect(await prisma.uploadItem.findMany({ where: { batchId }, select: { state: true, attempts: true } })).toEqual([{ state: "IMPORTED", attempts: 2 }]);
    expect((await finish(batchId)).json()).toMatchObject({ expected: 1, missing: 0, complete: true });
    // the same card file in another card of the same camera: the server finds it stored, which accounts for it
    const second = (await start(ids[0]!, { files: [listed("a.MOV", "a")] })).json().batchId as string;
    expect((await send(second, "a.MOV", "a")).json()).toMatchObject({ status: "duplicate" });
    expect((await finish(second)).json()).toMatchObject({ imported: 0, expected: 1, missing: 0, complete: true });
  });

  it("two files of the same name but different size are two entries", async () => {
    const files = [listed("IMG_1.MOV", "a"), listed("IMG_1.MOV", "b")];
    const batchId = (await start(ids[0]!, { visitId: visits[ids[0]!], files })).json().batchId as string;
    expect(await prisma.uploadItem.count({ where: { batchId } })).toBe(2);
    await send(batchId, "IMG_1.MOV", "a");
    expect((await finish(batchId)).json()).toMatchObject({ expected: 2, missing: 1 });
  });

  it("retry is explicit: a visit that has a batch refuses a bare start, another day, and a batch id that is not its own", async () => {
    const batchId = (await start(ids[0]!, { visitId: visits[ids[0]!], files: [listed("a.MOV", "a")] })).json().batchId as string;
    await send(batchId, "a.MOV", "a");
    await finish(batchId);
    expect(await stateOf(ids[0]!)).toBe("imported");
    const bare = await start(ids[0]!, { visitId: visits[ids[0]!] });
    expect(bare.statusCode).toBe(409);
    expect(bare.json()).toMatchObject({ error: "visit_has_batch", state: "imported" });
    const other = await start(ids[0]!, { visitId: visits[ids[0]!], retrievedOn: "2026-12-31", retryBatchId: batchId });
    expect(other.statusCode).toBe(409); // complete already; nothing to retry
    const stranger = await start(ids[0]!, { visitId: visits[ids[0]!], retryBatchId: "0197f000-0000-7000-8000-000000000000" });
    expect(stranger.statusCode).toBe(409);
    expect(await prisma.importBatch.count()).toBe(1);
  });

  it("a retry of an unfinished card with a different day needs a yes and keeps the batch day", async () => {
    const batchId = (await start(ids[0]!, { visitId: visits[ids[0]!], files: [listed("a.MOV", "a"), listed("b.MOV", "b")] })).json().batchId as string;
    await send(batchId, "a.MOV", "a");
    await finish(batchId);
    const clash = await start(ids[0]!, { visitId: visits[ids[0]!], retryBatchId: batchId, retrievedOn: "2026-12-31" });
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toMatchObject({ error: "date_mismatch", visitDay: "2026-05-10", batchDay: "2026-12-31" });
    expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } })).status).not.toBe("UPLOADING");
  });

  it("an archived batch is not reopened by a retry", async () => {
    const batchId = (await start(ids[0]!, { visitId: visits[ids[0]!], files: [listed("a.MOV", "a"), listed("b.MOV", "b")] })).json().batchId as string;
    await send(batchId, "a.MOV", "a");
    await finish(batchId);
    await prisma.importBatch.update({ where: { id: batchId }, data: { curation: "ARCHIVED" } });
    const r = await start(ids[0]!, { visitId: visits[ids[0]!], retryBatchId: batchId });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe("batch_archived");
    expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } })).status).not.toBe("UPLOADING");
  });

  it("two screens starting the same visit at once leave exactly one batch and one link", async () => {
    const body = { visitId: visits[ids[1]!], files: [listed("a.MOV", "a")] };
    const results = await Promise.all([start(ids[1]!, body), start(ids[1]!, body), start(ids[1]!, body)]);
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(2);
    expect(await prisma.importBatch.count({ where: { deploymentId: ids[1]! } })).toBe(1);
    expect(await prisma.fieldVisit.count({ where: { importBatchId: { not: null } } })).toBe(1);
  });

  it("the web upload and an inbox assignment racing for one visit leave one link", async () => {
    const inbox = await prisma.importBatch.create({ data: { projectId: w.projectA.id, inboxFolder: "SD1", source: "LOCAL_INBOX", status: "PENDING_ASSIGN", fileCount: 1 } });
    const [web, assign] = await Promise.all([
      start(ids[1]!, { visitId: visits[ids[1]!], files: [listed("a.MOV", "a")] }),
      call(cookie.admin, "POST", `/api/import-batches/${inbox.id}/assign`, { deploymentId: ids[1], visitId: visits[ids[1]!] }),
    ]);
    expect([web.statusCode, assign.statusCode].filter((c) => c < 300)).toHaveLength(1);
    expect(await prisma.fieldVisit.count({ where: { importBatchId: { not: null } } })).toBe(1);
    // whichever lost left nothing half-bound: no batch of this deployment is orphaned from the winner's visit
    const bound = await prisma.fieldVisit.findUniqueOrThrow({ where: { id: visits[ids[1]!]! } });
    expect(bound.importBatchId).not.toBeNull();
  });

  it("an inbox card with a failed or vanished file is partial; all files imported or duplicate is complete", async () => {
    const batch = await prisma.importBatch.create({
      data: { deploymentId: ids[1]!, projectId: w.projectA.id, inboxFolder: "SD1", source: "LOCAL_INBOX", status: "DONE", retrievedOn: new Date("2026-05-10T00:00:00Z"), fileCount: 3 },
    });
    await prisma.media.create({ data: { ...plainMedia(ids[1]!), batchId: batch.id } });
    const file = (relPath: string, state: "IMPORTED" | "DUPLICATE" | "FAILED" | "IGNORED") =>
      prisma.inboxFile.create({ data: { batchId: batch.id, source: "LOCAL", ref: relPath, relPath, sizeBytes: 10n, mtime: new Date("2026-05-10T00:00:00Z"), state } });
    await file("a", "IMPORTED");
    await file("b", "DUPLICATE");
    const failed = await file("c", "FAILED");
    expect((await call(cookie.admin, "POST", `/api/visits/${visits[ids[1]!]}/import-link`, { batchId: batch.id })).statusCode).toBe(200);
    expect(await stateOf(ids[1]!)).toBe("partial");
    await prisma.inboxFile.update({ where: { id: failed.id }, data: { state: "IGNORED" } });
    expect(await stateOf(ids[1]!)).toBe("partial"); // vanished source: left for a person to check
    await prisma.inboxFile.update({ where: { id: failed.id }, data: { state: "IMPORTED" } });
    expect(await stateOf(ids[1]!)).toBe("imported");
  });

  it("a batch that predates the file records awaits explicit verification", async () => {
    const legacy = await prisma.importBatch.create({ data: { deploymentId: ids[1]!, status: "DONE", source: "WEB", retrievedOn: new Date("2026-05-10T00:00:00Z") } });
    await prisma.media.create({ data: { ...plainMedia(ids[1]!), batchId: legacy.id } });
    await call(cookie.admin, "POST", `/api/visits/${visits[ids[1]!]}/import-link`, { batchId: legacy.id });
    const r = (await call(cookie.admin, "GET", `/api/trips/${(await prisma.fieldVisit.findUniqueOrThrow({ where: { id: visits[ids[1]!]! } })).tripId}`)).json() as {
      visits: { id: string; importState: string; importBatch: { verifiable: boolean } }[];
    };
    const v = r.visits.find((x) => x.id === visits[ids[1]!])!;
    expect(v.importState).toBe("unverified");
    expect(v.importBatch.verifiable).toBe(false);
    expect((await call(cookie.viewer, "POST", `/api/visits/${visits[ids[1]!]}/verify-import`, { batchId: legacy.id })).statusCode).toBe(403);
    expect((await call(cookie.admin, "POST", `/api/visits/${visits[ids[1]!]}/verify-import`, { batchId: legacy.id })).statusCode).toBe(200);
    expect(await stateOf(ids[1]!)).toBe("imported");
  });

  it("only project administrators start or retry an upload; a visit of another project is refused", async () => {
    const body = { visitId: visits[ids[0]!], files: [listed("a.MOV", "a")] };
    expect((await start(ids[0]!, body, cookie.editor)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await start(ids[0]!, body, cookie.viewer)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await start(ids[0]!, body, cookie.outsider)).statusCode).toBe(404);
    expect(await prisma.importBatch.count()).toBe(0);
    // a visit id of the right project sent against a deployment of the other project is not a valid visit there
    const crossed = await call(cookie.outsider, "POST", `/api/deployments/${w.depB.id}/import-batches`, { visitId: visits[ids[0]!] });
    expect(crossed.statusCode).toBe(400);
  });
});
