// Behaviour every InboxSource (with its matching Storage) must have. LocalInbox runs it now; PCloudInbox later.
import type { Storage } from "@ctm/core";
import { describe, expect, it } from "vitest";
import { adopt, restore } from "../src/inbox/adopt.ts";
import type { InboxEntry, InboxSource } from "../src/inbox/source.ts";

export interface InboxHarness {
  source: InboxSource;
  storage: Storage;
  /** Create (or replace) a file in the inbox, as a person copying from an SD card would. */
  drop(relPath: string, content: string, mtimeMs: number): Promise<void>;
  /** Read what the storage holds under `key`, or null. */
  stored(key: string): Promise<string | null>;
  cleanup(): Promise<void>;
}

async function listAll(source: InboxSource): Promise<InboxEntry[]> {
  const out: InboxEntry[] = [];
  for await (const e of source.scan()) out.push(e);
  return out.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

export function inboxSourceContract(name: string, make: () => Promise<InboxHarness>) {
  describe(`InboxSource contract: ${name}`, () => {
    const MTIME = Date.UTC(2026, 6, 9, 9, 48, 55); // the camera's clock, not "now"

    async function withHarness(fn: (h: InboxHarness) => Promise<void>) {
      const h = await make();
      try {
        await fn(h);
      } finally {
        await h.cleanup();
      }
    }

    it("lists files in nested folders with size and the original modification time", () =>
      withHarness(async (h) => {
        await h.drop("Proj/SD1/DCIM/100/a.mp4", "12345", MTIME);
        await h.drop("Proj/SD2/b.jpg", "123", MTIME + 1000);
        const all = await listAll(h.source);
        expect(all.map((e) => e.relPath)).toEqual(["Proj/SD1/DCIM/100/a.mp4", "Proj/SD2/b.jpg"]);
        expect(all[0]).toMatchObject({ sizeBytes: 5, mtimeMs: MTIME });
        expect(all[1]).toMatchObject({ sizeBytes: 3, mtimeMs: MTIME + 1000 });
      }));

    it("shows a file that is still being copied with its growing size", () =>
      withHarness(async (h) => {
        await h.drop("Proj/SD/a.mp4", "12", MTIME);
        const first = (await listAll(h.source))[0]!;
        await h.drop("Proj/SD/a.mp4", "123456", MTIME);
        const second = (await listAll(h.source))[0]!;
        expect(first.sizeBytes).toBe(2);
        expect(second.sizeBytes).toBe(6);
        expect(second.ref).toBe(first.ref);
      }));

    it("hands out a readable local file", () =>
      withHarness(async (h) => {
        await h.drop("Proj/SD/a.mp4", "hello", MTIME);
        const e = (await listAll(h.source))[0]!;
        const { readFile } = await import("node:fs/promises");
        expect(await h.source.withLocalFile(e, (p) => readFile(p, "utf8"))).toBe("hello");
      }));

    it("quarantine removes the file from the scan and keeps it out of later scans", () =>
      withHarness(async (h) => {
        await h.drop("Proj/SD/a.mp4", "x", MTIME);
        await h.drop("Proj/SD/b.mp4", "y", MTIME);
        const [a] = await listAll(h.source);
        await h.source.quarantine(a!, "duplicate", "batch-1");
        expect((await listAll(h.source)).map((e) => e.relPath)).toEqual(["Proj/SD/b.mp4"]);
      }));

    it("quarantine never overwrites an earlier file with the same name", () =>
      withHarness(async (h) => {
        await h.drop("Proj/SD/a.mp4", "first", MTIME);
        await h.source.quarantine((await listAll(h.source))[0]!, "failed", "batch-1");
        await h.drop("Proj/SD/a.mp4", "second", MTIME);
        await h.source.quarantine((await listAll(h.source))[0]!, "failed", "batch-1");
        expect(await listAll(h.source)).toEqual([]);
      }));

    it("adopt moves the file into storage, keeps its modification time, and empties the inbox", () =>
      withHarness(async (h) => {
        await h.drop("Proj/SD/a.mp4", "payload", MTIME);
        const e = (await listAll(h.source))[0]!;
        await adopt(h.source, h.storage, e, "originals/ab/abc.mp4");
        expect(await h.stored("originals/ab/abc.mp4")).toBe("payload");
        expect(await listAll(h.source)).toEqual([]);
        const { stat } = await import("node:fs/promises");
        expect(Math.floor((await stat(h.storage.localPath!("originals/ab/abc.mp4"))).mtimeMs)).toBe(MTIME);
      }));

    it("restore puts the file back exactly where it was", () =>
      withHarness(async (h) => {
        await h.drop("Proj/SD/a.mp4", "payload", MTIME);
        const e = (await listAll(h.source))[0]!;
        await adopt(h.source, h.storage, e, "originals/ab/abc.mp4");
        await restore(h.source, h.storage, e, "originals/ab/abc.mp4");
        expect(await h.stored("originals/ab/abc.mp4")).toBeNull();
        const back = await listAll(h.source);
        expect(back).toHaveLength(1);
        expect(back[0]).toMatchObject({ relPath: "Proj/SD/a.mp4", sizeBytes: 7, mtimeMs: MTIME });
      }));

    it("exists() follows the file through adopt and restore", () =>
      withHarness(async (h) => {
        await h.drop("Proj/SD/a.mp4", "payload", MTIME);
        const e = (await listAll(h.source))[0]!;
        expect(await h.source.exists(e)).toBe(true);
        await adopt(h.source, h.storage, e, "originals/ab/abc.mp4");
        expect(await h.source.exists(e)).toBe(false);
        await restore(h.source, h.storage, e, "originals/ab/abc.mp4");
        expect(await h.source.exists(e)).toBe(true);
      }));

    it("never lists anything under _quarantine", () =>
      withHarness(async (h) => {
        await h.drop("Proj/SD/a.mp4", "x", MTIME);
        await h.source.quarantine((await listAll(h.source))[0]!, "duplicate", "b");
        await h.drop("Proj/SD/c.mp4", "x", MTIME);
        expect((await listAll(h.source)).every((e) => !e.relPath.startsWith("_quarantine/"))).toBe(true);
      }));
  });
}
