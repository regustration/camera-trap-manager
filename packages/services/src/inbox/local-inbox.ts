import { QUARANTINE_DIR } from "@ctm/core";
import { opendir, stat } from "node:fs/promises";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { moveFile } from "./adopt.ts";
import type { InboxEntry, InboxSource, QuarantineReason } from "./source.ts";

/** An inbox that is a plain folder (a local disk, or a mounted drive such as pCloud Drive). */
export class LocalInbox implements InboxSource {
  readonly kind = "LOCAL" as const;
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  /** Absolute path of a relative `/`-separated path, refusing anything that would leave the root. */
  private abs(relPath: string): string {
    const full = resolve(this.root, ...relPath.split("/"));
    if (full !== this.root && !full.startsWith(this.root + sep)) throw new Error(`Path escapes inbox: ${relPath}`);
    return full;
  }

  localPath(e: InboxEntry): string {
    return this.abs(e.relPath);
  }

  async *scan(): AsyncIterable<InboxEntry> {
    yield* this.walk(this.root, "");
  }

  private async *walk(dir: string, rel: string): AsyncIterable<InboxEntry> {
    let handle;
    try {
      handle = await opendir(dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT" && rel === "") throw new Error(`Inbox folder does not exist: ${dir}`);
      if (rel !== "" && ["ENOENT", "EACCES", "EPERM"].includes((e as NodeJS.ErrnoException).code ?? "")) return; // vanished or unreadable subfolder
      throw e;
    }
    for await (const d of handle) {
      const relPath = rel === "" ? d.name : `${rel}/${d.name}`;
      if (d.isDirectory()) {
        if (rel === "" && d.name === QUARANTINE_DIR) continue;
        yield* this.walk(join(dir, d.name), relPath);
      } else if (d.isFile()) {
        // The file may be moved or deleted between listing and stat: just skip it, the next scan sees the truth.
        const st = await stat(join(dir, d.name)).catch(() => null);
        if (st?.isFile()) yield { ref: relPath, relPath, sizeBytes: st.size, mtimeMs: Math.floor(st.mtimeMs) };
      }
    }
  }

  async exists(e: InboxEntry): Promise<boolean> {
    return stat(this.abs(e.relPath)).then((s) => s.isFile(), () => false);
  }

  async withLocalFile<T>(e: InboxEntry, fn: (path: string) => Promise<T>): Promise<T> {
    return fn(this.abs(e.relPath));
  }

  async quarantine(e: InboxEntry, reason: QuarantineReason, batchId: string): Promise<void> {
    const from = this.abs(e.relPath);
    const base = join(this.root, QUARANTINE_DIR, reason, batchId, dirname(e.relPath));
    let to = join(base, basename(e.relPath));
    // Two files can share a name once their folders are flattened away or a name comes back: never overwrite.
    for (let n = 1; await stat(to).then(() => true, () => false); n++) {
      to = join(base, `${basename(e.relPath, extname(e.relPath))} (${n})${extname(e.relPath)}`);
    }
    await moveFile(from, to);
  }
}
