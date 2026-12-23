import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("dashboard", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"viewer" | "outsider", string>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-dash-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  /**
   * Project A, depA: three events — one tagged (deer), one only "unclassified", one with nothing; two media (one SUSPECT),
   * one deleted media, one batch of 2 files. Project B has an event that must never show up in A.
   */
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = { viewer: await login(app, "viewer@example.com"), outsider: await login(app, "outsider@example.com") };

    const deer = await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "山羌" } });
    const ev = (deploymentId: string, at: string) =>
      prisma.event.create({ data: { deploymentId, startAt: new Date(at), endAt: new Date(new Date(at).getTime() + 60_000) } });
    const tagged = await ev(w.depA.id, "2026-07-02T10:00:00Z");
    const unclassified = await ev(w.depA.id, "2026-07-03T10:00:00Z");
    await ev(w.depA.id, "2026-07-04T10:00:00Z");
    await prisma.observation.create({ data: { eventId: tagged.id, observationType: "animal", speciesId: deer.id, createdById: w.editor.id } });
    await prisma.observation.create({ data: { eventId: unclassified.id, observationType: "unclassified" } });
    await ev(w.depB.id, "2026-07-02T10:00:00Z");

    const batch = await prisma.importBatch.create({ data: { deploymentId: w.depA.id, uploadedById: w.editor.id, status: "DONE", fileCount: 2 } });
    await prisma.media.create({ data: { ...plainMedia(w.depA.id), batchId: batch.id, eventId: tagged.id } });
    await prisma.media.create({ data: { ...plainMedia(w.depA.id), batchId: batch.id, timeStatus: "SUSPECT" } });
    await prisma.media.create({ data: { ...plainMedia(w.depA.id), deletedAt: new Date() } });
  });

  const detail = (cookie = c.viewer, qs = "") => app.inject({ url: `/api/projects/${w.projectA.id}/dashboard${qs}`, headers: { cookie } });

  it("needs login and hides the project from non-members", async () => {
    expect((await app.inject({ url: `/api/projects/${w.projectA.id}/dashboard` })).statusCode).toBe(401);
    expect((await detail(c.outsider)).statusCode).toBe(404);
    expect((await app.inject({ url: "/api/dashboard" })).statusCode).toBe(401);
    expect((await detail()).statusCode).toBe(200);
  });

  it("counts a project's own files and events, and treats 'unclassified' as still untagged", async () => {
    const d = (await detail()).json();
    expect(d.mediaCount).toBe(2); // the deleted one is not counted
    expect(d.suspectCount).toBe(1);
    expect(d.eventCount).toBe(3);
    expect(d.untaggedEventCount).toBe(2);
    expect(d.deploymentCount).toBe(1);
    expect(d.cameraCount).toBe(1);
    expect(d.deployments[0]).toMatchObject({ eventCount: 3, untaggedEventCount: 2, mediaCount: 2, suspectCount: 1 });
  });

  it("lists recent imports, contributors and activity days", async () => {
    const d = (await detail()).json();
    expect(d.recentBatches).toHaveLength(1);
    expect(d.recentBatches[0]).toMatchObject({ fileCount: 2, uploadedBy: "editor", camera: "cam-a" });
    expect(d.contributors).toEqual([expect.objectContaining({ name: "editor", count: 1 })]);
    // events were captured on 07-02, 07-03, 07-04 in Taipei
    expect(d.activity.captured).toEqual({ "2026-07-02": 1, "2026-07-03": 1, "2026-07-04": 1 });
    // tagged and imported "today" (rows were created just now)
    expect(d.activity.tagged[d.today]).toBe(2);
    expect(d.activity.imported[d.today]).toBe(3);
  });

  it("uses the viewer's timezone for work days, and falls back to UTC on junk", async () => {
    const ok = (await detail(c.viewer, "?tz=Asia/Taipei")).json();
    expect(ok.tz).toBe("Asia/Taipei");
    const junk = (await detail(c.viewer, "?tz=Nope/Nope")).json();
    expect(junk.tz).toBe("UTC");
  });

  it("overview: only the caller's projects, with their numbers and collection dates", async () => {
    const r = (await app.inject({ url: "/api/dashboard", headers: { cookie: c.viewer } })).json();
    expect(r.projects).toHaveLength(1);
    expect(r.projects[0]).toMatchObject({ name: "Project A", role: "VIEWER", eventCount: 3, untaggedEventCount: 2, mediaCount: 2 });
    expect(r.projects[0].memberCount).toBe(3);
    expect(r.projects[0].leadDays).toBe(7);
    expect(r.projects[0].stations).toHaveLength(1);
    const other = (await app.inject({ url: "/api/dashboard", headers: { cookie: c.outsider } })).json();
    expect(other.projects.map((p: { name: string }) => p.name)).toEqual(["Project B"]);
  });
  it("overview: last collection is the newer of field visit and imported card; only active deployments fall due", async () => {
    const station = async () =>
      (await app.inject({ url: "/api/dashboard", headers: { cookie: c.viewer } })).json().projects[0].stations[0];
    const set = (data: object) => prisma.deployment.update({ where: { id: w.depA.id }, data });
    expect(await station()).toMatchObject({ lastRetrievedOn: null, nextRetrievalOn: null, state: "unscheduled" });

    await set({ lastVisitOn: new Date("2026-08-01"), nextRetrievalOn: new Date("2026-09-01") });
    await prisma.importBatch.updateMany({ where: { deploymentId: w.depA.id }, data: { retrievedOn: new Date("2026-08-15") } });
    expect(await station()).toMatchObject({ lastRetrievedOn: "2026-08-15", nextRetrievalOn: "2026-09-01", state: "overdue" });

    await set({ lastVisitOn: new Date("2026-08-20"), scheduleStatus: "PAUSED" });
    expect(await station()).toMatchObject({ lastRetrievedOn: "2026-08-20", state: "stopped" });
  });
});
