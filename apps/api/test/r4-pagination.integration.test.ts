import { LocalStorage } from "@ctm/core";
import { rebuildEvents } from "@ctm/services";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

// R4 / review item 13: the 51st trip, the 31st candidate batch and the 201st file of an event are reachable, and nothing
// is dropped or repeated at a page edge.
describe.skipIf(!up)("history, candidates and event files are paged on the server", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let admin: string;
  let viewer: string;
  let outsider: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-r4-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    admin = await login(app, "admin@example.com");
    viewer = await login(app, "viewer@example.com");
    outsider = await login(app, "outsider@example.com");
  });
  const get = (cookie: string, url: string) => app.inject({ method: "GET", url, headers: { cookie } });

  it("trips: the 51st is on page two, pages never overlap, the total is reported, and a date range narrows it", async () => {
    // 55 outings on 55 different days, plus two on the same day so the tie-break is exercised
    const days = Array.from({ length: 55 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)));
    for (const d of days) await prisma.fieldTrip.create({ data: { projectId: w.projectA.id, plannedOn: d } });
    await prisma.fieldTrip.create({ data: { projectId: w.projectA.id, plannedOn: days[10]! } });
    const url = `/api/projects/${w.projectA.id}/trips`;
    const p1 = await get(viewer, `${url}?limit=50&offset=0`);
    const p2 = await get(viewer, `${url}?limit=50&offset=50`);
    expect(p1.headers["x-total-count"]).toBe("56");
    const a = (p1.json() as { id: string }[]).map((t) => t.id);
    const b = (p2.json() as { id: string }[]).map((t) => t.id);
    expect(a).toHaveLength(50);
    expect(b).toHaveLength(6); // the 51st … 56th are there
    expect(new Set([...a, ...b]).size).toBe(56); // none missing, none twice
    // the default page is still the first 50
    expect(((await get(viewer, url)).json() as unknown[]).length).toBe(50);
    const ranged = await get(viewer, `${url}?from=2026-01-01&to=2026-01-11`);
    expect(ranged.headers["x-total-count"]).toBe("12"); // 11 days, one of them twice
    expect((await get(viewer, `${url}?from=2026-02-01&to=2026-01-01`)).statusCode).toBe(400);
    expect((await get(outsider, url)).statusCode).toBe(404);
  });

  it("candidate batches: the 31st is on page two without gaps or repeats", async () => {
    const trip = await prisma.fieldTrip.create({ data: { projectId: w.projectA.id, plannedOn: new Date("2026-05-10T00:00:00Z") } });
    const visit = await prisma.fieldVisit.create({ data: { tripId: trip.id, projectId: w.projectA.id, deploymentId: w.depA.id, status: "DONE", result: "COLLECTED", actualOn: new Date("2026-05-10T00:00:00Z") } });
    for (let i = 0; i < 34; i++) {
      await prisma.importBatch.create({ data: { deploymentId: w.depA.id, status: "DONE", source: "WEB_UPLOAD", retrievedOn: new Date(Date.UTC(2026, 0, 1 + (i % 5))) } });
    }
    const url = `/api/visits/${visit.id}/candidate-batches`;
    const p1 = await get(admin, `${url}?limit=30&offset=0`);
    const p2 = await get(admin, `${url}?limit=30&offset=30`);
    expect(p1.headers["x-total-count"]).toBe("34");
    const a = (p1.json() as { id: string }[]).map((x) => x.id);
    const b = (p2.json() as { id: string }[]).map((x) => x.id);
    expect(a).toHaveLength(30);
    expect(b).toHaveLength(4);
    expect(new Set([...a, ...b]).size).toBe(34);
    expect((await get(admin, `${url}?from=2026-01-01&to=2026-01-02`)).headers["x-total-count"]).toBe("14");
  });

  describe("event files", () => {
    async function bigEvent(n: number) {
      const batch = await prisma.importBatch.create({ data: { deploymentId: w.depA.id, status: "DONE", source: "WEB_UPLOAD" } });
      const base = Date.parse("2026-07-22T02:00:00Z");
      const ids: string[] = [];
      for (let i = 0; i < n; i++) {
        const m = await prisma.media.create({ data: { ...plainMedia(w.depA.id), batchId: batch.id, originalFilename: `F${String(i + 1).padStart(3, "0")}.MP4`, takenAt: new Date(base + i * 1000), durationSec: 5 } });
        ids.push(m.id);
      }
      await rebuildEvents(prisma, w.depA.id);
      const ev = await prisma.event.findFirstOrThrow();
      return { ev, ids };
    }

    it("a card is a summary: no per-file list, and the counts and best star cover the whole event", async () => {
      const { ev, ids } = await bigEvent(205);
      await prisma.media.update({ where: { id: ids[204]! }, data: { rating: 3 } }); // only the last file is rated
      const r = await get(viewer, `/api/projects/${w.projectA.id}/event-cards`);
      const card = (r.json() as { items: Record<string, unknown>[] }).items[0]!;
      expect(card.id).toBe(ev.id);
      expect(card).not.toHaveProperty("files");
      expect(card.fileCount).toBe(205);
      expect(card.maxRating).toBe(3);
      expect(JSON.stringify(card).length).toBeLessThan(4000); // not 205 files of detail
      expect((await get(viewer, `/api/events/${ev.id}/target`)).json()).toMatchObject({ deploymentId: w.depA.id, projectId: w.projectA.id, batchId: ev.batchId });
      expect((await get(outsider, `/api/events/${ev.id}/target`)).statusCode).toBe(404);
    });

    it("the 201st file is on the fourth page of 50, in order, and the search hit opens its own page", async () => {
      const { ev, ids } = await bigEvent(205);
      const url = `/api/projects/${w.projectA.id}/event-cards/${ev.id}/files`;
      const all: string[] = [];
      for (let off = 0; off < 205; off += 50) {
        const r = (await get(viewer, `${url}?limit=50&offset=${off}`)).json() as { total: number; items: { id: string; originalFilename: string }[] };
        expect(r.total).toBe(205);
        all.push(...r.items.map((i) => i.id));
      }
      expect(all).toEqual(ids); // all 205 once, in time order
      const hit = await get(viewer, `${url}?limit=50&q=F201&focus=${ids[200]}`);
      const body = hit.json() as { offset: number; items: { id: string; matched: boolean }[] };
      expect(body.offset).toBe(200);
      const found = body.items.find((i) => i.id === ids[200]);
      expect(found?.matched).toBe(true);
      expect(body.items.filter((i) => i.matched)).toHaveLength(1);
    });

    it("is closed to other projects and to events of another project", async () => {
      const { ev } = await bigEvent(3);
      expect((await get(outsider, `/api/projects/${w.projectA.id}/event-cards/${ev.id}/files`)).statusCode).toBe(404);
      expect((await get(viewer, `/api/projects/${w.projectA.id}/event-cards/${w.depB.id}/files`)).statusCode).toBe(404);
      expect((await get(viewer, `/api/projects/${w.projectB.id}/event-cards/${ev.id}/files`)).statusCode).toBe(404);
    });
  });
});
