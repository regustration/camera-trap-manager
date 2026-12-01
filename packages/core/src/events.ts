// Group media into events: same deployment, consecutive items closer than `gapSec`.
// Must be re-run after any time correction because it depends on takenAt.

export interface EventInput {
  id: string;
  takenAt: Date;
  durationSec?: number | null;
}

export function groupEvents<T extends EventInput>(items: readonly T[], gapSec = 60): T[][] {
  const sorted = [...items].sort((a, b) => a.takenAt.getTime() - b.takenAt.getTime());
  const groups: T[][] = [];
  let lastEnd = Number.NEGATIVE_INFINITY;
  for (const item of sorted) {
    const start = item.takenAt.getTime();
    if (groups.length === 0 || start - lastEnd > gapSec * 1000) groups.push([]);
    groups[groups.length - 1]!.push(item);
    lastEnd = Math.max(lastEnd, start + (item.durationSec ?? 0) * 1000);
  }
  return groups;
}

/**
 * Group per batch: events never span two batches. Changing an SD card takes far longer than `gapSec`, so
 * this changes nothing in practice; it makes "an event belongs to exactly one batch" hold by construction.
 * Items without a batch share one group of their own.
 */
export function groupEventsByBatch<T extends EventInput & { batchId: string | null }>(
  items: readonly T[],
  gapSec = 60,
): Array<{ batchId: string | null; items: T[] }> {
  const byBatch = new Map<string | null, T[]>();
  for (const it of items) {
    const list = byBatch.get(it.batchId) ?? [];
    list.push(it);
    byBatch.set(it.batchId, list);
  }
  const out: Array<{ batchId: string | null; items: T[] }> = [];
  for (const [batchId, list] of byBatch) for (const g of groupEvents(list, gapSec)) out.push({ batchId, items: g });
  return out.sort((a, b) => a.items[0]!.takenAt.getTime() - b.items[0]!.takenAt.getTime());
}
