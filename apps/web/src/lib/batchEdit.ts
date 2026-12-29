// Rename / change the days or the camera of a batch: decide what to send. Only fields that differ go out,
// and nothing goes out when nothing changed (cancel and "no change" never write).
import type { DateFieldState } from "./dates";

export interface BatchDraft {
  name: string;
  retrievedOn: string | null;
  /** What the day field currently holds (see DateField). */
  dayState: DateFieldState;
  startedOn?: string | null;
  startState?: DateFieldState;
  cameraId?: string;
}
export interface BatchOriginal {
  name: string | null;
  retrievedOn: string | null;
  startedOn?: string | null;
  cameraId?: string;
}
export type BatchEdit =
  | { kind: "none" }
  | { kind: "error"; field: "name" | "retrievedOn" | "startedOn"; message: string }
  | { kind: "save"; body: { name?: string; retrievedOn?: string; startedOn?: string; cameraId?: string } };

export function planBatchEdit(original: BatchOriginal, draft: BatchDraft): BatchEdit {
  const name = draft.name.trim();
  if (draft.dayState === "partial") return { kind: "error", field: "retrievedOn", message: "請填完回收日的年、月、日" };
  if (draft.dayState === "invalid") return { kind: "error", field: "retrievedOn", message: "回收日不是存在的日期" };
  // The day can be changed but not cleared again.
  if (draft.dayState === "empty" && original.retrievedOn) return { kind: "error", field: "retrievedOn", message: "回收日不能清空，請填寫日期或按取消" };
  if (!name && original.name) return { kind: "error", field: "name", message: "名稱不能空白" };
  if (draft.startState === "partial") return { kind: "error", field: "startedOn", message: "請填完開始日的年、月、日" };
  if (draft.startState === "invalid") return { kind: "error", field: "startedOn", message: "開始日不是存在的日期" };
  if (draft.startState === "empty" && original.startedOn) return { kind: "error", field: "startedOn", message: "開始日不能清空，請填寫日期或按取消" };
  if (draft.startedOn && draft.retrievedOn && draft.startedOn > draft.retrievedOn) return { kind: "error", field: "startedOn", message: "開始日不能晚於回收日" };
  const body: { name?: string; retrievedOn?: string; startedOn?: string; cameraId?: string } = {};
  if (draft.startedOn && draft.startedOn !== original.startedOn) body.startedOn = draft.startedOn;
  if (draft.cameraId && draft.cameraId !== original.cameraId) body.cameraId = draft.cameraId;
  if (name && name !== original.name) body.name = name;
  if (draft.retrievedOn && draft.retrievedOn !== original.retrievedOn) body.retrievedOn = draft.retrievedOn;
  return Object.keys(body).length ? { kind: "save", body } : { kind: "none" };
}
