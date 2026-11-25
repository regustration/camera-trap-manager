import { existsSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { probeVideo } from "../src/probe.ts";
import { proxyKey, thumbKey } from "../src/storage.ts";
import { buildProxyArgs, buildThumbnailArgs, runFfmpeg, thumbnailSeekSec } from "../src/transcode.ts";

describe("arguments", () => {
  it("thumbnailSeekSec: a quarter in, never past the end, 0 when unknown", () => {
    expect(thumbnailSeekSec(20)).toBe(5);
    expect(thumbnailSeekSec(0.4)).toBe(0);
    expect(thumbnailSeekSec(null)).toBe(0);
    expect(thumbnailSeekSec(2)).toBe(0.5);
  });

  it("thumbnail args seek before -i (fast) and scale to 640 wide", () => {
    const a = buildThumbnailArgs("in.mov", "out.jpg", 20);
    expect(a.indexOf("-ss")).toBeLessThan(a.indexOf("-i"));
    expect(a[a.indexOf("-ss") + 1]).toBe("5.00");
    expect(a).toContain("scale=640:-2");
    expect(a.at(-1)).toBe("out.jpg");
  });

  it("proxy args: 720p cap, escaped comma, even width, faststart", () => {
    const a = buildProxyArgs("in.mov", "out.mp4", { fps: 25, hasAudio: true });
    const vf = a[a.indexOf("-vf") + 1]!;
    expect(vf).toBe("scale=-2:min(720\\,ih)");
    expect(a).toContain("+faststart");
    expect(a).toContain("aac");
  });

  it("proxy args halve frame rates above 30 and leave 30 and below alone", () => {
    const vf = (fps: number) => {
      const a = buildProxyArgs("i", "o", { fps, hasAudio: true });
      return a[a.indexOf("-vf") + 1]!;
    };
    expect(vf(60)).toBe("fps=30,scale=-2:min(720\\,ih)");
    expect(vf(30)).toBe("scale=-2:min(720\\,ih)");
    expect(vf(20)).toBe("scale=-2:min(720\\,ih)");
  });

  it("proxy args drop audio mapping when the source has none", () => {
    const a = buildProxyArgs("i", "o", { fps: 30, hasAudio: false });
    expect(a).toContain("-an");
    expect(a).not.toContain("0:a:0");
  });

  it("derived keys depend only on the media id", () => {
    const id = "0f2ba147-1d2b-4142-b6aa-b270278c528a";
    expect(thumbKey(id)).toBe(`thumbs/0f/${id}.jpg`);
    expect(proxyKey(id)).toBe(`proxies/0f/${id}.mp4`);
  });

  it("runFfmpeg reports a failing run with ffmpeg's own message", async () => {
    await expect(runFfmpeg(["-hide_banner", "-loglevel", "error", "-i", "does-not-exist.mov", "x.mp4"])).rejects.toThrow(
      /exited with/,
    );
  });

  it("runFfmpeg reports a missing binary clearly", async () => {
    await expect(runFfmpeg([], { ffmpegPath: "definitely-not-ffmpeg" })).rejects.toThrow(/cannot run/);
  });
});

const dir = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../tmp");
const small = join(dir, "bushnell-07090001.MOV"); // 1080p20, 15 s, PCM audio
const big = join(dir, "browning-IMG_0022.MP4"); // 2560x1440@60, 20 s, AAC
const present = existsSync(small) && existsSync(big);

describe.skipIf(!present)("real encodes", () => {
  const roots: string[] = [];
  afterAll(async () => {
    await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
  });
  const work = async () => {
    const d = await mkdtemp(join(tmpdir(), "ctm-enc-"));
    roots.push(d);
    return d;
  };

  it("thumbnail: a 640-wide JPEG", async () => {
    const out = join(await work(), "t.jpg");
    await runFfmpeg(buildThumbnailArgs(small, out, 15));
    const p = await probeVideo(out);
    expect(p.videoCodec).toBe("mjpeg");
    expect(p.width).toBe(640);
    expect(p.height).toBe(360);
    expect((await stat(out)).size).toBeGreaterThan(5_000);
  }, 60_000);

  it("proxy of a 1080p20 clip with PCM audio: 720p H.264/AAC, same length, much smaller", async () => {
    const out = join(await work(), "p.mp4");
    const src = await probeVideo(small);
    await runFfmpeg(buildProxyArgs(small, out, { fps: src.fps, hasAudio: !!src.audioCodec }));
    const p = await probeVideo(out);
    expect([p.videoCodec, p.audioCodec]).toEqual(["h264", "aac"]);
    expect([p.width, p.height]).toEqual([1280, 720]);
    expect(Math.round(p.fps!)).toBe(20);
    expect(p.durationSec).toBeCloseTo(src.durationSec!, 0);
    expect((await stat(out)).size).toBeLessThan((await stat(small)).size / 3);
  }, 120_000);

  it("proxy of a 2560x1440@60 clip: downscaled to 720p and halved to 30 fps", async () => {
    const out = join(await work(), "p.mp4");
    const src = await probeVideo(big);
    await runFfmpeg(buildProxyArgs(big, out, { fps: src.fps, hasAudio: !!src.audioCodec }));
    const p = await probeVideo(out);
    expect([p.width, p.height]).toEqual([1280, 720]);
    expect(Math.round(p.fps!)).toBe(30);
    expect(p.durationSec).toBeCloseTo(src.durationSec!, 0);
    expect((await stat(out)).size).toBeLessThan((await stat(big)).size / 5);
  }, 180_000);
});
