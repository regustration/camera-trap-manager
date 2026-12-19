<script setup lang="ts">
// A panel that opens from a button. On a wide screen it floats next to the button (Floating UI: flips to the side with
// more room, slides back into the window, is never taller than the room it has, follows the button while the page or a
// scroll box moves, and closes when the button scrolls out of sight). On a narrow screen it is a centred modal dialog
// instead: there is no room beside a button on a phone, and a dialog brings the focus trap, Esc and the locked page.
// The content goes in the slot; the panel closes itself on Esc and on a click outside, and tells the parent to.
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { floatNextTo } from "@/lib/floating";
import { lockPageScroll } from "@/lib/scroll-lock";

const props = withDefaults(
  defineProps<{
    /** The button that opened it: the panel is placed next to it, and the focus goes back to it. */
    anchorEl: HTMLElement | null;
    label: string;
    /** Widest the floating panel gets (it also shrinks to fit the window). */
    maxWidth?: number;
    /** At or below this window width the panel becomes a dialog. */
    breakpoint?: number;
  }>(),
  { maxWidth: 380, breakpoint: 1024 },
);
const emit = defineEmits<{ close: [] }>();

const MARGIN = 12;

// ---- wide window, or dialog
const query = window.matchMedia(`(max-width: ${props.breakpoint}px)`);
const asDialog = ref(query.matches);
const onQuery = (e: MediaQueryListEvent) => (asDialog.value = e.matches);

const panel = ref<HTMLElement | null>(null);
const dlg = ref<HTMLDialogElement | null>(null);

// ---- floating
let stopAuto: (() => void) | null = null;
function startFloating() {
  stopFloating();
  if (props.anchorEl && panel.value) stopAuto = floatNextTo(props.anchorEl, panel.value, { padding: MARGIN, onHidden: () => emit("close") });
}
function stopFloating() {
  stopAuto?.();
  stopAuto = null;
}

// ---- dialog
let release: (() => void) | null = null;
function openDialog(el: HTMLDialogElement) {
  if (!el.open) el.showModal();
  release ??= lockPageScroll();
}
/** A click outside the dialog's box (on the backdrop) closes it; one on its padding does not. */
function onBackdrop(e: MouseEvent) {
  const r = dlg.value?.getBoundingClientRect();
  if (e.target === dlg.value && r && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) emit("close");
}

// ---- dismissing a floating panel
function onPointerDown(e: PointerEvent) {
  if (asDialog.value) return;
  const t = e.target as Node;
  if (panel.value?.contains(t) || props.anchorEl?.contains(t)) return; // the button toggles it itself
  emit("close");
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && !asDialog.value) emit("close");
}

// The element appears (or is swapped, when the window crosses the breakpoint) after the state changes.
watch(
  [panel, dlg],
  ([p, d]) => {
    if (p) startFloating();
    else stopFloating();
    if (d) openDialog(d);
    else {
      release?.();
      release = null;
    }
  },
  { flush: "post" },
);

onMounted(() => {
  query.addEventListener("change", onQuery);
  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  query.removeEventListener("change", onQuery);
  document.removeEventListener("pointerdown", onPointerDown);
  document.removeEventListener("keydown", onKey);
  stopFloating();
  release?.();
  dlg.value?.close(); // a modal dialog makes the button behind it inert: it takes the focus only once the dialog is closed
  // back to the button, unless the focus already went somewhere else on purpose
  const a = document.activeElement;
  if (props.anchorEl?.isConnected && (!a || a === document.body || panel.value?.contains(a) || dlg.value?.contains(a))) props.anchorEl.focus({ preventScroll: true });
});
</script>

<template lang="pug">
  Teleport(to="body")
    //- utilities only: the panel has no styles of its own (the arbitrary values cannot go in pug's dot shorthand)
    dialog.m-auto.overflow-y-auto.overscroll-contain.rounded-lg.border.border-accent.bg-surface.px-5.py-4.text-fg(
      v-if="asDialog"
      ref="dlg"
      class="max-h-[88dvh] w-[min(640px,94vw)] max-w-none backdrop:bg-black/50"
      :aria-label="label"
      @cancel.prevent="emit('close')"
      @click="onBackdrop"
    )
      slot
    section.fixed.top-0.left-0.overflow-y-auto.overscroll-contain.rounded-lg.border.border-accent.bg-surface.px-5.py-4(
      v-else
      ref="panel"
      role="dialog"
      class="z-(--z-panel) max-h-(--float-max-h) shadow-[0_8px_28px_rgba(0,0,0,0.45)]"
      :aria-label="label"
      :style="{ width: `min(${maxWidth}px, calc(100vw - ${2 * MARGIN}px))` }"
    )
      slot
</template>
