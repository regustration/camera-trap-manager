// R0 regression cases for the 4e9149d..fb511e5 review (report in git history: docs/codex-review-4e9149d.md). Each case builds its own data
// (the A01–A04 outing of recovery.integration.test.ts) and does not depend on another case or on test order.
// T01 → review 01, T02 → 02, T03a/T03b → 03, T11 → 11.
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
const SAMPLE_A = join(samples, "bushnell-07090001.MOV");
const { prisma, up } = await connect();
const haveSample = existsSync(SAMPLE_A);

describe.skipIf(!up)("review R0 regression cases", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let admin: string;
  let ids: string[];
  let visits: Record<string, string>;
  let sample: Buffer;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-r0-"));
    if (haveSample) sample = await readFile(SAMPLE_A);
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    app.inject({ method, url, headers: { cookie: admin }, ...(payload === undefined ? {} : { payload: payload as object }) });

  beforeEach(async () => {
    await truncateAll(prisma);
    await rm(root, { recursive: true, force: true });
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    admin = await login(app, "admin@example.com");
    const extra: string[] = [];
    for (const name of ["cam-a2", "cam-a3", "cam-a4"]) {
      const camera = await prisma.camera.create({ data: { projectId: w.projectA.id, name, brand: "BROWNING" } });
      extra.push((await prisma.deployment.create({ data: { projectId: w.projectA.id, cameraId: camera.id, timezone: "Asia/Taipei" } })).id);
    }
    ids = [w.depA.id, ...extra];
    await prisma.deployment.updateMany({ where: { id: { in: ids } }, data: { retrievalMonths: 2, nextRetrievalOn: new Date("2026-05-01T00:00:00Z") } });
    const trip = (await call("POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn: "2026-05-10", deploymentIds: ids })).json() as {
      visits: { id: string; deploymentId: string }[];
    };
    visits = Object.fromEntries(trip.visits.map((v) => [v.deploymentId, v.id]));
  });

  const save = (dep: string, version: number, over: object = {}) =>
    call("PUT", `/api/visits/${visits[dep]}`, { version, actualOn: "2026-05-10", result: "COLLECTED", sdSwapped: true, batterySwapped: false, issues: [], scheduleAfter: "ACTIVE", ...over });
  const depRow = (id: string) => prisma.deployment.findUniqueOrThrow({ where: { id } });
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  const recovery = async () =>
    (await call("GET", `/api/projects/${w.projectA.id}/recovery`)).json() as { pending: { deploymentId: string; importState: string; importBatch: { id: string } | null }[] };
  const stateOf = async (dep: string) => (await recovery()).pending.find((p) => p.deploymentId === dep)?.importState ?? "imported";
  const upload = (batchId: string, name: string, body: Buffer, extra = "") =>
    app.inject({
      method: "PUT",
      url: `/api/import-batches/${batchId}/files?name=${encodeURIComponent(name)}${extra}`,
      headers: { cookie: admin, "content-type": "application/octet-stream" },
      payload: body,
    });

  // T01 → review 01: a card is done only when every picked file is accounted for.
  it.skipIf(!haveSample)("T01: one file imported and one refused (415) leaves the card on the to-do list, short one file", async () => {
    expect((await save(ids[0]!, 0)).statusCode).toBe(200);
    const start = await call("POST", `/api/deployments/${ids[0]}/import-batches`, {
      visitId: visits[ids[0]!],
      files: [
        { name: "good.MOV", size: sample.length, lastModified: 1_700_000_000_000 },
        { name: "notes.txt", size: 10, lastModified: 1_700_000_000_001 },
      ],
    });
    expect(start.statusCode).toBe(201);
    const batchId = start.json().batchId as string;
    expect((await upload(batchId, "good.MOV", sample, `&size=${sample.length}&lastModified=1700000000000`)).json()).toMatchObject({ status: "imported" });
    expect((await upload(batchId, "notes.txt", Buffer.from("not video"), "&size=10&lastModified=1700000000001")).statusCode).toBe(415);
    const finished = await call("POST", `/api/import-batches/${batchId}/finish`);
    expect(finished.statusCode).toBe(200);
    // the received file is usable
    expect(await prisma.media.count({ where: { batchId } })).toBe(1);
    // ...but the card is not finished
    expect(await stateOf(ids[0]!)).not.toBe("imported");
    const row = (await recovery()).pending.find((p) => p.deploymentId === ids[0]);
    expect(row?.importBatch).toMatchObject({ id: batchId, missing: 1 });
  });

  // T02 → review 02: a finished card cannot be reopened by sending another day for the same visit.
  it.skipIf(!haveSample)("T02: a finished batch of the visit refuses a second start for another day and stays untouched", async () => {
    expect((await save(ids[0]!, 0)).statusCode).toBe(200);
    const start = await call("POST", `/api/deployments/${ids[0]}/import-batches`, {
      visitId: visits[ids[0]!],
      files: [{ name: "good.MOV", size: sample.length, lastModified: 1_700_000_000_000 }],
    });
    const batchId = start.json().batchId as string;
    await upload(batchId, "good.MOV", sample, `&size=${sample.length}&lastModified=1700000000000`);
    await call("POST", `/api/import-batches/${batchId}/finish`);
    const before = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
    expect(await stateOf(ids[0]!)).toBe("imported");

    const again = await call("POST", `/api/deployments/${ids[0]}/import-batches`, { visitId: visits[ids[0]!], retrievedOn: "2026-12-31" });
    expect(again.statusCode).toBe(409);
    expect(again.json().resumed).toBeUndefined();
    const after = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
    expect(after.status).toBe(before.status);
    expect(day(after.retrievedOn)).toBe(day(before.retrievedOn));
    expect(await prisma.importBatch.count()).toBe(1);
    expect(await prisma.media.count({ where: { batchId } })).toBe(1);
  });

  // T03a → review 03: saving the notes of an old visit must not move a schedule that was changed by hand afterwards.
  it("T03a: editing only the notes keeps a later hand-made reschedule", async () => {
    const first = await save(ids[0]!, 0);
    expect(first.statusCode).toBe(200);
    expect(day((await depRow(ids[0]!)).nextRetrievalOn)).toBe("2026-07-10"); // 5/10 + 2 months
    const manual = await call("PATCH", `/api/deployments/${ids[0]}/schedule`, { nextRetrievalOn: "2026-08-20" });
    expect(manual.statusCode).toBe(200);
    const changesBefore = await prisma.scheduleChange.count({ where: { deploymentId: ids[0]! } });
    // the form of the day sends every field back, with the visit's own stored next day
    const resave = await save(ids[0]!, 1, { nextRetrievalOn: "2026-07-10", notes: "電池蓋更換" });
    expect(resave.statusCode).toBe(200);
    expect(resave.json().notes).toBe("電池蓋更換");
    expect(day((await depRow(ids[0]!)).nextRetrievalOn)).toBe("2026-08-20");
    expect(await prisma.scheduleChange.count({ where: { deploymentId: ids[0]! } })).toBe(changesBefore);
  });

  // T03b → review 03: correcting a visit to "not reached" gives the earlier schedule back.
  it("T03b: collected, then corrected to not reached, brings the 5/1 due day and the last visit back", async () => {
    expect((await save(ids[3]!, 0)).statusCode).toBe(200);
    expect(day((await depRow(ids[3]!)).nextRetrievalOn)).toBe("2026-07-10");
    const fix = await save(ids[3]!, 1, { result: "NOT_REACHED", scheduleAfter: "ACTIVE", nextRetrievalOn: undefined });
    expect(fix.statusCode).toBe(200);
    const dep = await depRow(ids[3]!);
    expect(day(dep.nextRetrievalOn)).toBe("2026-05-01");
    expect(day(dep.lastVisitOn)).toBeNull();
  });

  // T11 → review 11: history blocks deleting a deployment with a clear 409, and nothing is lost.
  it("T11: deleting a deployment that has an inspection and no media answers 409 and keeps everything", async () => {
    expect((await save(ids[2]!, 0, { result: "NO_DATA" })).statusCode).toBe(200);
    const res = await call("DELETE", `/api/deployments/${ids[2]}`);
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toMatch(/巡檢|出勤/);
    expect(await prisma.deployment.count({ where: { id: ids[2]! } })).toBe(1);
    expect(await prisma.fieldVisit.count({ where: { deploymentId: ids[2]! } })).toBe(1);
    expect(await prisma.scheduleChange.count({ where: { deploymentId: ids[2]! } })).toBeGreaterThan(0);
    expect(await prisma.media.count({ where: { deploymentId: ids[2]! } })).toBe(0);
    void plainMedia;
  });
});
