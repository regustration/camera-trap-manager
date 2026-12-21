import { LocalStorage, parseCsv } from "@ctm/core";
import { rebuildEvents } from "@ctm/services";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("event record sheet", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "viewer" | "outsider", string>;
  let batch1: string;
  let batch2: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-sheet-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  const get = (cookie: string, url: string) => app.inject({ method: "GET", url, headers: { cookie } });
  const sheet = async (qs = "", cookie = c.viewer) => {
    const r = await get(cookie, `/api/projects/${w.projectA.id}/export/events.csv${qs ? `?${qs}` : ""}`);
    expect(r.statusCode).toBe(200);
    return { res: r, csv: parseCsv(r.body) };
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
    await clip(batch1, "CAM001.MP4", "2026-07-22T02:00:00Z");
    await clip(batch1, "CAM002.MP4", "2026-07-22T02:00:20Z");
    await clip(batch1, "CAM005.MP4", "2026-07-22T02:00:40Z");
    await clip(batch1, "IMG_0001.JPG", "2026-07-22T02:10:00Z", { type: "PHOTO", durationSec: null });
    await clip(batch2, "CAM006.MP4", "2026-07-22T02:10:00Z");
    await rebuildEvents(prisma, w.depA.id);
  });

  it("writes one row per event, untagged ones included, with every real file name", async () => {
    const { res, csv } = await sheet();
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.body.startsWith("\uFEFF")).toBe(true);
    expect(res.headers["content-disposition"]).toContain("filename*=UTF-8''");
    expect(csv.rows).toHaveLength(3);
    const big = csv.rows.find((r) => r.檔案數 === "3")!;
    expect(big.包含檔案).toBe("CAM001.MP4, CAM002.MP4, CAM005.MP4"); // no 003 or 004
    expect(csv.rows.every((r) => r.標記狀態 === "未標記")).toBe(true);
  });

  it("follows the same filters as the cards, and covers every event, not one page", async () => {
    expect((await sheet(`batch=${batch2}`)).csv.rows.map((r) => r.包含檔案)).toEqual(["CAM006.MP4"]);
    expect((await sheet("q=CAM005")).csv.rows).toHaveLength(1); // one clip hits: the whole event is listed once
    expect((await sheet("tagged=tagged")).csv.rows).toHaveLength(0);
    const cards = await get(c.viewer, `/api/projects/${w.projectA.id}/event-cards?limit=1`);
    expect(cards.json().items).toHaveLength(1);
    expect((await sheet()).csv.rows).toHaveLength(cards.json().total); // the sheet is not limited by a page size
  });

  it("writes 520 events across the 500-row chunks: every row once, every file name once, same count as the cards", async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = { admin: await login(app, "admin@example.com"), viewer: await login(app, "viewer@example.com"), outsider: await login(app, "outsider@example.com") };
    const b = (await prisma.importBatch.create({ data: { deploymentId: w.depA.id, status: "DONE", source: "WEB", name: "BIG" } })).id;
    const base = Date.parse("2026-07-01T00:00:00Z");
    const names = new Set<string>();
    for (let i = 0; i < 520; i++) {
      // an hour apart: 520 separate events; two files each, one with a comma + quote + line break in its note
      for (let k = 0; k < 2; k++) {
        const name = `E${String(i).padStart(3, "0")}-${k}.MP4`;
        names.add(name);
        await clip(b, name, new Date(base + i * 3_600_000 + k * 5_000).toISOString(), k === 1 && i % 100 === 0 ? { note: 'a,b "q"\nline' } : {});
      }
    }
    await rebuildEvents(prisma, w.depA.id);
    const { res, csv } = await sheet();
    expect(csv.rows).toHaveLength(520);
    expect(new Set(csv.rows.map((r) => r.事件編號)).size).toBe(520); // no row twice
    const listed = csv.rows.flatMap((r) => r.包含檔案!.split(", "));
    expect(listed).toHaveLength(1040);
    expect(new Set(listed)).toEqual(names); // every file name, once
    expect(res.headers["x-export-events"]).toBe("520");
    expect(res.headers["x-export-vanished"]).toBe("0");
    const sum = (await get(c.viewer, `/api/projects/${w.projectA.id}/export/events/summary`)).json();
    expect(sum).toMatchObject({ events: 520, files: 1040 });
    const cards = (await get(c.viewer, `/api/projects/${w.projectA.id}/event-cards?limit=1`)).json();
    expect(cards.total).toBe(520);
  }, 120_000);

  it("shows the tag summary and guards formula text from a note", async () => {
    const sp = await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "山羌", scientificName: "Muntiacus reevesi" } as never });
    const ev = await prisma.event.findFirstOrThrow({ where: { deploymentId: w.depA.id, batchId: batch1 }, orderBy: { startAt: "asc" } });
    await prisma.observation.create({ data: { eventId: ev.id, speciesId: sp.id, observationType: "animal", count: 2, comments: "=1+1" } });
    const { csv } = await sheet("tagged=tagged");
    expect(csv.rows[0]).toMatchObject({ 標記狀態: "已標記", 標記摘要: "山羌×2", 備註: "'=1+1" });
  });

  it("gives the confirmation counts, and only to members of the project", async () => {
    const r = await get(c.viewer, `/api/projects/${w.projectA.id}/export/events/summary`);
    expect(r.json()).toMatchObject({ events: 3, untagged: 3, tagged: 0, files: 5 });
    expect((await get(c.outsider, `/api/projects/${w.projectA.id}/export/events/summary`)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await get(c.outsider, `/api/projects/${w.projectA.id}/export/events.csv`)).statusCode).toBeGreaterThanOrEqual(403);
    // another project's deployment in the filter matches nothing instead of leaking rows
    const other = await sheet(`deployment=${w.depB.id}`);
    expect(other.csv.rows).toHaveLength(0);
  });

  it("rejects bad filters and records the export in the audit log", async () => {
    expect((await get(c.viewer, `/api/projects/${w.projectA.id}/export/events.csv?from=2026-08-01&to=2026-07-01`)).statusCode).toBe(400);
    expect((await get(c.viewer, `/api/projects/${w.projectA.id}/export/events.csv?batch=nope`)).statusCode).toBe(400);
    await sheet();
    expect(await prisma.auditLog.count({ where: { action: "export.event_sheet" } })).toBe(1);
  });
});
