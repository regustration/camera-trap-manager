// Camera clock handling.
//
// A trail camera has no timezone: it records a "wall clock". ffprobe's creation_time ends in "Z" but
// the samples prove it is that wall clock (matches the burned-in overlay and the file mtime).
// We therefore carry wall clocks as "floating" Dates whose UTC fields equal the wall fields, and only
// convert to a real instant (takenAt) using the deployment's IANA timezone.

export type WallClock = Date;

const MS = { sec: 1000, day: 86_400_000 };

/** Interpret an ISO string's fields as wall clock, ignoring any trailing Z (see header). */
export function wallFromIso(iso: string): WallClock {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid date: ${iso}`);
  return d;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

/** The wall clock a real instant shows in `tz`, as a floating Date. */
export function wallFromInstant(instant: Date, tz: string): WallClock {
  const p: Record<string, number> = {};
  for (const part of formatterFor(tz).formatToParts(instant)) {
    if (part.type !== "literal") p[part.type] = Number(part.value);
  }
  return new Date(Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!));
}

/** Convert a wall clock in `tz` to the real UTC instant (handles DST by iterating). */
export function wallToUtc(wall: WallClock, tz: string): Date {
  let instant = new Date(wall.getTime());
  for (let i = 0; i < 3; i++) {
    const shown = wallFromInstant(instant, tz).getTime();
    const err = shown - instant.getTime(); // tz offset at this instant
    instant = new Date(wall.getTime() - err);
  }
  return instant;
}

/** ISO 8601 with the zone's UTC offset, e.g. "2026-07-22T10:09:00+08:00" ("Z" when the offset is 0). */
export function formatIsoWithOffset(instant: Date, tz: string): string {
  const wall = wallFromInstant(instant, tz);
  const offsetMin = Math.round((wall.getTime() - Math.floor(instant.getTime() / 1000) * 1000) / 60_000);
  const local = wall.toISOString().slice(0, 19);
  if (offsetMin === 0) return `${local}Z`;
  const sign = offsetMin < 0 ? "-" : "+";
  const abs = Math.abs(offsetMin);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${local}${sign}${hh}:${mm}`;
}

export function applyOffset(wall: WallClock, offsetSec: number): WallClock {
  return new Date(wall.getTime() + offsetSec * MS.sec);
}

/** Offset (seconds) that turns the camera's recorded wall clock into the true wall clock. */
export function anchorOffsetSec(rawWall: WallClock, trueWall: WallClock): number {
  return Math.round((trueWall.getTime() - rawWall.getTime()) / MS.sec);
}

// ---------------------------------------------------------------- corrections

export interface Correction {
  id: string;
  offsetSec: number;
  /** Optional range on the RAW wall clock this correction applies to (inclusive). */
  rawFrom?: WallClock | null;
  rawTo?: WallClock | null;
  createdAt: Date;
  revertedAt?: Date | null;
}

/** The newest non-reverted correction whose range contains `raw` wins. */
export function resolveOffset(raw: WallClock, corrections: readonly Correction[]) {
  const t = raw.getTime();
  const hit = corrections
    .filter((c) => !c.revertedAt)
    .filter((c) => (c.rawFrom ? t >= c.rawFrom.getTime() : true) && (c.rawTo ? t <= c.rawTo.getTime() : true))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  return hit ? { offsetSec: hit.offsetSec, correctionId: hit.id } : { offsetSec: 0, correctionId: null };
}

// ---------------------------------------------------------------- anomaly detection

export type TimeIssueCode =
  | "FUTURE"
  | "BEFORE_DEPLOYMENT"
  | "AFTER_DEPLOYMENT"
  | "BATCH_OUTLIER"
  | "SOURCE_MISMATCH"
  | "FILENAME_DATE_MISMATCH";

/**
 * "SUSPECT" issues make the file's time untrustworthy and send the batch to review.
 * "WARNING" issues are shown but do not change the status (e.g. file mtime is easily lost by copy/upload).
 */
export type TimeIssueSeverity = "SUSPECT" | "WARNING";

export interface TimeIssue {
  code: TimeIssueCode;
  severity: TimeIssueSeverity;
  message: string;
}

export interface Deployment {
  tz: string;
  /** Real instants. */
  start?: Date | null;
  end?: Date | null;
}

/**
 * Flag the indicators a single file can show. Batch-level outliers are found separately with
 * findBatchOutliers() because they need the other files.
 *
 * `slackDays` is how far outside the deployment window we still accept (people retrieve cards late).
 */
export function assessTime(input: {
  /** Effective wall clock (after corrections): used for window/future checks. */
  wall: WallClock;
  /** Wall clock as the camera recorded it: used for checks against other camera-clock sources. */
  rawWall?: WallClock;
  deployment: Deployment;
  mtimeWall?: WallClock | null;
  filenameMonthDay?: { month: number; day: number } | null;
  now?: Date;
  slackDays?: number;
  sourceToleranceSec?: number;
}): TimeIssue[] {
  const { wall, deployment, mtimeWall, filenameMonthDay } = input;
  const now = input.now ?? new Date();
  const slack = (input.slackDays ?? 2) * MS.day;
  const tol = (input.sourceToleranceSec ?? 2 * 3600) * MS.sec;
  const issues: TimeIssue[] = [];
  const instant = wallToUtc(wall, deployment.tz);

  if (instant.getTime() > now.getTime() + MS.day) {
    issues.push({ code: "FUTURE", severity: "SUSPECT", message: `Time ${instant.toISOString()} is in the future` });
  }
  if (deployment.start && instant.getTime() < deployment.start.getTime() - slack) {
    issues.push({ code: "BEFORE_DEPLOYMENT", severity: "SUSPECT", message: `Before deployment start ${deployment.start.toISOString()}` });
  }
  if (deployment.end && instant.getTime() > deployment.end.getTime() + slack) {
    issues.push({ code: "AFTER_DEPLOYMENT", severity: "SUSPECT", message: `After deployment end ${deployment.end.toISOString()}` });
  }
  const raw = input.rawWall ?? wall;
  if (mtimeWall && Math.abs(mtimeWall.getTime() - raw.getTime()) > tol) {
    issues.push({
      code: "SOURCE_MISMATCH",
      severity: "WARNING",
      message: "Container time and file modified time disagree (mtime may be lost by copy/upload)",
    });
  }
  if (filenameMonthDay) {
    const m = raw.getUTCMonth() + 1;
    const d = raw.getUTCDate();
    if (m !== filenameMonthDay.month || d !== filenameMonthDay.day) {
      issues.push({ code: "FILENAME_DATE_MISMATCH", severity: "WARNING", message: "MMDD in filename differs from recorded date" });
    }
  }
  return issues;
}

/**
 * Within one batch (one SD card, one deployment) a wrong clock stands out far from the rest.
 * Returns true for walls further than `thresholdDays` from the batch median.
 */
export function findBatchOutliers(walls: readonly WallClock[], thresholdDays = 180): boolean[] {
  if (walls.length < 3) return walls.map(() => false);
  const sorted = walls.map((w) => w.getTime()).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  return walls.map((w) => Math.abs(w.getTime() - median) > thresholdDays * MS.day);
}

// ---------------------------------------------------------------- resolve everything

export type TimeSource = "CONTAINER" | "EXIF" | "FILE_MTIME";
export type TimeStatus = "OK" | "SUSPECT" | "CORRECTED";

export interface ResolvedTime {
  cameraTimeRaw: WallClock;
  cameraTimeSource: TimeSource;
  appliedOffsetSec: number;
  correctionId: string | null;
  takenAt: Date;
  timeStatus: TimeStatus;
  issues: TimeIssue[];
}

/** Pick the best raw source, apply corrections, convert to UTC, assess. */
export function resolveTime(input: {
  containerWall?: WallClock | null;
  exifWall?: WallClock | null;
  mtimeWall?: WallClock | null;
  deployment: Deployment;
  corrections?: readonly Correction[];
  filenameMonthDay?: { month: number; day: number } | null;
  batchOutlier?: boolean;
  now?: Date;
}): ResolvedTime {
  const picked: [WallClock, TimeSource] | null = input.exifWall
    ? [input.exifWall, "EXIF"]
    : input.containerWall
      ? [input.containerWall, "CONTAINER"]
      : input.mtimeWall
        ? [input.mtimeWall, "FILE_MTIME"]
        : null;
  if (!picked) throw new Error("No usable time source");
  const [raw, source] = picked;

  const { offsetSec, correctionId } = resolveOffset(raw, input.corrections ?? []);
  const effective = applyOffset(raw, offsetSec);
  const issues = assessTime({
    wall: effective,
    rawWall: raw,
    deployment: input.deployment,
    mtimeWall: source === "FILE_MTIME" ? null : input.mtimeWall,
    filenameMonthDay: input.filenameMonthDay,
    now: input.now,
  });
  if (input.batchOutlier && offsetSec === 0) {
    issues.push({ code: "BATCH_OUTLIER", severity: "SUSPECT", message: "Far from the rest of the batch" });
  }

  const suspect = issues.some((i) => i.severity === "SUSPECT");
  const timeStatus: TimeStatus = suspect ? "SUSPECT" : offsetSec !== 0 ? "CORRECTED" : "OK";
  return {
    cameraTimeRaw: raw,
    cameraTimeSource: source,
    appliedOffsetSec: offsetSec,
    correctionId,
    takenAt: wallToUtc(effective, input.deployment.tz),
    timeStatus,
    issues,
  };
}
