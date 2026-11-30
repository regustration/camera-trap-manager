import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { backpressureConfig, createBackpressure, dirSize, pendingFrom, shouldPause } from "../src/inbox/backpressure.ts";
import { inboxConfig } from "../src/inbox/source.ts";

const GB = 1024 ** 3;
const env = (o: Record<string, string>): NodeJS.ProcessEnv => o;

describe("backpressureConfig", () => {
  it("is off without PCLOUD_CACHE_DIR; defaults are 64 GB limit, 6 GB baseline, 30 s", () => {
    expect(backpressureConfig(env({}))).toBeNull();
    expect(backpressureConfig(env({ PCLOUD_CACHE_DIR: "  " }))).toBeNull();
    expect(backpressureConfig(env({ PCLOUD_CACHE_DIR: "D:\\.pcloud" }))).toEqual({
      cacheDir: "D:\\.pcloud",
      pauseAboveBytes: 64 * GB,
      baselineBytes: 6 * GB,
      measureEverySec: 30,
    });
  });

  it("reads the limit and baseline from the environment and ignores nonsense", () => {
    const c = backpressureConfig(env({ PCLOUD_CACHE_DIR: "x", INBOX_PAUSE_ABOVE_GB: "32", PCLOUD_CACHE_BASELINE_GB: "0", INBOX_PAUSE_CHECK_SEC: "5" }))!;
    expect([c.pauseAboveBytes, c.baselineBytes, c.measureEverySec]).toEqual([32 * GB, 0, 5]);
    const bad = backpressureConfig(env({ PCLOUD_CACHE_DIR: "x", INBOX_PAUSE_ABOVE_GB: "abc", PCLOUD_CACHE_BASELINE_GB: "-3" }))!;
    expect([bad.pauseAboveBytes, bad.baselineBytes]).toEqual([64 * GB, 6 * GB]);
  });

  it("is part of the inbox config", () => {
    expect(inboxConfig(env({ INBOX_DIR: "i" }))!.backpressure).toBeNull();
    expect(inboxConfig(env({ INBOX_DIR: "i", PCLOUD_CACHE_DIR: "c" }))!.backpressure?.cacheDir).toBe("c");
  });
});

describe("pendingFrom / shouldPause", () => {
  it("pending is the cache above its baseline, never negative", () => {
    expect(pendingFrom(10 * GB, 6 * GB)).toBe(4 * GB);
    expect(pendingFrom(2 * GB, 6 * GB)).toBe(0);
  });

  it("pauses at the limit and resumes only below 90% of it", () => {
    const limit = 64 * GB;
    expect(shouldPause(63 * GB, limit, false)).toBe(false);
    expect(shouldPause(64 * GB, limit, false)).toBe(true);
    expect(shouldPause(60 * GB, limit, true)).toBe(true); // still draining: stay paused
    expect(shouldPause(57 * GB, limit, true)).toBe(false); // < 57.6 GB: go on
  });
});

describe("dirSize", () => {
  const roots: string[] = [];
  afterAll(() => Promise.all(roots.map((r) => rm(r, { recursive: true, force: true }))));

  it("adds up files in nested folders", async () => {
    const root = await mkdtemp(join(tmpdir(), "ctm-bp-"));
    roots.push(root);
    await mkdir(join(root, "a", "b"), { recursive: true });
    await writeFile(join(root, "one"), Buffer.alloc(100));
    await writeFile(join(root, "a", "two"), Buffer.alloc(250));
    await writeFile(join(root, "a", "b", "three"), Buffer.alloc(7));
    expect(await dirSize(root)).toBe(357);
  });

  it("throws for a folder that is not there (the caller keeps its last decision)", async () => {
    await expect(dirSize(join(tmpdir(), "ctm-bp-does-not-exist"))).rejects.toThrow();
  });
});

describe("createBackpressure", () => {
  const cfg = { cacheDir: "c", pauseAboveBytes: 64 * GB, baselineBytes: 6 * GB, measureEverySec: 30 };
  function setup(sizes: Array<number | Error>) {
    const rows: Array<{ pendingBytes: bigint; paused: boolean }> = [];
    const logs: string[] = [];
    let t = 0;
    let i = 0;
    const prisma = { cloudSync: { upsert: async ({ create }: { create: { pendingBytes: bigint; paused: boolean } }) => void rows.push(create) } };
    const gate = createBackpressure(prisma as never, cfg, (l) => logs.push(l), {
      now: () => t,
      measure: async () => {
        const s = sizes[Math.min(i++, sizes.length - 1)]!;
        if (s instanceof Error) throw s;
        return s;
      },
    });
    return { gate, rows, logs, advance: (sec: number) => (t += sec * 1000), measured: () => i };
  }

  it("pauses above the limit, records it, and resumes once drained", async () => {
    const s = setup([20 * GB, 80 * GB, 70 * GB, 10 * GB]);
    expect(await s.gate.paused()).toBe(false);
    s.advance(31);
    expect(await s.gate.paused()).toBe(true); // 80 - 6 = 74 GB pending
    expect(s.logs.at(-1)).toMatch(/not taking new files/);
    s.advance(31);
    expect(await s.gate.paused()).toBe(true); // 64 GB: still above 90%
    s.advance(31);
    expect(await s.gate.paused()).toBe(false);
    expect(s.logs.at(-1)).toMatch(/taking new files again/);
    expect(s.rows.map((r) => r.paused)).toEqual([false, true, true, false]);
    expect(s.rows[1]!.pendingBytes).toBe(BigInt(74 * GB));
  });

  it("measures at most once per interval", async () => {
    const s = setup([80 * GB]);
    await s.gate.paused();
    s.advance(10);
    await s.gate.paused();
    await s.gate.paused();
    expect(s.measured()).toBe(1);
  });

  it("keeps its last decision when the cache cannot be measured", async () => {
    const s = setup([80 * GB, new Error("ENOENT")]);
    expect(await s.gate.paused()).toBe(true);
    s.advance(31);
    expect(await s.gate.paused()).toBe(true);
    expect(s.logs.some((l) => /cannot measure/.test(l))).toBe(true);
    expect(s.rows).toHaveLength(1);
  });
});
