// Moving a file between the inbox and storage. Same disk: rename (atomic, no extra space, mtime kept).
// Different disks: copy, compare size, delete the source.
import type { Storage } from "@ctm/core";
import { copyFile, mkdir, rename, rm, stat, utimes } from "node:fs/promises";
import { dirname } from "node:path";
import type { InboxEntry, InboxSource } from "./source.ts";

/** Move a file, keeping its modification time. Creates the destination folder. Never leaves a half-written destination. */
export async function moveFile(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  try {
    await rename(from, to);
    return;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
  }
  // Another disk. Copy next to the target under a temp name, check, then rename into place.
  const before = await stat(from);
  const tmp = `${to}.${process.pid}.part`;
  try {
    await copyFile(from, tmp);
    const after = await stat(tmp);
    if (after.size !== before.size) throw new Error(`copy of ${from} is ${after.size} bytes, expected ${before.size}`);
    await utimes(tmp, before.atime, before.mtime);
    await rename(tmp, to);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
  await rm(from);
}

function paths(source: InboxSource, storage: Storage, entry: InboxEntry, key: string) {
  if (!source.localPath || !storage.localPath) {
    throw new Error(`adopt needs a local inbox and local storage (source ${source.kind})`);
  }
  return { inbox: source.localPath(entry), stored: storage.localPath(key) };
}

/** After this: storage has `key` and the inbox no longer has the file. */
export async function adopt(source: InboxSource, storage: Storage, entry: InboxEntry, key: string): Promise<void> {
  const p = paths(source, storage, entry, key);
  await moveFile(p.inbox, p.stored);
}

/** The reverse of `adopt`: put the file back where it was found. Used when recovering from a crash or a failed insert. */
export async function restore(source: InboxSource, storage: Storage, entry: InboxEntry, key: string): Promise<void> {
  const p = paths(source, storage, entry, key);
  await moveFile(p.stored, p.inbox);
}
