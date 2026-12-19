import { describe, expect, it } from "vitest";
import { dragOffset, shouldDismiss, sheetBox } from "@/lib/sheet";

describe("sheetBox", () => {
  it("takes most of a tall screen and sits on its bottom edge", () => {
    const b = sheetBox({ offsetTop: 0, height: 800 });
    expect(b.height).toBe(680); // 85%
    expect(b.top + b.height).toBe(800);
  });
  it("takes all the room above the keyboard when little is left", () => {
    const b = sheetBox({ offsetTop: 0, height: 300 }); // the keyboard has shrunk the visible area
    expect(b.height).toBe(284); // all of it, minus the 16px gap
    expect(b.top).toBe(16);
  });
  it("follows the visible area when the page is scrolled inside the layout viewport", () => {
    const b = sheetBox({ offsetTop: 120, height: 500 });
    expect(b.top + b.height).toBe(620); // the bottom of the visible area
  });
  it("never gets smaller than a usable list", () => {
    expect(sheetBox({ offsetTop: 0, height: 120 }).height).toBe(160);
  });
  it("is comfortable (not 85%) when 85% would be small", () => {
    expect(sheetBox({ offsetTop: 0, height: 400 }).height).toBe(360);
  });
});

describe("sheet drag", () => {
  it("only follows the finger downwards", () => {
    expect(dragOffset(-20)).toBe(0);
    expect(dragOffset(35)).toBe(35);
  });
  it("dismisses on a long drag, or a short quick flick, not a short slow one", () => {
    expect(shouldDismiss(100, 900)).toBe(true);
    expect(shouldDismiss(40, 40)).toBe(true); // 1 px/ms
    expect(shouldDismiss(40, 400)).toBe(false);
    expect(shouldDismiss(20, 5)).toBe(false); // too short to count as a flick
    expect(shouldDismiss(-50, 50)).toBe(false);
  });
});
