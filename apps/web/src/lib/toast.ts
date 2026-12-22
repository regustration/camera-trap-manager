// Short status messages that disappear on their own. `toast("已儲存")` from anywhere; ToastHost.vue (mounted once in
// App.vue) shows them.
import { reactive } from "vue";

export interface Toast {
  id: number;
  text: string;
  kind: "ok" | "error";
}

export const toasts = reactive<Toast[]>([]);
let seq = 0;

/** Long messages stay a little longer so they can be read. */
export const toastLifetime = (text: string) => Math.min(9000, 3500 + text.length * 60);

export function dismissToast(id: number) {
  const at = toasts.findIndex((t) => t.id === id);
  if (at >= 0) toasts.splice(at, 1);
}

export function toast(text: string, kind: Toast["kind"] = "ok") {
  const id = ++seq;
  toasts.push({ id, text, kind });
  setTimeout(() => dismissToast(id), toastLifetime(text) + 1000); // the message layer removes it first; this is the backstop
}
