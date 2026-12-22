// Rename / change the collection day of a batch: decide what to send. Only fields that differ go out,
// and nothing goes out when nothing changed (cancel and "no change" never write).
import type { DateFieldState } from "./dates";

export interface BatchDraft {
  name: string;
  retrievedOn: string | null;
  /** What the day field currently holds (see DateField). */
  dayState: DateFieldState;
}
export interface BatchOriginal {
  name: string | null;
  retrievedOn: string | null;
}
export type BatchEdit =
  | { kind: "none" }
  | { kind: "error"; field: "name" | "retrievedOn"; message: string }
  | { kind: "save"; body: { name?: string; retrievedOn?: string } };

export function planBatchEdit(original: BatchOriginal, draft: BatchDraft): BatchEdit {
  const name = draft.name.trim();
  if (draft.dayState === "partial") return { kind: "error", field: "retrievedOn", message: "請填完回收日的年、月、日" };
  if (draft.dayState === "invalid") return { kind: "error", field: "retrievedOn", message: "回收日不是存在的日期" };
  // The day can be changed but not cleared again.
  if (draft.dayState === "empty" && original.retrievedOn) return { kind: "error", field: "retrievedOn", message: "回收日不能清空，請填寫日期或按取消" };
  if (!name && original.name) return { kind: "error", field: "name", message: "名稱不能空白" };
  const body: { name?: string; retrievedOn?: string } = {};
  if (name && name !== original.name) body.name = name;
  if (draft.retrievedOn && draft.retrievedOn !== original.retrievedOn) body.retrievedOn = draft.retrievedOn;
  return Object.keys(body).length ? { kind: "save", body } : { kind: "none" };
}
