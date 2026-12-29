// The list "開始標記" opens first: which batches a person can pick to tag, grouped by deployment, in the order the
// work usually goes (oldest card first). Pure, so every state of the picker is testable without a browser.
import { siteName } from "@ctm/core/site";
import type { ProjectBatch } from "@/api";
import { batchTitle } from "@/lib/batches";

export interface PickerGroup {
  deploymentId: string;
  cameraName: string;
  locationName: string | null;
  batches: ProjectBatch[];
}

export type PickerEmpty = "no-batches" | "nothing-pending" | "no-match" | null;

/** Batches with something left to tag. Archived ones count too: they are locked but still show their pending events. */
export const isPending = (b: ProjectBatch) => b.untaggedEventCount > 0;

/**
 * The day the camera was set out. Older batches have none recorded: their generated name ("YYYYMMDD-MMDD") starts with
 * the day that was worked out for them.
 */
export const startDay = (b: Pick<ProjectBatch, "name" | "startedOn">) =>
  b.startedOn ?? b.name?.match(/^(\d{4})(\d{2})(\d{2})-\d{4}/)?.slice(1).join("-") ?? null;

const text = (b: ProjectBatch) => `${b.cameraName} ${b.locationName ?? ""} ${batchTitle(b)} ${b.retrievedOn ?? ""}`.toLowerCase();

/** Search over camera, place, batch name and collection day; "隱藏已完成" keeps the batches with events still to tag. */
export function filterPickerBatches(all: readonly ProjectBatch[], query: string, pendingOnly: boolean): ProjectBatch[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((b) => (!pendingOnly || isPending(b)) && words.every((w) => text(b).includes(w)));
}

export function groupPickerBatches(rows: readonly ProjectBatch[]): PickerGroup[] {
  const groups = new Map<string, PickerGroup>();
  for (const b of rows) {
    const g = groups.get(b.deploymentId) ?? { deploymentId: b.deploymentId, cameraName: b.cameraName, locationName: b.locationName, batches: [] };
    g.batches.push(b);
    // the camera may have been swapped between cards: the heading names each one
    if (!g.cameraName.split("、").includes(b.cameraName)) g.cameraName += `、${b.cameraName}`;
    groups.set(b.deploymentId, g);
  }
  const byDay = (a: ProjectBatch, b: ProjectBatch) => (a.retrievedOn ?? "").localeCompare(b.retrievedOn ?? "") || (a.name ?? "").localeCompare(b.name ?? "");
  return [...groups.values()]
    .map((g) => ({ ...g, batches: g.batches.sort(byDay) }))
    .sort((a, b) => siteName(a).localeCompare(siteName(b)) || a.cameraName.localeCompare(b.cameraName));
}

/** Why the list is empty, so the picker can say what to do next instead of showing a blank box. */
export function pickerEmpty(all: readonly ProjectBatch[], rows: readonly ProjectBatch[], query: string): PickerEmpty {
  if (rows.length) return null;
  if (!all.length) return "no-batches";
  if (query.trim()) return "no-match";
  return all.some(isPending) ? null : "nothing-pending";
}

/** How far events are tagged, worded as the tagging bar does: "已標 9 / 12". */
export const taggedLine = (b: Pick<ProjectBatch, "untaggedEventCount" | "eventCount">) => `已標 ${b.eventCount - b.untaggedEventCount} / ${b.eventCount}`;

/** Flat order of the rows as drawn (groups in order), for the arrow keys. */
export const flatRows = (groups: readonly PickerGroup[]) => groups.flatMap((g) => g.batches);

/** Next index with wrap-around; -1 steps back. An empty list stays at 0. */
export const stepIndex = (index: number, step: 1 | -1, length: number) => (length ? (index + step + length) % length : 0);
