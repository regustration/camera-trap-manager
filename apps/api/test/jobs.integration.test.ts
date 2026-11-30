import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { LocalStorage, thumbKey } from "@ctm/core";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enqueueMissingDerived, jobSummary, migrateThumbnailsToDb, requeueFailed } from "../src/services/jobs.ts";
import { connect, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

const { prisma, up } = await connect();

describe.skipIf(!up)("job helpers", () => {
  let w: Awaited<ReturnType<typeof makeWorld>>;
  afterAll(() => prisma.$disconnect());
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
  });

  const media = (over: object = {}) =>
    prisma.media.create({ data: { ...plainMedia(w.depA.id, { pcloudPath: "originals/ab/x.mov" }), ...over } });

  const withThumb = { thumbnail: { create: { bytes: Buffer.from("x") } } };

  it("enqueueMissingDerived creates only the jobs that are missing, once", async () => {
    const read = new Date();
    const bare = await media(); // thumbnail + proxy + overlay reading
    await media({ ...withThumb }); // proxy + overlay
    await media({ proxyPath: "proxies/ab/y.mp4", overlayReadAt: read, ...withThumb }); // complete
    const unread = await media({ proxyPath: "proxies/ab/z.mp4", status: "READY", ...withThumb }); // only the overlay is missing
    await media({ type: "PHOTO" }); // photo: thumbnail + overlay
    await media({ pcloudPath: null }); // no original stored: nothing to do

    expect(await enqueueMissingDerived(prisma)).toBe(8);
    expect(await enqueueMissingDerived(prisma)).toBe(0); // idempotent while jobs are open
    const mine = await prisma.job.findMany({ where: { mediaId: bare.id }, orderBy: { type: "asc" } });
    expect(mine.map((j) => j.type)).toEqual(["THUMBNAIL", "PROXY", "OCR_OVERLAY"]);
    expect((await prisma.media.findUniqueOrThrow({ where: { id: bare.id } })).status).toBe("PENDING");
    // a late overlay reading must not push an already playable video back to "processing"
    expect((await prisma.job.findMany({ where: { mediaId: unread.id } })).map((j) => j.type)).toEqual(["OCR_OVERLAY"]);
    expect((await prisma.media.findUniqueOrThrow({ where: { id: unread.id } })).status).toBe("READY");
  });

  it("migrateThumbnailsToDb copies old thumbs/ files into the table, once, fills sizes, skips missing files", async () => {
    const root = await mkdtemp(join(tmpdir(), "ctm-mig-"));
    try {
      const storage = new LocalStorage(root);
      // a real (tiny) JPEG header: 640x360
      const jpg = Buffer.from("ffd8ffe000040000ffc0001108016802800300ffd9", "hex");
      const old = await media();
      await writeFile(join(root, "t.jpg"), jpg);
      await storage.put(join(root, "t.jpg"), thumbKey(old.id));
      const gone = await media(); // no file anywhere
      const sizeless = await media({ thumbnail: { create: { bytes: jpg } } }); // already in the table, size missing
      const has = await media({ thumbnail: { create: { bytes: Buffer.from("x"), width: 1, height: 2 } } }); // untouched

      expect(await migrateThumbnailsToDb(prisma, storage)).toEqual({ moved: 1, missing: 1, sized: 1 });
      const row = await prisma.mediaThumbnail.findUniqueOrThrow({ where: { mediaId: old.id } });
      expect([Buffer.compare(Buffer.from(row.bytes), jpg), row.width, row.height]).toEqual([0, 640, 360]);
      expect(await prisma.mediaThumbnail.findUnique({ where: { mediaId: gone.id } })).toBeNull();
      expect((await prisma.mediaThumbnail.findUniqueOrThrow({ where: { mediaId: sizeless.id } })).width).toBe(640);
      expect((await prisma.mediaThumbnail.findUniqueOrThrow({ where: { mediaId: has.id } })).width).toBe(1);
      expect(await migrateThumbnailsToDb(prisma, storage)).toEqual({ moved: 0, missing: 1, sized: 0 }); // idempotent
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("requeueFailed resets attempts and media status", async () => {
    const m = await media({ status: "FAILED" });
    await prisma.job.create({ data: { mediaId: m.id, type: "THUMBNAIL", status: "FAILED", attempts: 3, error: "boom" } });

    const before = await jobSummary(prisma);
    expect(before.counts).toEqual([{ type: "THUMBNAIL", status: "FAILED", count: 1 }]);
    expect(before.failed[0]).toMatchObject({ mediaId: m.id, error: "boom" });

    expect(await requeueFailed(prisma)).toBe(1);
    const j = await prisma.job.findFirstOrThrow();
    expect(j).toMatchObject({ status: "QUEUED", attempts: 0, error: null });
    expect((await prisma.media.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("PENDING");
    expect(await requeueFailed(prisma)).toBe(0);
  });

  it("requeueFailed brings a failed overlay job back without touching the media status", async () => {
    const m = await media({ status: "READY" });
    await prisma.job.create({ data: { mediaId: m.id, type: "OCR_OVERLAY", status: "FAILED", attempts: 3, error: "boom" } });
    expect(await requeueFailed(prisma)).toBe(1);
    expect((await prisma.job.findFirstOrThrow()).status).toBe("QUEUED");
    expect((await prisma.media.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("READY");
  });
});
