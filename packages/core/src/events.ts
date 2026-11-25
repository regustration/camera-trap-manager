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
