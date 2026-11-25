import { describe, expect, it } from "vitest";
import { RATES, chooseSource, clipLabel, frameSeconds, nextClip, stepRate } from "../src/player";

describe("stepRate", () => {
  it("moves through the presets and stops at the ends", () => {
    expect(stepRate(1, 1)).toBe(1.5);
    expect(stepRate(1, -1)).toBe(0.5);
    expect(stepRate(RATES.at(-1)!, 1)).toBe(RATES.at(-1));
    expect(stepRate(RATES[0], -1)).toBe(RATES[0]);
  });
  it("snaps an unknown rate to the nearest preset before stepping", () => {
    expect(stepRate(1.2, 1)).toBe(1.5); // nearest is 1 -> next is 1.5
    expect(stepRate(1.9, -1)).toBe(1.5); // nearest is 2 -> previous is 1.5
  });
});

describe("chooseSource", () => {
  it("photos are images, videos prefer the 720p copy", () => {
    expect(chooseSource({ type: "PHOTO", hasProxy: false }, false)).toBe("image");
    expect(chooseSource({ type: "PHOTO", hasProxy: true }, true)).toBe("image");
    expect(chooseSource({ type: "VIDEO", hasProxy: true }, false)).toBe("proxy");
    expect(chooseSource({ type: "VIDEO", hasProxy: true }, true)).toBe("original");
    expect(chooseSource({ type: "VIDEO", hasProxy: false }, false)).toBe("original"); // not made yet
  });
});

describe("nextClip, frameSeconds, clipLabel", () => {
  it("cycles through the clips of an event", () => {
    expect(nextClip(0, 3)).toBe(1);
    expect(nextClip(2, 3)).toBe(0);
    expect(nextClip(0, 1)).toBe(0);
    expect(nextClip(0, 0)).toBe(0);
  });
  it("a frame is 1/fps, 25 fps when unknown", () => {
    expect(frameSeconds(30)).toBeCloseTo(1 / 30);
    expect(frameSeconds(null)).toBe(0.04);
    expect(frameSeconds(0)).toBe(0.04);
  });
  it("labels the clip", () => {
    expect(clipLabel(1, 3)).toBe("第 2 / 3 支");
  });
});
