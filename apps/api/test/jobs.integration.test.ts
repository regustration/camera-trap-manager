import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { enqueueMissingDerived, jobSummary, requeueFailed } from "../src/services/jobs.ts";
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

  it("enqueueMissingDerived creates only the jobs that are missing, once", async () => {
    const read = new Date();
    const bare = await media(); // thumbnail + proxy + overlay reading
    await media({ thumbPath: "thumbs/ab/x.jpg" }); // proxy + overlay
    await media({ thumbPath: "thumbs/ab/y.jpg", proxyPath: "proxies/ab/y.mp4", overlayReadAt: read }); // complete
    const unread = await media({ thumbPath: "thumbs/ab/z.jpg", proxyPath: "proxies/ab/z.mp4", status: "READY" }); // only the overlay is missing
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
