import { describe, expect, it } from "vitest";
import { RATES, chooseSource, clipLabel, formatClock, frameSeconds, nextClip, snapshotName, stepRate } from "../src/player";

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

describe("formatClock", () => {
  it("shows m:ss, and h:mm:ss past an hour", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(7.9)).toBe("0:07");
    expect(formatClock(65)).toBe("1:05");
    expect(formatClock(3723)).toBe("1:02:03");
  });
  it("treats bad input as zero", () => {
    expect(formatClock(NaN)).toBe("0:00");
    expect(formatClock(-3)).toBe("0:00");
    expect(formatClock(Infinity)).toBe("0:00");
  });
});

describe("snapshotName", () => {
  it("adds the moment to the clip name", () => {
    expect(snapshotName("IMG_0001.MP4", 12.34)).toBe("IMG_0001_00m12s340.png");
    expect(snapshotName("a.b.mp4", 75.5)).toBe("a.b_01m15s500.png");
  });
  it("cleans characters a file name cannot hold", () => {
    expect(snapshotName("a:b?.mp4", 0)).toBe("a_b__00m00s000.png");
    expect(snapshotName("", 1)).toBe("snapshot_00m01s000.png");
  });
});
