import { LocalStorage } from "@ctm/core";
import { ensureBatchName, rebuildEvents } from "@ctm/services";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("batches", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let viewer: string;
  let outsider: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-batch-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    viewer = await login(app, "viewer@example.com");
    outsider = await login(app, "outsider@example.com");
  });

  const batch = (deploymentId: string, over: Record<string, unknown> = {}) =>
    prisma.importBatch.create({ data: { deploymentId, status: "DONE", source: "LOCAL_INBOX", ...over } });
  const media = (deploymentId: string, batchId: string | null, iso: string) =>
    prisma.media.create({ data: { ...plainMedia(deploymentId), batchId, takenAt: new Date(`${iso}Z`), durationSec: 20 } });
  const get = (url: string, cookie = viewer) => app.inject({ method: "GET", url, headers: { cookie } });

  it("previews both affected batches and refuses an obsolete confirmation", async () => {
    const a = await batch(w.depA.id, { name: "A" });
    const b = await batch(w.depA.id, { name: "B" });
    const anchor = await media(w.depA.id, a.id, "2026-07-22T02:00:00");
    await media(w.depA.id, b.id, "2026-07-22T02:00:10");
    const editor = await login(app, "editor@example.com");
    const input = { method: "ANCHOR", anchorId: anchor.id, trueWall: "2026-07-22T11:00:00.000Z", spanDays: 30 };
    const url = `/api/deployments/${w.depA.id}/corrections`;
    const post = (path: string, payload: object) => app.inject({ method: "POST", url: path, headers: { cookie: editor }, payload });
    const preview = await post(url + "/preview", { input });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().batches).toEqual(expect.arrayContaining([{ id: a.id, name: "A", count: 1 }, { id: b.id, name: "B", count: 1 }]));
    await media(w.depA.id, b.id, "2026-07-22T02:00:20");
    const rejected = await post(url, { input, fingerprint: preview.json().fingerprint });
    expect(rejected.statusCode).toBe(422);
    expect(await prisma.timeCorrection.count()).toBe(0);
    const latest = await post(url + "/preview", { input });
    const applied = await post(url, { input, fingerprint: latest.json().fingerprint });
    expect(applied.statusCode).toBe(201);
    expect(applied.json().affected).toBe(3);
  });

  describe("events are grouped inside one batch", () => {
    it("two batches 10 seconds apart stay separate events, each tied to its batch", async () => {
      const b1 = await batch(w.depA.id);
      const b2 = await batch(w.depA.id);
      const a = await media(w.depA.id, b1.id, "2026-07-22T02:00:00");
      const b = await media(w.depA.id, b2.id, "2026-07-22T02:00:10");
      const c = await media(w.depA.id, b1.id, "2026-07-22T02:00:30");
      await rebuildEvents(prisma, w.depA.id);
      const [ma, mb, mc] = await Promise.all([a, b, c].map((m) => prisma.media.findUniqueOrThrow({ where: { id: m.id } })));
      expect(ma!.eventId).toBe(mc!.eventId);
      expect(mb!.eventId).not.toBe(ma!.eventId);
      const events = await prisma.event.findMany({ orderBy: { startAt: "asc" } });
      expect(events.map((e) => e.batchId).sort()).toEqual([b1.id, b2.id].sort());
    });

    it("keeps the tag when an event is regrouped inside its batch", async () => {
      const b1 = await batch(w.depA.id);
      const a = await media(w.depA.id, b1.id, "2026-07-22T02:00:00");
      await rebuildEvents(prisma, w.depA.id);
      const eventId = (await prisma.media.findUniqueOrThrow({ where: { id: a.id } })).eventId!;
      await prisma.observation.create({ data: { eventId, observationType: "blank" } });
      await media(w.depA.id, b1.id, "2026-07-22T02:00:30");
      await rebuildEvents(prisma, w.depA.id);
      expect((await prisma.media.findUniqueOrThrow({ where: { id: a.id } })).eventId).toBe(eventId);
      expect(await prisma.observation.count({ where: { eventId } })).toBe(1);
      expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).batchId).toBe(b1.id);
    });

    it("media without a batch still group, into events with no batch", async () => {
      await media(w.depA.id, null, "2026-07-22T02:00:00");
      await media(w.depA.id, null, "2026-07-22T02:00:30");
      const r = await rebuildEvents(prisma, w.depA.id);
      expect(r.events).toBe(1);
      expect((await prisma.event.findFirstOrThrow()).batchId).toBeNull();
    });
  });

  describe("ensureBatchName", () => {
    it("starts at the deployment start for the first card, then follows the previous collection day", async () => {
      const first = await batch(w.depA.id, { retrievedOn: new Date("2026-09-01T00:00:00Z") });
      await media(w.depA.id, first.id, "2026-07-10T02:00:00");
      expect(await ensureBatchName(prisma, first.id)).toBe("20260701-0901"); // depA starts 2026-07-01 (Taipei)
      const second = await batch(w.depA.id, { retrievedOn: new Date("2026-11-05T00:00:00Z") });
      await media(w.depA.id, second.id, "2026-09-10T02:00:00");
      expect(await ensureBatchName(prisma, second.id)).toBe("20260901-1105");
    });

    it("defaults the collection day to today in the deployment's timezone", async () => {
      const b = await batch(w.depA.id);
      await media(w.depA.id, b.id, "2026-07-10T02:00:00");
      // 2026-12-01 17:00 UTC is already 12-02 in Taipei
      expect(await ensureBatchName(prisma, b.id, new Date("2026-12-01T17:00:00Z"))).toBe("20260701-1202");
      const row = await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } });
      expect(row.retrievedOn?.toISOString().slice(0, 10)).toBe("2026-12-02");
    });

    it("never renames a batch that has a name", async () => {
      const b = await batch(w.depA.id, { name: "mine", retrievedOn: new Date("2026-09-01T00:00:00Z") });
      expect(await ensureBatchName(prisma, b.id)).toBe("mine");
    });

    it("keeps names unique per camera", async () => {
      const x = await batch(w.depA.id, { retrievedOn: new Date("2026-09-01T00:00:00Z") });
      const y = await batch(w.depA.id, { retrievedOn: new Date("2026-09-01T00:00:00Z") });
      expect(await ensureBatchName(prisma, x.id)).toBe("20260701-0901");
      expect(await ensureBatchName(prisma, y.id)).toBe("20260701-0901-2");
    });

    it("does nothing for a batch that has no deployment yet", async () => {
      const b = await prisma.importBatch.create({
        data: { projectId: w.projectA.id, status: "PENDING_ASSIGN", source: "LOCAL_INBOX" },
      });
      expect(await ensureBatchName(prisma, b.id)).toBeNull();
    });
  });

  describe("GET /api/projects/:id/batches", () => {
    it("lists batches with their counts; unassigned inbox batches are left out", async () => {
      const b1 = await batch(w.depA.id, { name: "20260701-0901", retrievedOn: new Date("2026-09-01T00:00:00Z") });
      await prisma.importBatch.create({
        data: { projectId: w.projectA.id, status: "PENDING_ASSIGN", source: "LOCAL_INBOX" },
      });
      await media(w.depA.id, b1.id, "2026-07-22T02:00:00");
      await media(w.depA.id, b1.id, "2026-07-22T03:00:00");
      await rebuildEvents(prisma, w.depA.id);
      const [first, second] = await prisma.event.findMany({ orderBy: { startAt: "asc" } });
      await prisma.observation.create({ data: { eventId: first!.id, observationType: "blank" } });
      await prisma.observation.create({ data: { eventId: second!.id, observationType: "unclassified" } });

      const res = await get(`/api/projects/${w.projectA.id}/batches`);
      expect(res.statusCode).toBe(200);
      const { batches } = res.json();
      expect(batches).toHaveLength(1);
      expect(batches[0]).toMatchObject({
        id: b1.id,
        name: "20260701-0901",
        retrievedOn: "2026-09-01",
        curation: "IN_PROGRESS",
        cameraName: "cam-a",
        mediaCount: 2,
        eventCount: 2,
        untaggedEventCount: 1, // "unclassified" is still to tag
      });
    });

    it("counts the files whose time is still suspect, so the sidebar can badge them without loading media", async () => {
      const b1 = await batch(w.depA.id, { name: "20260701-0901", retrievedOn: new Date("2026-09-01T00:00:00Z") });
      const b2 = await batch(w.depA.id, { name: "20260901-1105", retrievedOn: new Date("2026-11-05T00:00:00Z") });
      const ok = await media(w.depA.id, b1.id, "2026-07-22T02:00:00");
      const bad = await media(w.depA.id, b1.id, "2026-07-22T03:00:00");
      await media(w.depA.id, b2.id, "2026-09-22T02:00:00");
      await prisma.media.update({ where: { id: bad.id }, data: { timeStatus: "SUSPECT" } });
      expect(ok.id).not.toBe(bad.id);
      const { batches } = (await get(`/api/projects/${w.projectA.id}/batches`)).json();
      const byId = Object.fromEntries(batches.map((b: { id: string; suspectCount: number }) => [b.id, b.suspectCount]));
      expect(byId[b1.id]).toBe(1);
      expect(byId[b2.id]).toBe(0);
    });

    it("is closed to people outside the project", async () => {
      expect((await get(`/api/projects/${w.projectA.id}/batches`, outsider)).statusCode).toBe(404);
    });
  });

  describe("filters", () => {
    it("events and media can be limited to one batch; another deployment's batch matches nothing", async () => {
      const b1 = await batch(w.depA.id);
      const b2 = await batch(w.depA.id);
      await media(w.depA.id, b1.id, "2026-07-22T02:00:00");
      await media(w.depA.id, b2.id, "2026-07-23T02:00:00");
      await rebuildEvents(prisma, w.depA.id);

      const all = (await get(`/api/deployments/${w.depA.id}/events`)).json();
      expect(all.events).toHaveLength(2);
      expect(all.events.map((e: { batchId: string }) => e.batchId).sort()).toEqual([b1.id, b2.id].sort());

      const one = (await get(`/api/deployments/${w.depA.id}/events?batchId=${b1.id}`)).json();
      expect(one.events).toHaveLength(1);
      expect(one.events[0].batchId).toBe(b1.id);

      const m = (await get(`/api/deployments/${w.depA.id}/media?batchId=${b2.id}`)).json();
      expect(m.media).toHaveLength(1);
      expect(m.media[0].batchId).toBe(b2.id);

      const other = await batch(w.depB.id);
      expect((await get(`/api/deployments/${w.depA.id}/events?batchId=${other.id}`)).json().events).toHaveLength(0);
      expect((await get(`/api/deployments/${w.depA.id}/events?batchId=not-a-uuid`)).statusCode).toBe(400);
    });

    it("search can be limited to one batch", async () => {
      const b1 = await batch(w.depA.id);
      const b2 = await batch(w.depA.id);
      await media(w.depA.id, b1.id, "2026-07-22T02:00:00");
      await media(w.depA.id, b2.id, "2026-07-23T02:00:00");
      const r = (await get(`/api/projects/${w.projectA.id}/media?batch=${b2.id}`)).json();
      expect(r.total).toBe(1);
    });
  });

  it("the dashboard's recent batches carry name, state and what is still to tag", async () => {
    const b1 = await batch(w.depA.id, { name: "20260701-0901", retrievedOn: new Date("2026-09-01T00:00:00Z") });
    await media(w.depA.id, b1.id, "2026-07-22T02:00:00");
    await rebuildEvents(prisma, w.depA.id);
    const r = (await get(`/api/projects/${w.projectA.id}/dashboard`)).json();
    expect(r.recentBatches[0]).toMatchObject({ id: b1.id, name: "20260701-0901", curation: "IN_PROGRESS", eventCount: 1, untaggedEventCount: 1 });
  });
});
