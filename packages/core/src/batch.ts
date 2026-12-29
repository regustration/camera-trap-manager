// A batch = one SD card of one camera. Its name tells when the card started recording and when it was collected.

/** The calendar day ("YYYY-MM-DD") an instant falls on in `tz`. */
export function localDay(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** "YYYYMMDD-MMDD": first recorded day in full, collection day without the year (it is never before the start). */
export function batchName(startDay: string, retrievedDay: string): string {
  return `${startDay.replaceAll("-", "")}-${retrievedDay.slice(5).replace("-", "")}`;
}

export interface BatchStartInput {
  /** The collection day of the previous batch on the same deployment. */
  previousRetrievedDay?: string | null;
  /** The deployment's start, as a day in its own timezone. */
  deploymentStartDay?: string | null;
  /** The first file of this batch, as a day in the deployment's timezone. */
  firstMediaDay?: string | null;
  retrievedDay: string;
}

/**
 * The day this card started recording: the previous batch's collection day, else the deployment start,
 * else the first file. A start after the collection day cannot be right (a stale deployment start), so it
 * falls back to the first file.
 */
export function batchStartDay(i: BatchStartInput): string {
  const guess = i.previousRetrievedDay ?? i.deploymentStartDay ?? i.firstMediaDay ?? i.retrievedDay;
  return guess > i.retrievedDay ? (i.firstMediaDay ?? i.retrievedDay) : guess;
}

export interface PeriodBatch {
  id: string;
  /** "YYYY-MM-DD"; null when nobody recorded it. */
  startedDay: string | null;
  retrievedDay: string;
  /** First recorded day, the last resort for a start. */
  firstMediaDay?: string | null;
}

/**
 * The days each card of one deployment was out, so that a break between two cards is not counted as working time.
 * A card without a recorded start follows the card before it (else the deployment start, else its first file).
 */
export function batchPeriods(batches: readonly PeriodBatch[], deploymentStartDay: string | null): Array<{ id: string; fromDay: string; toDay: string }> {
  const sorted = [...batches].sort((a, b) => a.retrievedDay.localeCompare(b.retrievedDay));
  return sorted.map((b, i) => {
    const previous = sorted[i - 1]?.retrievedDay ?? null;
    const guess = b.startedDay ?? previous ?? deploymentStartDay ?? b.firstMediaDay ?? b.retrievedDay;
    return { id: b.id, fromDay: guess > b.retrievedDay ? (b.firstMediaDay ?? b.retrievedDay) : guess, toDay: b.retrievedDay };
  });
}

/** Add -2, -3 … until the name is free (names are unique per camera). */
export function uniqueBatchName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}
