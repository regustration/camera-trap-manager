import { type BackpressureConfig, backpressureConfig } from "./backpressure.ts";

// What the scanner and processor need from "a place files get dropped". Local folder now, pCloud later.
export interface InboxEntry {
  /** Stable identity of the file within its source. Local: the relative path. pCloud: the file id. */
  ref: string;
  /** Relative to the inbox root, separated by `/`. */
  relPath: string;
  sizeBytes: number;
  /** The file's own modification time. One of the three clocks the time checks compare, so it must be the original's. */
  mtimeMs: number;
}

export type QuarantineReason = "duplicate" | "failed";

export interface InboxSource {
  readonly kind: "LOCAL" | "PCLOUD";
  /** Every regular file under the root except `_quarantine`. Filtering by name/type is the scanner's job. */
  scan(): AsyncIterable<InboxEntry>;
  /** Is the file still in the inbox? Crash recovery asks before deciding what to do with a half-finished import. */
  exists(e: InboxEntry): Promise<boolean>;
  /** Give `fn` a real path to read from. Local: the file in place. pCloud: a temporary download. */
  withLocalFile<T>(e: InboxEntry, fn: (path: string) => Promise<T>): Promise<T>;
  /** Move the file out of the inbox into the quarantine area. Afterwards `scan` no longer lists it. */
  quarantine(e: InboxEntry, reason: QuarantineReason, batchId: string): Promise<void>;
  /** Path on this machine, if the source is a local disk (lets `adopt` rename instead of copy). */
  localPath?(e: InboxEntry): string;
}

/** Source-specific settings, read once at startup. null = the inbox feature is off. */
export interface InboxConfig {
  dir: string;
  scanSec: number;
  settleSec: number;
  processSec: number;
  chunk: number;
  claimTimeoutMin: number;
  /** Stop taking new files while too much waits to upload to pCloud. null = off (no PCLOUD_CACHE_DIR). */
  backpressure: BackpressureConfig | null;
}

function num(v: string | undefined, dflt: number, min: number): number {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) && n >= min ? n : dflt;
}

export function inboxConfig(env: NodeJS.ProcessEnv = process.env): InboxConfig | null {
  const dir = env.INBOX_DIR?.trim();
  if (!dir) return null;
  return {
    dir,
    scanSec: num(env.INBOX_SCAN_SEC, 15, 1),
    settleSec: num(env.INBOX_SETTLE_SEC, 30, 0),
    processSec: num(env.INBOX_PROCESS_SEC, 5, 1),
    chunk: Math.floor(num(env.INBOX_CHUNK, 20, 1)),
    claimTimeoutMin: num(env.INBOX_CLAIM_TIMEOUT_MIN, 30, 1),
    backpressure: backpressureConfig(env),
  };
}
