// Places a position:fixed element next to its button with Floating UI, for the panels and menus that open from one.
// It flips to the side with more room, slides back into the window, is never taller than the room it has (the element
// reads that as var(--float-max-h) in its own max-height), follows the button while the page or any scroll box moves
// or the element itself resizes, and reports when the button is no longer in view (scrolled out, clipped, or removed).
import { autoUpdate, computePosition, flip, hide, offset, shift, size, type Placement } from "@floating-ui/dom";

export interface FloatOptions {
  placement?: Placement;
  /** Gap kept to the window edges, px. */
  padding?: number;
  /** The element is as wide as the button (a list under its field). */
  sameWidth?: boolean;
  /** The button is out of sight or gone: the caller closes the element. */
  onHidden?: () => void;
}

/** Starts placing `el` next to `anchor`; call the returned function to stop. `el` must be position: fixed. */
export function floatNextTo(anchor: HTMLElement, el: HTMLElement, o: FloatOptions = {}): () => void {
  const padding = o.padding ?? 12;
  el.style.visibility = "hidden"; // until the first position is known, so it does not flash at the corner
  const update = () => {
    if (!anchor.isConnected) {
      o.onHidden?.();
      return;
    }
    computePosition(anchor, el, {
      strategy: "fixed",
      placement: o.placement ?? "bottom-end",
      middleware: [
        offset(6),
        flip({ padding, fallbackStrategy: "bestFit" }),
        shift({ padding, crossAxis: true }),
        size({
          padding,
          apply({ availableHeight, rects, elements }) {
            const room = Math.max(Math.min(availableHeight, window.innerHeight - 2 * padding), 120);
            elements.floating.style.setProperty("--float-max-h", `${room}px`);
            if (o.sameWidth) elements.floating.style.width = `${rects.reference.width}px`;
          },
        }),
        hide(),
      ],
    }).then(({ x, y, middlewareData }) => {
      if (!el.isConnected) return;
      if (middlewareData.hide?.referenceHidden) {
        o.onHidden?.();
        return;
      }
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.visibility = "";
    });
  };
  const stop = autoUpdate(anchor, el, update);
  return () => {
    stop();
    for (const p of ["left", "top", "width", "visibility"]) el.style.removeProperty(p);
    el.style.removeProperty("--float-max-h");
  };
}
