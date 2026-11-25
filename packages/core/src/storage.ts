// Storage abstraction. Local folder now; a pCloud implementation plugs in later (same interface).
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import type { Readable } from "node:stream";

export interface StoredObject {
  key: string;
  sizeBytes: number;
}

export interface Storage {
  /** Absolute path of the object on this machine, if the backend is a local disk (lets ffmpeg read in place). */
  localPath?(key: string): string;
  put(localPath: string, key: string): Promise<StoredObject>;
  open(key: string, range?: { start: number; end: number }): Readable;
  exists(key: string): Promise<boolean>;
  move(fromKey: string, toKey: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/**
 * Object key = f(media id) only. Never put capture time or camera in it, so correcting a clock
 * never requires moving stored files.   originals/<first 2 of id>/<id>.<ext>
 */
export function originalKey(mediaId: string, ext: string): string {
  const clean = ext.replace(/^\./, "").toLowerCase();
  return `originals/${mediaId.slice(0, 2)}/${mediaId}.${clean}`;
}

/** Derived files follow the same rule: keys come from the media id only. */
export function thumbKey(mediaId: string): string {
  return `thumbs/${mediaId.slice(0, 2)}/${mediaId}.jpg`;
}

export function proxyKey(mediaId: string): string {
  return `proxies/${mediaId.slice(0, 2)}/${mediaId}.mp4`;
}

export function newMediaId(): string {
  return randomUUID();
}

export class LocalStorage implements Storage {
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    if (isAbsolute(key)) throw new Error(`Invalid key: ${key}`);
    const full = resolve(this.root, normalize(key));
    const rel = relative(this.root, full);
    if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`Key escapes storage root: ${key}`);
    return full;
  }

  localPath(key: string): string {
    return this.path(key);
  }

  async put(localPath: string, key: string): Promise<StoredObject> {
    const dest = this.path(key);
    await mkdir(dirname(dest), { recursive: true });
    const tmp = join(dirname(dest), `.${randomUUID()}.part`);
    await copyFile(localPath, tmp);
    await rename(tmp, dest); // atomic: readers never see half-written files
    return { key, sizeBytes: (await stat(dest)).size };
  }

  open(key: string, range?: { start: number; end: number }): Readable {
    return createReadStream(this.path(key), range);
  }

  async exists(key: string): Promise<boolean> {
    return stat(this.path(key)).then(
      () => true,
      () => false,
    );
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const to = this.path(toKey);
    await mkdir(dirname(to), { recursive: true });
    await rename(this.path(fromKey), to);
  }

  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}
