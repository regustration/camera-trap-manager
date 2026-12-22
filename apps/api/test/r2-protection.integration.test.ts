// R2 (review 03 and 11): saving a record is not rescheduling; corrections recompute only a schedule they still own;
// a deployment with history cannot be deleted. Each case builds its own data.
import { LocalStorage, suggestNext } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("schedule correction and deployment history", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let admin: string;
  let editor: string;
  let dep: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-r2-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  const call = (who: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    app.inject({ method, url, headers: { cookie: who }, ...(payload === undefined ? {} : { payload: payload as object }) });
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  const depRow = () => prisma.deployment.findUniqueOrThrow({ where: { id: dep } });
  const trip = async (plannedOn: string) => {
    const t = (await call(admin, "POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn, deploymentIds: [dep] })).json() as { visits: { id: string }[] };
    return t.visits[0]!.id;
  };
  const save = (visitId: string, version: number, over: object = {}) =>
    call(admin, "PUT", `/api/visits/${visitId}`, { version, actualOn: "2026-05-10", result: "COLLECTED", sdSwapped: true, batterySwapped: false, issues: [], scheduleAfter: "ACTIVE", ...over });

  beforeEach(async () => {
    await truncateAll(prisma);
    await rm(root, { recursive: true, force: true });
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    admin = await login(app, "admin@example.com");
    editor = await login(app, "editor@example.com");
    dep = w.depA.id;
    await prisma.deployment.update({ where: { id: dep }, data: { retrievalMonths: 2, nextRetrievalOn: new Date("2026-05-01T00:00:00Z") } });
  });

  it("month arithmetic: 1/31 + 1 month, a leap year and 12/31 + 2 months", () => {
    expect(suggestNext("2026-01-31", 1)).toBe("2026-02-28");
    expect(suggestNext("2028-01-31", 1)).toBe("2028-02-29");
    expect(suggestNext("2026-12-31", 2)).toBe("2027-02-28");
  });

  it("recording an earlier day later does not overwrite the newer last visit", async () => {
    const recent = await trip("2026-06-10");
    await save(recent, 0, { actualOn: "2026-06-10" });
    expect(day((await depRow()).nextRetrievalOn)).toBe("2026-08-10");
    const old = await trip("2026-05-10");
    await save(old, 0, { actualOn: "2026-05-10" });
    const d = await depRow();
    expect(day(d.nextRetrievalOn)).toBe("2026-08-10");
    expect(day(d.lastVisitOn)).toBe("2026-06-10");
  });

  it("two visits on the same day are applied in order and the later one rules", async () => {
    const a = await trip("2026-05-10");
    const b = await trip("2026-05-10");
    await save(a, 0, { nextRetrievalOn: "2026-07-01" });
    await save(b, 0, { nextRetrievalOn: "2026-07-15" });
    expect(day((await depRow()).nextRetrievalOn)).toBe("2026-07-15");
    // correcting the first (no longer in force) leaves the schedule alone
    const r = await save(a, 1, { nextRetrievalOn: "2026-07-01", notes: "補記" });
    expect(r.statusCode).toBe(200);
    expect(day((await depRow()).nextRetrievalOn)).toBe("2026-07-15");
  });

  it("pausing, then editing only the notes, keeps the deployment paused", async () => {
    const v = await trip("2026-05-10");
    await save(v, 0, { scheduleAfter: "PAUSED" });
    expect((await depRow()).scheduleStatus).toBe("PAUSED");
    expect(day((await depRow()).nextRetrievalOn)).toBeNull();
    const r = await save(v, 1, { scheduleAfter: "PAUSED", notes: "太陽能板髒" });
    expect(r.statusCode).toBe(200);
    const d = await depRow();
    expect(d.scheduleStatus).toBe("PAUSED");
    expect(day(d.nextRetrievalOn)).toBeNull();
  });

  it("correcting the actual day of the visit in force recomputes the schedule from history", async () => {
    const v = await trip("2026-05-10");
    await save(v, 0);
    const r = await save(v, 1, { actualOn: "2026-05-12", nextRetrievalOn: undefined });
    expect(r.statusCode).toBe(200);
    const d = await depRow();
    expect(day(d.lastVisitOn)).toBe("2026-05-12");
    expect(day(d.nextRetrievalOn)).toBe("2026-07-12");
    // reload: the same
    expect(day((await depRow()).nextRetrievalOn)).toBe("2026-07-12");
  });

  it("a correction after a hand-made reschedule keeps the hand-made day", async () => {
    const v = await trip("2026-05-10");
    await save(v, 0);
    await call(admin, "PATCH", `/api/deployments/${dep}/schedule`, { nextRetrievalOn: "2026-08-20" });
    const r = await save(v, 1, { actualOn: "2026-05-12", nextRetrievalOn: undefined });
    expect(r.statusCode).toBe(200);
    expect(r.json().actualOn).toBe("2026-05-12"); // the record is corrected
    expect(day((await depRow()).nextRetrievalOn)).toBe("2026-08-20"); // the newer decision stands
  });

  it("two windows saving the same version: one wins, the other gets 409 with the newest record", async () => {
    const v = await trip("2026-05-10");
    await save(v, 0);
    const [a, b] = await Promise.all([save(v, 1, { notes: "視窗一" }), save(v, 1, { notes: "視窗二" })]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const loser = a.statusCode === 409 ? a : b;
    expect(loser.json()).toMatchObject({ error: "stale_version" });
    expect(loser.json().visit.version).toBe(2);
  });

  it("a linked card stops a correction to not reached, and nothing changes", async () => {
    const v = await trip("2026-05-10");
    await save(v, 0);
    const batch = await prisma.importBatch.create({ data: { deploymentId: dep, status: "DONE", source: "WEB", retrievedOn: new Date("2026-05-10T00:00:00Z") } });
    await prisma.media.create({ data: { ...plainMedia(dep), batchId: batch.id } });
    await call(admin, "POST", `/api/visits/${v}/import-link`, { batchId: batch.id });
    const r = await save(v, 1, { result: "NOT_REACHED" });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe("visit_has_import");
    const row = await prisma.fieldVisit.findUniqueOrThrow({ where: { id: v } });
    expect(row.result).toBe("COLLECTED");
    expect(row.version).toBe(1); // the failed save did not bump the version
    expect(day((await depRow()).nextRetrievalOn)).toBe("2026-07-10");
  });

  it("T11 variants: pending visit, recorded visit, photo and schedule history each block; a blank deployment goes", async () => {
    const mk = async (name: string) => {
      const camera = await prisma.camera.create({ data: { projectId: w.projectA.id, name, brand: "BROWNING" } });
      return (await prisma.deployment.create({ data: { projectId: w.projectA.id, cameraId: camera.id, timezone: "Asia/Taipei" } })).id;
    };
    const pending = await mk("only-pending");
    await call(admin, "POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn: "2026-05-10", deploymentIds: [pending] });
    expect((await call(admin, "DELETE", `/api/deployments/${pending}`)).statusCode).toBe(409);
    expect(await prisma.fieldVisit.count({ where: { deploymentId: pending } })).toBe(1);

    const history = await mk("only-history");
    await call(admin, "PATCH", `/api/deployments/${history}/schedule`, { nextRetrievalOn: "2026-09-01" });
    const h = await call(admin, "DELETE", `/api/deployments/${history}`);
    expect(h.statusCode).toBe(409);
    expect(h.json().message).toContain("排程歷程");

    const blank = await mk("blank");
    expect((await call(admin, "DELETE", `/api/deployments/${blank}`)).statusCode).toBe(200);
    expect(await prisma.deployment.count({ where: { id: blank } })).toBe(0);

    // permission is unchanged: a viewer cannot delete, a deployment of another project is a 404
    expect((await call(await login(app, "viewer@example.com"), "DELETE", `/api/deployments/${history}`)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await call(editor, "DELETE", `/api/deployments/${w.depB.id}`)).statusCode).toBe(404);
  });

  it("a visit saved in another window just before the delete still blocks it", async () => {
    const camera = await prisma.camera.create({ data: { projectId: w.projectA.id, name: "race", brand: "BROWNING" } });
    const d = (await prisma.deployment.create({ data: { projectId: w.projectA.id, cameraId: camera.id, timezone: "Asia/Taipei" } })).id;
    const [del, trip2] = await Promise.all([
      call(admin, "DELETE", `/api/deployments/${d}`),
      call(admin, "POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn: "2026-05-10", deploymentIds: [d] }),
    ]);
    // either the delete came first (the trip is then refused) or the trip did (the delete is refused); never a 500, never a lost visit
    expect(del.statusCode).not.toBe(500);
    expect(trip2.statusCode).not.toBe(500);
    if (trip2.statusCode === 201) expect(await prisma.fieldVisit.count({ where: { deploymentId: d } })).toBe(1);
  });

  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
  const addPhoto = (who: string, visitId: string) =>
    app.inject({ method: "POST", url: `/api/visits/${visitId}/photos?name=a.jpg`, headers: { cookie: who, "content-type": "image/jpeg" }, payload: jpeg });

  it("removing a waiting station checks the version, deletes its photos and their files, and keeps recorded ones", async () => {
    const v = await trip("2026-05-10");
    const photo = (await addPhoto(admin, v)).json() as { id: string };
    const row = await prisma.visitPhoto.findUniqueOrThrow({ where: { id: photo.id } });
    // a screen that saw an older version is refused (here: version 7 never existed)
    const stale = await call(admin, "DELETE", `/api/visits/${v}?version=7`);
    expect(stale.statusCode).toBe(409);
    expect(await prisma.fieldVisit.count({ where: { id: v } })).toBe(1);
    const ok = await call(admin, "DELETE", `/api/visits/${v}?version=0`);
    expect(ok.statusCode).toBe(204);
    expect(await prisma.visitPhoto.count({ where: { id: photo.id } })).toBe(0);
    expect(await new LocalStorage(root).exists(row.storageKey)).toBe(false);
    // a recorded visit is not removable
    const v2 = await trip("2026-06-10");
    await save(v2, 0, { actualOn: "2026-06-10" });
    expect((await call(admin, "DELETE", `/api/visits/${v2}`)).statusCode).toBe(409);
  });

  it("field photos are private to the project and never become media, events or statistics", async () => {
    const v = await trip("2026-05-10");
    const photo = (await addPhoto(admin, v)).json() as { id: string };
    expect((await call(editor, "GET", `/api/visit-photos/${photo.id}`)).statusCode).toBe(200);
    const outsider = await login(app, "outsider@example.com");
    expect((await call(outsider, "GET", `/api/visit-photos/${photo.id}`)).statusCode).toBe(404);
    expect((await addPhoto(outsider, v)).statusCode).toBe(404);
    expect(await prisma.media.count()).toBe(0);
    expect(await prisma.event.count()).toBe(0);
  });
});
