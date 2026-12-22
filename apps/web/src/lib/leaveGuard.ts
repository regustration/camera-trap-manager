// One decision for every way of leaving unsaved work: changing the event, the batch, the page, the project, the browser's
// back button, logging out. Each screen with something to lose registers a check; the person is asked once, and
// only when something would really be thrown away. Closing the tab or reloading uses the browser's own warning.
import { onBeforeUnmount, onMounted } from "vue";
import { askConfirm } from "./confirm";

export interface DraftState {
  /** True when something typed would be lost. */
  dirty: boolean;
  /** What would be lost, in a few words ("標記表單", "報告文字"). */
  what: string;
}
type Check = () => DraftState;

const checks = new Set<Check>();
let beforeUnloadBound = false;

function warnUnload(e: BeforeUnloadEvent) {
  if (dirtyDrafts().length) {
    e.preventDefault();
    e.returnValue = true;
  }
}

export function registerLeaveCheck(check: Check): () => void {
  checks.add(check);
  if (!beforeUnloadBound && typeof window !== "undefined") {
    window.addEventListener("beforeunload", warnUnload);
    beforeUnloadBound = true;
  }
  return () => {
    checks.delete(check);
    if (!checks.size && beforeUnloadBound && typeof window !== "undefined") {
      window.removeEventListener("beforeunload", warnUnload);
      beforeUnloadBound = false;
    }
  };
}

/** Component helper: register while mounted. */
export function useLeaveCheck(check: Check) {
  let off: (() => void) | null = null;
  onMounted(() => (off = registerLeaveCheck(check)));
  onBeforeUnmount(() => off?.());
}

export const dirtyDrafts = (): DraftState[] => [...checks].map((c) => c()).filter((d) => d.dirty);

/** Ask once when anything would be lost. true = go ahead (nothing to lose, or the person gave it up). */
export async function confirmLeave(): Promise<boolean> {
  const dirty = dirtyDrafts();
  if (!dirty.length) return true;
  const what = [...new Set(dirty.map((d) => d.what))].join("、");
  return askConfirm({
    title: "還有沒儲存的內容",
    message: [`${what}還沒儲存，離開後會消失。`],
    confirmLabel: "放棄並離開",
    cancelLabel: "繼續編輯",
    danger: true,
  });
}

/** Test hook: forget every registered check. */
export const resetLeaveChecks = () => {
  checks.clear();
  if (beforeUnloadBound && typeof window !== "undefined") window.removeEventListener("beforeunload", warnUnload);
  beforeUnloadBound = false;
};
