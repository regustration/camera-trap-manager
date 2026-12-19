// Geometry and gesture rules of a bottom sheet (the species picker on a narrow screen).
// The sheet sits on the *visible* part of the screen: on a phone the on-screen keyboard shrinks the visual viewport,
// and the sheet has to stay above it. These are plain functions so they can be tested without a browser.

/** The part of the window that is visible: window.visualViewport, or the window itself when there is none. */
export interface VisibleArea {
  offsetTop: number;
  height: number;
}

/** Room kept above the sheet, px: the page behind stays visible, and the sheet never touches the top edge. */
export const SHEET_TOP_GAP = 16;
const MIN_HEIGHT = 160;
/** With the keyboard up there is little room left, so the sheet is allowed to take it all (minus the gap). */
const COMFORTABLE_HEIGHT = 360;
const SHARE = 0.65; // the most of the visible height the sheet takes when there is room: it does not reach up the whole screen

/** Where the sheet goes: its bottom edge on the bottom of the visible area, as tall as is comfortable. */
export function sheetBox(area: VisibleArea): { top: number; height: number } {
  const room = area.height - SHEET_TOP_GAP;
  const height = Math.max(Math.min(room, Math.max(area.height * SHARE, COMFORTABLE_HEIGHT)), MIN_HEIGHT);
  return { top: area.offsetTop + area.height - height, height };
}

/** How far the sheet follows the finger while it is dragged: only downwards. */
export const dragOffset = (dy: number): number => Math.max(0, dy);

const FAR_PX = 90;
const FLICK_PX = 30;
const FLICK_SPEED = 0.5; // px per ms

/** Whether a downward drag of `dy` px that took `ms` ms dismisses the sheet: far enough, or a quick flick. */
export function shouldDismiss(dy: number, ms: number): boolean {
  if (dy >= FAR_PX) return true;
  return dy >= FLICK_PX && ms > 0 && dy / ms >= FLICK_SPEED;
}
