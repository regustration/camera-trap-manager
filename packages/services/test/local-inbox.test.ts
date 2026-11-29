import { LocalStorage } from "@ctm/core";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { moveFile } from "../src/inbox/adopt.ts";
import { LocalInbox } from "../src/inbox/local-inbox.ts";
import { inboxSourceContract } from "./inbox-source.contract.ts";

inboxSourceContract("LocalInbox + LocalStorage", async () => {
  const base = await mkdtemp(join(tmpdir(), "ctm-inbox-"));
  const inboxDir = join(base, "inbox");
  const storage = new LocalStorage(join(base, "storage"));
  await mkdir(inboxDir, { recursive: true });
  return {
    source: new LocalInbox(inboxDir),
    storage,
    async drop(relPath, content, mtimeMs) {
      const p = join(inboxDir, ...relPath.split("/"));
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, content);
      await utimes(p, new Date(mtimeMs), new Date(mtimeMs));
    },
    async stored(key) {
      return readFile(storage.localPath(key), "utf8").catch(() => null);
    },
    cleanup: () => rm(base, { recursive: true, force: true }),
  };
});

describe("LocalInbox specifics", () => {
  it("fails loudly when the inbox folder does not exist (a typo in INBOX_DIR must not look like an empty inbox)", async () => {
    const inbox = new LocalInbox(join(tmpdir(), "ctm-does-not-exist-" + Date.now()));
    await expect(async () => {
      for await (const _ of inbox.scan()) void _;
    }).rejects.toThrow(/does not exist/);
  });

  it("refuses paths that leave the inbox", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ctm-inbox-"));
    try {
      const inbox = new LocalInbox(dir);
      const e = { ref: "x", relPath: "../outside.mp4", sizeBytes: 1, mtimeMs: 1 };
      await expect(inbox.withLocalFile(e, async () => 1)).rejects.toThrow(/escapes/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("moveFile creates the destination folder and keeps the modification time", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ctm-move-"));
    try {
      const from = join(dir, "a.bin");
      await writeFile(from, "abc");
      const t = new Date("2026-07-09T09:48:55Z");
      await utimes(from, t, t);
      await moveFile(from, join(dir, "deep", "er", "b.bin"));
      expect((await stat(join(dir, "deep", "er", "b.bin"))).mtime.getTime()).toBe(t.getTime());
      await expect(stat(from)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
