// Build a time-correction plan from a user action, without changing anything.
// The UI shows `affected` as a before/after preview; only after the user confirms do we persist a
// TimeCorrection row and recompute media.takenAt (never touching storage keys).
import { type WallClock, anchorOffsetSec, applyOffset, wallToUtc } from "./time.ts";

const DAY = 86_400_000;

export interface CorrectionItem {
  id: string;
  rawWall: WallClock;
}

export type CorrectionInput =
  | {
      method: "ANCHOR";
      /** The file the user looked at, and the real wall-clock time they say it was recorded. */
      anchorId: string;
      trueWall: WallClock;
      rawFrom?: WallClock;
      rawTo?: WallClock;
      /** Default scope is the anchor's raw time +/- this many days (the same broken clock stretch). */
      spanDays?: number;
    }
  | { method: "SHIFT"; offsetSec: number; rawFrom?: WallClock; rawTo?: WallClock };

export interface CorrectionPlan {
  method: CorrectionInput["method"];
  offsetSec: number;
  rawFrom: WallClock | null;
  rawTo: WallClock | null;
  affected: Array<{ id: string; rawWall: WallClock; beforeUtc: Date; afterUtc: Date }>;
}

export function planCorrection(items: readonly CorrectionItem[], input: CorrectionInput, tz: string): CorrectionPlan {
  let offsetSec: number;
  let rawFrom: WallClock | null = input.rawFrom ?? null;
  let rawTo: WallClock | null = input.rawTo ?? null;

  if (input.method === "ANCHOR") {
    const anchor = items.find((i) => i.id === input.anchorId);
    if (!anchor) throw new Error(`Anchor media not found: ${input.anchorId}`);
    offsetSec = anchorOffsetSec(anchor.rawWall, input.trueWall);
    const span = (input.spanDays ?? 30) * DAY;
    rawFrom ??= new Date(anchor.rawWall.getTime() - span);
    rawTo ??= new Date(anchor.rawWall.getTime() + span);
  } else {
    offsetSec = input.offsetSec;
  }
  if (offsetSec === 0) throw new Error("Offset is zero: nothing to correct");

  const affected = items
    .filter((i) => (!rawFrom || i.rawWall >= rawFrom) && (!rawTo || i.rawWall <= rawTo))
    .map((i) => ({
      id: i.id,
      rawWall: i.rawWall,
      beforeUtc: wallToUtc(i.rawWall, tz),
      afterUtc: wallToUtc(applyOffset(i.rawWall, offsetSec), tz),
    }));

  return { method: input.method, offsetSec, rawFrom, rawTo, affected };
}
