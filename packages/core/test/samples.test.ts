// Runs against the real camera files in <repo>/tmp. Skipped automatically if they are not there.
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { readFileFacts, resolveBatchTimes, sha256File } from "../src/analyze.ts";
import { LocalStorage, newMediaId, originalKey } from "../src/storage.ts";
import { anchorOffsetSec } from "../src/time.ts";

const dir = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../tmp");
const names = [
  "browning-IMG_0022.MP4",
  "browning-IMG_0053.MP4",
  "bushnell-01220006.MOV",
  "bushnell-07090001.MOV",
  "bushnell-07220012.MOV",
] as const;
const present = names.every((n) => existsSync(join(dir, n)));

const TPE = "Asia/Taipei";
const dep = { tz: TPE, start: new Date("2026-07-01T00:00:00Z"), end: new Date("2026-10-01T00:00:00Z") };
const now = new Date("2026-11-25T00:00:00Z");

describe.skipIf(!present)("real camera samples", () => {
  const facts = present ? Promise.all(names.map((n) => readFileFacts(join(dir, n), { tz: TPE }))) : Promise.resolve([]);
  const roots: string[] = [];
  afterAll(async () => {
    await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
  });

  it("probes resolution, fps, duration and codecs", async () => {
    const f = Object.fromEntries((await facts).map((x) => [x.originalFilename, x.probe]));
    expect(f["browning-IMG_0022.MP4"]).toMatchObject({ width: 2560, height: 1440, fps: 60, audioCodec: "aac", videoCodec: "h264" });
    expect(f["browning-IMG_0053.MP4"]).toMatchObject({ width: 1920, height: 1080, fps: 30, audioCodec: "pcm_s16le" });
    expect(f["bushnell-07090001.MOV"]).toMatchObject({ width: 1920, height: 1080, fps: 20 });
    expect(f["bushnell-07090001.MOV"]!.durationSec).toBeCloseTo(15, 1);
    expect(f["bushnell-07220012.MOV"]!.durationSec).toBeCloseTo(30.25, 1);
  });

  it("container time is the camera wall clock: it matches file mtime shown in Taipei", async () => {
    for (const x of await facts) {
      expect(x.containerWall, x.originalFilename).not.toBeNull();
      const diffMin = Math.abs(x.containerWall!.getTime() - x.mtimeWall.getTime()) / 60_000;
      expect(diffMin, x.originalFilename).toBeLessThan(2);
    }
  });

  it("flags only the wrong-clock file", async () => {
    const out = resolveBatchTimes(await facts, dep, [], now);
    const by = Object.fromEntries(out.map((o) => [o.originalFilename, o]));
    for (const n of names.filter((n) => n !== "bushnell-01220006.MOV")) {
      expect(by[n]!.time.timeStatus, n).toBe("OK");
    }
    const bad = by["bushnell-01220006.MOV"]!.time;
    expect(bad.timeStatus).toBe("SUSPECT");
    expect(bad.issues.map((i) => i.code).sort()).toEqual(["BATCH_OUTLIER", "BEFORE_DEPLOYMENT"]);
    // the overlay shows 2022-01-22 19:32:03, so container/mtime/filename agree with each other
    expect(bad.cameraTimeRaw.toISOString().slice(0, 16)).toBe("2022-01-22T19:32");
  });

  it("converts to UTC with the deployment timezone", async () => {
    const out = resolveBatchTimes(await facts, dep, [], now);
    const t = out.find((o) => o.originalFilename === "browning-IMG_0022.MP4")!.time;
    expect(t.takenAt.toISOString()).toBe("2026-07-22T02:09:00.000Z");
  });

  it("anchor correction fixes the wrong clock and keeps the raw time", async () => {
    const all = await facts;
    const bad = all.find((x) => x.originalFilename === "bushnell-01220006.MOV")!;
    const trueWall = new Date("2026-07-15T08:00:00Z"); // user-entered truth (placeholder date)
    const correction = {
      id: "c1",
      offsetSec: anchorOffsetSec(bad.containerWall!, trueWall),
      // scope to the raw range of the broken clock so good files are untouched
      rawFrom: new Date("2022-01-01T00:00:00Z"),
      rawTo: new Date("2022-12-31T23:59:59Z"),
      createdAt: now,
    };
    const out = resolveBatchTimes(all, dep, [correction], now);
    const fixed = out.find((o) => o.originalFilename === "bushnell-01220006.MOV")!.time;
    expect(fixed.timeStatus).toBe("CORRECTED");
    expect(fixed.takenAt.toISOString()).toBe("2026-07-15T00:00:00.000Z");
    expect(fixed.cameraTimeRaw.toISOString().slice(0, 4)).toBe("2022");
    for (const o of out.filter((o) => o.originalFilename !== "bushnell-01220006.MOV")) {
      expect(o.time.appliedOffsetSec, o.originalFilename).toBe(0);
      expect(o.time.timeStatus, o.originalFilename).toBe("OK");
    }
  });

  it("stores a sample byte-identical under an id-only key", async () => {
    const root = await mkdtemp(join(tmpdir(), "ctm-samples-"));
    roots.push(root);
    const store = new LocalStorage(root);
    const src = join(dir, "bushnell-07090001.MOV");
    const key = originalKey(newMediaId(), "mov");
    const stored = await store.put(src, key);
    expect(stored.sizeBytes).toBe((await facts).find((x) => x.path === src)!.sizeBytes);
    const copy = join(root, key);
    expect(await sha256File(copy)).toBe(await sha256File(src));
  });
});
