// A confirm() that looks like the rest of the app: `await askConfirm({...})` resolves true / false.
// ConfirmDialog.vue (mounted once in App.vue) renders whatever is pending here.
import { reactive } from "vue";

export interface ConfirmOptions {
  title: string;
  /** Lines of explanation; each string is one paragraph. */
  message?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  /** Style the confirm button as destructive. */
  danger?: boolean;
}

export const confirmState = reactive<{ open: boolean; options: ConfirmOptions | null; resolve: ((ok: boolean) => void) | null }>({
  open: false,
  options: null,
  resolve: null,
});

export function askConfirm(options: ConfirmOptions): Promise<boolean> {
  confirmState.resolve?.(false); // a newer question replaces an unanswered one
  return new Promise((resolve) => {
    confirmState.options = options;
    confirmState.resolve = resolve;
    confirmState.open = true;
  });
}

export function answerConfirm(ok: boolean) {
  const resolve = confirmState.resolve;
  confirmState.open = false;
  confirmState.resolve = null;
  resolve?.(ok);
}
