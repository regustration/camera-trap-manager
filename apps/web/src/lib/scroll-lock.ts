// Stops the page behind a modal from scrolling. The scrollbar's space stays reserved so nothing shifts.
// Counted, so a dialog opened over another one (a video over the add-image dialog) does not unlock the page early.
let depth = 0;
let saved: { overflow: string; gutter: string } | null = null;

/** Locks the page's scroll; call the returned function to release this lock (it is safe to call it twice). */
export function lockPageScroll(): () => void {
  const root = document.documentElement;
  if (depth++ === 0) {
    saved = { overflow: root.style.overflow, gutter: root.style.scrollbarGutter };
    root.style.scrollbarGutter = "stable";
    root.style.overflow = "hidden";
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--depth === 0 && saved) {
      root.style.overflow = saved.overflow;
      root.style.scrollbarGutter = saved.gutter;
      saved = null;
    }
  };
}
