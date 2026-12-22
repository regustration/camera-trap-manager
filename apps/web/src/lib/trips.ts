// The inspection form of one visit: the draft the screen edits, its checks, and what is sent to the server.
import { suggestNext } from "@ctm/core/schedule";
import type { DueKind, ScheduleStatus, TripVisit, VisitInput, VisitResult } from "@/api";

export const RESULT_OPTIONS: ReadonlyArray<{ value: VisitResult; label: string }> = [
  { value: "COLLECTED", label: "已回收" },
  { value: "NO_DATA", label: "無資料" },
  { value: "NOT_REACHED", label: "未到達" },
];
export const SCHEDULE_AFTER_OPTIONS: ReadonlyArray<{ value: ScheduleStatus; label: string }> = [
  { value: "ACTIVE", label: "持續監測" },
  { value: "PAUSED", label: "暫停調查" },
  { value: "ENDED", label: "結束佈設" },
];
export const ISSUE_OPTIONS = ["記憶卡已滿", "記憶卡損壞", "相機故障", "相機遺失", "相機移位"];
export const CYCLE_OPTIONS = [1, 2, 3].map((value) => ({ value, label: `${value} 個月` }));

export const DUE_LABEL: Record<DueKind, string> = {
  overdue: "已逾期",
  today: "今日到期",
  upcoming: "即將到期",
  later: "尚未到期",
  unscheduled: "未排程",
  stopped: "已暫停／結束",
};

export interface VisitDraft {
  version: number;
  /** null = empty or unfinished: the day cannot be saved (the date field says which). */
  actualOn: string | null;
  result: VisitResult;
  months: number | null;
  nextRetrievalOn: string | null;
  /** True once the user chose the next day by hand; the cycle no longer moves it. */
  nextByHand: boolean;
  scheduleAfter: ScheduleStatus;
  sdSwapped: boolean;
  batterySwapped: boolean;
  issues: string[];
  batteryPercent: number | null;
  clockOffsetSec: number | null;
  notes: string;
}

/** A fresh draft for a visit not yet recorded (day = the trip's planned day), or the saved values of a recorded one. */
export function draftFor(visit: TripVisit, plannedOn: string, months: number | null): VisitDraft {
  if (visit.status === "DONE") {
    return {
      version: visit.version,
      actualOn: visit.actualOn,
      result: visit.result ?? "COLLECTED",
      months,
      nextRetrievalOn: visit.nextRetrievalOn,
      nextByHand: true,
      scheduleAfter: visit.scheduleAfter ?? "ACTIVE",
      sdSwapped: visit.sdSwapped,
      batterySwapped: visit.batterySwapped,
      issues: [...visit.issues],
      batteryPercent: visit.batteryPercent,
      clockOffsetSec: visit.clockOffsetSec,
      notes: visit.notes ?? "",
    };
  }
  return {
    version: visit.version,
    actualOn: plannedOn,
    result: "COLLECTED",
    months,
    nextRetrievalOn: months ? suggestNext(plannedOn, months) : null,
    nextByHand: false,
    scheduleAfter: "ACTIVE",
    sdSwapped: true,
    batterySwapped: false,
    issues: [],
    batteryPercent: null,
    clockOffsetSec: null,
    notes: "",
  };
}

/** Does this visit decide a next collection day? A missed visit keeps the old one; a pause or end has none. */
export const needsNext = (d: Pick<VisitDraft, "result" | "scheduleAfter">) => d.result !== "NOT_REACHED" && d.scheduleAfter === "ACTIVE";

/** Re-derive the suggested next day after the visit day, the result or the cycle changed (unless set by hand). */
export function resuggest(d: VisitDraft): void {
  if (d.nextByHand || !needsNext(d)) {
    if (!needsNext(d)) d.nextRetrievalOn = null;
    return;
  }
  d.nextRetrievalOn = d.actualOn && d.months ? suggestNext(d.actualOn, d.months) : null;
}

/** The message for the first thing wrong, or "". `dayState` is what the date fields hold (see DateField). */
export function validateDraft(d: VisitDraft, state: { actual: string; next: string }): string {
  if (!d.actualOn || state.actual === "partial" || state.actual === "invalid") return "請填寫有效的出勤日期";
  if (needsNext(d)) {
    if (state.next === "partial" || state.next === "invalid") return "請填寫有效的下次回收日";
    if (!d.nextRetrievalOn) return "請填寫下次回收日（或選擇回收週期）";
    if (d.nextRetrievalOn <= d.actualOn) return "下次回收日必須晚於本次出勤日期";
  }
  if (d.batteryPercent !== null && (d.batteryPercent < 0 || d.batteryPercent > 100)) return "剩餘電量要在 0 到 100 之間";
  return "";
}

export function toInput(d: VisitDraft): VisitInput {
  return {
    version: d.version,
    actualOn: d.actualOn!,
    result: d.result,
    sdSwapped: d.sdSwapped,
    batterySwapped: d.batterySwapped,
    issues: d.issues,
    batteryPercent: d.batteryPercent,
    clockOffsetSec: d.clockOffsetSec,
    scheduleAfter: d.scheduleAfter,
    nextRetrievalOn: needsNext(d) ? d.nextRetrievalOn : null,
    retrievalMonths: d.months,
    notes: d.notes.trim() || null,
  };
}

/** "5/10" style short day for lists. */
export const shortDay = (day: string | null) => (day ? `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}` : "—");

// ---- P9: what happened to the card of a collected visit

export const IMPORT_LABEL: Record<"none" | "running" | "partial" | "failed" | "unverified" | "imported", string> = {
  none: "待匯入",
  running: "匯入中",
  partial: "缺件，待補齊",
  failed: "匯入失敗，需重試",
  unverified: "舊批次待核對",
  imported: "已匯入",
};
/** StatusDot tone of an import state. */
export const importTone = (s: keyof typeof IMPORT_LABEL): "pending" | "ok" | "muted" => (s === "imported" ? "ok" : s === "running" ? "muted" : "pending");

/** One line about the batch behind a visit ("批次 0501-0510 · 12 個檔案"). */
export function batchLine(b: { name: string | null; retrievedOn: string | null; mediaCount: number; fileCount: number; expected?: number | null; missing?: number; verifiable?: boolean } | null): string {
  if (!b) return "尚未連結批次";
  const name = b.name ?? (b.retrievedOn ? `回收日 ${b.retrievedOn}` : "未命名批次");
  const gap = b.missing ? ` · 還缺 ${b.missing} 個${b.expected ? `（預計 ${b.expected} 個）` : ""}` : "";
  const unverified = b.verifiable === false ? " · 無選取清單紀錄，無法確認是否完整" : "";
  return `${name} · ${b.mediaCount} 個檔案${gap}${unverified}`;
}

/** The visit of this deployment that still waits for its card, for the inbox / upload forms. Oldest first. */
export function waitingVisitFor<T extends { deploymentId: string; importState: string }>(items: readonly T[], deploymentId: string): T | null {
  return items.find((i) => i.deploymentId === deploymentId && (i.importState === "none" || i.importState === "failed" || i.importState === "partial")) ?? null;
}

export interface DayClash {
  visitDay: string;
  batchDay: string;
}
/** A date_mismatch answer of the server, or null for any other error. */
export function dayClashOf(body: unknown): DayClash | null {
  const b = body as { error?: string; visitDay?: string; batchDay?: string } | undefined;
  return b?.error === "date_mismatch" && b.visitDay && b.batchDay ? { visitDay: b.visitDay, batchDay: b.batchDay } : null;
}
