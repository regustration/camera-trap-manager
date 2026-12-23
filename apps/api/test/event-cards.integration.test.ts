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

type Card = {
  id: string; fileCount: number; videoCount: number; photoCount: number; durationSec: number | null; maxRating: number | null; tagged: boolean; batchId: string | null;
  firstHitId: string | null; matchedCount: number; observations: { speciesName: string | null }[]; backup: string | null; archived: boolean;
};

// P10: events as cards, with the same filters as the file search.
describe.skipIf(!up)("event cards", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "viewer" | "outsider", string>;
  let batch1: string;
  let batch2: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-cards-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  const get = (cookie: string, url: string) => app.inject({ method: "GET", url, headers: { cookie } });
  const cards = async (qs = "", cookie = c.viewer) => {
    const r = await get(cookie, `/api/projects/${w.projectA.id}/event-cards${qs ? `?${qs}` : ""}`);
    expect(r.statusCode).toBe(200);
    return r.json() as { total: number; offset: number; items: Card[] };
  };
  /** The files of one event, as the preview reads them (a card carries only the summary). */
  const filesOf = async (eventId: string, qs = "") => {
    const r = await get(c.viewer, `/api/projects/${w.projectA.id}/event-cards/${eventId}/files${qs ? `?${qs}` : ""}`);
    expect(r.statusCode).toBe(200);
    return (r.json() as { items: { originalFilename: string; matched: boolean }[] }).items;
  };
  const clip = (batchId: string, name: string, iso: string, over: Record<string, unknown> = {}) =>
    prisma.media.create({ data: { ...plainMedia(w.depA.id), originalFilename: name, batchId, takenAt: new Date(iso), durationSec: 10, ...over } });

  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = { admin: await login(app, "admin@example.com"), viewer: await login(app, "viewer@example.com"), outsider: await login(app, "outsider@example.com") };
    batch1 = (await prisma.importBatch.create({ data: { deploymentId: w.depA.id, status: "DONE", source: "WEB", name: "B1" } })).id;
    batch2 = (await prisma.importBatch.create({ data: { deploymentId: w.depA.id, status: "DONE", source: "WEB", name: "B2" } })).id;
    // event 1: CAM001, CAM002, CAM005 within a minute (not consecutive numbers: 003 and 004 are not in it)
    await clip(batch1, "CAM001.MP4", "2026-07-22T02:00:00Z", { rating: 1 });
    await clip(batch1, "CAM002.MP4", "2026-07-22T02:00:20Z", { rating: 3 });
    await clip(batch1, "CAM005.MP4", "2026-07-22T02:00:40Z");
    // event 2: one photo, ten minutes later
    await clip(batch1, "IMG_0001.JPG", "2026-07-22T02:10:00Z", { type: "PHOTO", durationSec: null });
    // event 3 in another batch (same camera), same clock time as event 2: events never merge across batches
    await clip(batch2, "CAM006.MP4", "2026-07-22T02:10:00Z");
    await rebuildEvents(prisma, w.depA.id);
  });

  it("lists one card per event with its counts, best star and the real file names", async () => {
    const r = await cards();
    expect(r.total).toBe(3);
    const big = r.items.find((i) => i.fileCount === 3)!;
    expect((await filesOf(big.id)).map((f) => f.originalFilename)).toEqual(["CAM001.MP4", "CAM002.MP4", "CAM005.MP4"]); // no 003 or 004
    expect(big).toMatchObject({ videoCount: 3, photoCount: 0, maxRating: 3, tagged: false, durationSec: 30 }); // the three clips added up, not the 40 s from first to last
    const photo = r.items.find((i) => i.photoCount === 1)!;
    expect(photo).toMatchObject({ videoCount: 0, maxRating: null, durationSec: null });
    expect(new Set(r.items.map((i) => i.batchId)).size).toBe(2); // the same-time events stayed in their own batches
  });

  it("a file name that hits one clip shows the whole event once, marking the matching clip", async () => {
    const r = await cards("q=CAM005");
    expect(r.total).toBe(1);
    expect((await filesOf(r.items[0]!.id, "q=CAM005")).map((f) => `${f.originalFilename}:${f.matched}`)).toEqual(["CAM001.MP4:false", "CAM002.MP4:false", "CAM005.MP4:true"]);
    expect(r.items[0]).toMatchObject({ matchedCount: 1 });
    const both = await cards("q=CAM00"); // hits several clips of the same event: still one card
    expect(both.items.filter((i) => i.fileCount === 3)).toHaveLength(1);
  });

  it("scopes by batch and deployment, and a batch of another project matches nothing", async () => {
    const only = (await cards(`batch=${batch2}`)).items;
    expect(only).toHaveLength(1);
    expect((await filesOf(only[0]!.id)).map((f) => f.originalFilename)).toEqual(["CAM006.MP4"]);
    expect((await cards(`deployment=${w.depA.id}&batch=${batch1}`)).total).toBe(2);
    const foreign = await prisma.importBatch.create({ data: { deploymentId: w.depB.id, status: "DONE", source: "WEB" } });
    expect((await cards(`batch=${foreign.id}`)).total).toBe(0);
    expect((await cards(`deployment=${w.depB.id}`)).total).toBe(0);
  });

  it("filters by tagged state and star, and shows the species", async () => {
    const sp = await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "山羌", scientificName: "Muntiacus reevesi" } as never });
    const ev = (await cards()).items.find((i) => i.fileCount === 3)!;
    await prisma.observation.create({ data: { eventId: ev.id, speciesId: sp.id, observationType: "animal", count: 2 } });
    expect((await cards("tagged=tagged")).items.map((i) => i.id)).toEqual([ev.id]);
    expect((await cards("tagged=untagged")).total).toBe(2);
    expect((await cards(`species=${sp.id}`)).items[0]!.observations[0]!.speciesName).toBe("山羌");
    expect((await cards("minRating=3")).items.map((i) => i.id)).toEqual([ev.id]);
  });

  it("pages without repeating or skipping an event, even when two start at the same time", async () => {
    const all = (await cards("limit=100")).items.map((i) => i.id);
    const seen: string[] = [];
    for (let offset = 0; offset < 3; offset++) seen.push(...(await cards(`limit=1&offset=${offset}`)).items.map((i) => i.id));
    expect(seen).toEqual(all);
    expect(new Set(seen).size).toBe(3);
    expect((await cards("limit=1&offset=3")).items).toEqual([]);
    const asc = (await cards("order=asc&limit=100")).items.map((i) => i.id);
    expect(asc).toEqual([...all].reverse());
  });

  it("reports backup progress and the archived state", async () => {
    const ev = (await cards()).items.find((i) => i.fileCount === 3)!;
    await prisma.event.update({ where: { id: ev.id }, data: { keepBackup: true } });
    expect((await cards()).items.find((i) => i.id === ev.id)!.backup).toBe("pending");
    await prisma.media.updateMany({ where: { eventId: ev.id }, data: { backedUpAt: new Date() } });
    expect((await cards()).items.find((i) => i.id === ev.id)!.backup).toBe("done");
    await prisma.importBatch.update({ where: { id: batch2 }, data: { curation: "ARCHIVED" } });
    expect((await cards(`batch=${batch2}`)).items[0]!.archived).toBe(true);
  });

  it("rejects bad filters and needs project membership", async () => {
    expect((await get(c.viewer, `/api/projects/${w.projectA.id}/event-cards?from=2026-08-01&to=2026-07-01`)).statusCode).toBe(400);
    expect((await get(c.viewer, `/api/projects/${w.projectA.id}/event-cards?limit=1000`)).statusCode).toBe(400);
    expect((await get(c.outsider, `/api/projects/${w.projectA.id}/event-cards`)).statusCode).toBe(404);
  });
});
