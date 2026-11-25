import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { basename } from "node:path";
import { stat } from "node:fs/promises";
import { type FilenameInfo, parseCameraFilename, stripBrandPrefix } from "./filename.ts";
import { type ProbeResult, probeVideo } from "./probe.ts";
import {
  type Correction,
  type Deployment,
  type ResolvedTime,
  type WallClock,
  findBatchOutliers,
  resolveTime,
  wallFromInstant,
  wallFromIso,
} from "./time.ts";

export async function sha256File(path: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest("hex");
}

export interface FileFacts {
  path: string;
  originalFilename: string;
  sha256: string;
  sizeBytes: number;
  probe: ProbeResult;
  filename: FilenameInfo;
  containerWall: WallClock | null;
  /** File modified time shown as the wall clock in `tz` (SD cards store camera-local time). */
  mtimeWall: WallClock;
}

/** Read everything we can learn from one file without touching the database. */
export async function readFileFacts(
  path: string,
  opts: { tz: string; originalFilename?: string },
): Promise<FileFacts> {
  const originalFilename = opts.originalFilename ?? basename(path);
  const [st, probe, sha256] = await Promise.all([stat(path), probeVideo(path), sha256File(path)]);
  return {
    path,
    originalFilename,
    sha256,
    sizeBytes: st.size,
    probe,
    filename: parseCameraFilename(stripBrandPrefix(originalFilename)),
    containerWall: probe.containerCreationTime ? wallFromIso(probe.containerCreationTime) : null,
    mtimeWall: wallFromInstant(st.mtime, opts.tz),
  };
}

export interface AnalyzedFile extends FileFacts {
  time: ResolvedTime;
}

/**
 * Analyze a whole batch (one SD card / one deployment): resolve each file's time, apply corrections,
 * and flag the ones that sit far from the batch median.
 */
export function resolveBatchTimes(
  facts: readonly FileFacts[],
  deployment: Deployment,
  corrections: readonly Correction[] = [],
  now = new Date(),
): AnalyzedFile[] {
  const raws = facts.map((f) => f.containerWall ?? f.mtimeWall);
  const outliers = findBatchOutliers(raws);
  return facts.map((f, i) => ({
    ...f,
    time: resolveTime({
      containerWall: f.containerWall,
      mtimeWall: f.mtimeWall,
      deployment,
      corrections,
      filenameMonthDay: f.filename.monthDay,
      batchOutlier: outliers[i],
      now,
    }),
  }));
}
