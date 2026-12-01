import { groupEventsByBatch } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import { archivedBatchIds } from "./batch.ts";

export interface RebuildResult {
  events: number;
  /** Observations carried over from an event that disappeared (merged/split) to its successor. */
  observationsMoved: number;
}

/**
 * Recompute events for one deployment from takenAt (grouped inside each batch, never across two). Needed after anything that moves times
 * (import, time correction, revert).
 *
 * Species tags live on events, so events must keep their identity when the grouping changes:
 *  - a new group reuses the old event it overlaps most (same id => its observations stay);
 *  - an old event that lost its identity (merge) hands its observations to the group that took
 *    most of its media; if it only had media that vanished, its observations go with it.
 * Split: the larger part keeps the tags, the smaller part starts untagged.
 */
export async function rebuildEvents(prisma: PrismaClient, deploymentId: string, gapSec = 60): Promise<RebuildResult> {
  return prisma.$transaction(async (tx) => {
    // An archived batch is locked: its events and their files are left exactly as they are.
    const frozen = await archivedBatchIds(tx, deploymentId);
    const open = frozen.length ? { OR: [{ batchId: null }, { batchId: { notIn: frozen } }] } : {};
    const all = await tx.media.findMany({
      where: { deploymentId, ...open },
      select: { id: true, takenAt: true, durationSec: true, eventId: true, deletedAt: true, batchId: true },
    });
    const live = all.filter((m) => m.deletedAt === null);
    const oldEvents = await tx.event.findMany({
      where: { deploymentId, ...open },
      select: { id: true, keepBackup: true, keepBackupAt: true, keepBackupById: true },
    });
    const oldIds = oldEvents.map((e) => e.id);
    const flagged = new Map(oldEvents.filter((e) => e.keepBackup).map((e) => [e.id, e]));

    // Events are grouped inside one batch only.
    const batched = groupEventsByBatch(live, gapSec);
    const groups = batched.map((b) => b.items);
    const spanOf = (g: typeof live) => ({
      startAt: g[0]!.takenAt,
      endAt: new Date(Math.max(...g.map((m) => m.takenAt.getTime() + (m.durationSec ?? 0) * 1000))),
    });

    // Biggest groups choose first, so a split leaves the tags with the larger half.
    const claimed = new Set<string>();
    const eventOfGroup = new Map<number, string>();
    const order = groups.map((g, i) => i).sort((a, b) => groups[b]!.length - groups[a]!.length);
    for (const gi of order) {
      const overlap = new Map<string, number>();
      for (const m of groups[gi]!) if (m.eventId) overlap.set(m.eventId, (overlap.get(m.eventId) ?? 0) + 1);
      const best = [...overlap.entries()].filter(([id]) => !claimed.has(id)).sort((a, b) => b[1] - a[1])[0];
      if (best) {
        claimed.add(best[0]);
        eventOfGroup.set(gi, best[0]);
        await tx.event.update({ where: { id: best[0] }, data: { ...spanOf(groups[gi]!), batchId: batched[gi]!.batchId } });
      } else {
        eventOfGroup.set(gi, (await tx.event.create({ data: { deploymentId, batchId: batched[gi]!.batchId, ...spanOf(groups[gi]!) } })).id);
      }
    }

    // The "keep a backup" flag only ever spreads: a group holding a clip from a flagged event is flagged too,
    // whether it is a merge result or the smaller half of a split. Losing the flag would silently drop a key video.
    for (const [gi, g] of groups.entries()) {
      const source = g.map((m) => (m.eventId ? flagged.get(m.eventId) : undefined)).find((f) => f !== undefined);
      const target = eventOfGroup.get(gi)!;
      if (source && !flagged.has(target)) {
        await tx.event.update({
          where: { id: target },
          data: { keepBackup: true, keepBackupAt: source.keepBackupAt, keepBackupById: source.keepBackupById },
        });
      }
    }

    // Where did each old media end up? (from the snapshot taken before any update)
    const newEventOfMedia = new Map<string, string>();
    groups.forEach((g, gi) => g.forEach((m) => newEventOfMedia.set(m.id, eventOfGroup.get(gi)!)));

    let observationsMoved = 0;
    for (const oldId of oldIds.filter((id) => !claimed.has(id))) {
      const landed = new Map<string, number>();
      for (const m of all) {
        const to = m.eventId === oldId ? newEventOfMedia.get(m.id) : undefined;
        if (to) landed.set(to, (landed.get(to) ?? 0) + 1);
      }
      const target = [...landed.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (target) {
        const r = await tx.observation.updateMany({ where: { eventId: oldId }, data: { eventId: target } });
        observationsMoved += r.count;
      }
    }

    await tx.media.updateMany({ where: { deploymentId, ...open }, data: { eventId: null } });
    for (const [gi, g] of groups.entries()) {
      await tx.media.updateMany({ where: { id: { in: g.map((m) => m.id) } }, data: { eventId: eventOfGroup.get(gi)! } });
    }
    const gone = oldIds.filter((id) => !claimed.has(id));
    if (gone.length) await tx.event.deleteMany({ where: { id: { in: gone } } }); // cascades leftover observations

    return { events: groups.length, observationsMoved };
  });
}
