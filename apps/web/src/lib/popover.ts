// Placement and dismissal shared by the popovers that open next to a button (校正時間, 修正溫度與氣壓).
// The panel is position:fixed next to the button, flipped above it when there is more room there; Esc, a click
// outside it (and outside the button, which toggles it) or the button leaving the page closes it.
import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";

export interface PopoverOptions {
  /** The button that opened it. */
  anchorEl: () => HTMLElement | null;
  /** Widest the panel gets (it also shrinks to fit a narrow window). */
  maxWidth: number;
  /** Room below the button under which the panel opens above it instead, when there is more room there. */
  roomBelow: number;
  close: () => void;
}

export function usePopover(opts: PopoverOptions): { panelEl: Ref<HTMLElement | null>; pos: Ref<Record<string, string>> } {
  const panelEl = ref<HTMLElement | null>(null);
  const pos = ref<Record<string, string>>({});
  function place() {
    const a = opts.anchorEl();
    if (!a) return;
    if (!a.isConnected) {
      opts.close(); // the row the button was in is gone (filtered out, reloaded, page changed)
      return;
    }
    const r = a.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 6;
    const margin = 12;
    const width = Math.min(opts.maxWidth, vw - 2 * margin);
    const below = vh - r.bottom - gap - margin;
    const above = r.top - gap - margin;
    const s: Record<string, string> = {
      width: `${width}px`,
      left: `${Math.min(Math.max(r.right - width, margin), vw - width - margin)}px`,
    };
    if (below >= opts.roomBelow || below >= above) {
      s.top = `${r.bottom + gap}px`;
      s.maxHeight = `${Math.max(below, 160)}px`;
    } else {
      s.bottom = `${vh - r.top + gap}px`;
      s.maxHeight = `${Math.max(above, 160)}px`;
    }
    pos.value = s;
  }
  function onPointerDown(e: PointerEvent) {
    const t = e.target as Node;
    if (panelEl.value?.contains(t) || opts.anchorEl()?.contains(t)) return;
    opts.close();
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") opts.close();
  }
  onMounted(() => {
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true); // capture: the table scrolls inside its own box
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("resize", place);
    window.removeEventListener("scroll", place, true);
    document.removeEventListener("pointerdown", onPointerDown);
    document.removeEventListener("keydown", onKey);
  });
  return { panelEl, pos };
}
