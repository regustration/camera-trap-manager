// Pure helpers for the batch picker: which batches a deployment offers, which one opens by default, how far along it is.
import type { Curation, EventRow, ProjectBatch } from "@/api";
import { isTagged } from "@/lib/tagging/tagging";

export const CURATION_LABEL: Record<Curation, string> = {
  IN_PROGRESS: "整理中",
  COMPLETED: "已完成",
  ARCHIVED: "已歸檔",
};

/** "" stands for "all batches of the deployment". */
export const ALL_BATCHES = "";

/** The batches of one deployment, oldest first (the order the cards were collected in). */
export function batchesOf(batches: readonly ProjectBatch[], deploymentId: string): ProjectBatch[] {
  return batches
    .filter((b) => b.deploymentId === deploymentId)
    .sort((a, b) => (a.retrievedOn ?? "").localeCompare(b.retrievedOn ?? "") || (a.name ?? "").localeCompare(b.name ?? ""));
}

/** What opens when a deployment is chosen: its oldest batch still being worked on; all batches when none is. */
export function defaultBatchId(batches: readonly ProjectBatch[], deploymentId: string): string {
  return batchesOf(batches, deploymentId).find((b) => b.curation === "IN_PROGRESS")?.id ?? ALL_BATCHES;
}

/** Keep the chosen batch while it still exists in this deployment; otherwise fall back to the default. */
export function validBatchId(batches: readonly ProjectBatch[], deploymentId: string, chosen: string): string {
  if (chosen === ALL_BATCHES) return ALL_BATCHES;
  return batchesOf(batches, deploymentId).some((b) => b.id === chosen) ? chosen : defaultBatchId(batches, deploymentId);
}

/** Ids of the batches whose tagging and corrections are locked. */
export const lockedBatchIds = (batches: readonly ProjectBatch[]): Set<string> =>
  new Set(batches.filter((b) => b.curation === "ARCHIVED").map((b) => b.id));

export interface RetrievalGroup {
  /** The collection day (YYYY-MM-DD); null for batches that have none yet. */
  retrievedOn: string | null;
  /** Cards collected that day, by camera. */
  batches: ProjectBatch[];
  /** Cameras the trip covered. */
  cameras: number;
  /** Cards finished (completed or archived). */
  done: number;
}

/**
 * The batches of a project grouped by the day they were collected ("回收"): one trip yields one card per camera.
 * Newest trip first; cards that have no day yet come last. A grouping for display only, there is no such table.
 */
export function retrievalGroups(batches: readonly ProjectBatch[]): RetrievalGroup[] {
  const byDay = new Map<string | null, ProjectBatch[]>();
  for (const b of batches) byDay.set(b.retrievedOn, [...(byDay.get(b.retrievedOn) ?? []), b]);
  return [...byDay.entries()]
    .sort(([a], [z]) => (a === null ? 1 : z === null ? -1 : z.localeCompare(a)))
    .map(([retrievedOn, list]) => {
      const sorted = [...list].sort((a, z) => a.cameraName.localeCompare(z.cameraName) || (a.name ?? "").localeCompare(z.name ?? ""));
      return {
        retrievedOn,
        batches: sorted,
        cameras: new Set(sorted.map((b) => b.cameraId)).size,
        done: sorted.filter((b) => b.curation !== "IN_PROGRESS").length,
      };
    });
}

/** Name shown for a batch; one without a name (an inbox batch not finished yet) still needs something to read. */
export const batchTitle = (b: Pick<ProjectBatch, "name">) => b.name ?? "（未命名）";

/** How many of the listed events are tagged. */
export function progressOf(events: readonly Pick<EventRow, "observations">[]) {
  const tagged = events.filter(isTagged).length;
  return { tagged, total: events.length, untagged: events.length - tagged };
}

/** "5/1–6/30" style range of a batch, in the deployment's own timezone. */
export function rangeLabel(b: Pick<ProjectBatch, "firstAt" | "lastAt" | "timezone">): string {
  if (!b.firstAt || !b.lastAt) return "";
  const day = (iso: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: b.timezone, month: "numeric", day: "numeric" }).formatToParts(new Date(iso));
    return `${Number(parts.find((p) => p.type === "month")?.value)}/${Number(parts.find((p) => p.type === "day")?.value)}`;
  };
  const a = day(b.firstAt);
  const z = day(b.lastAt);
  return a === z ? a : `${a}–${z}`;
}

export type ReviewTarget = { ok: true; deploymentId: string; batchId: string } | { ok: false; reason: string };

/**
 * Where the inbox's "check the suspect files" link goes. The batch must exist in the project's fresh batch list and
 * belong to the deployment the link names, and that deployment must belong to the active project. Anything else is
 * refused with a reason: the files page must never quietly show some other batch instead (ids, not names, are compared).
 */
export function resolveReviewTarget(
  batches: readonly Pick<ProjectBatch, "id" | "deploymentId">[],
  projectDeploymentIds: readonly string[],
  deploymentId: string,
  batchId: string,
): ReviewTarget {
  if (!projectDeploymentIds.includes(deploymentId)) {
    return { ok: false, reason: "找不到這個批次所屬的布設，它可能已被刪除，或不在目前專案裡。" };
  }
  const batch = batches.find((b) => b.id === batchId);
  if (!batch) return { ok: false, reason: "找不到這個批次，它可能已被刪除。沒有切換到其他批次。" };
  if (batch.deploymentId !== deploymentId) return { ok: false, reason: "這個批次已不屬於原來的布設，沒有切換到其他批次。" };
  return { ok: true, deploymentId, batchId };
}
