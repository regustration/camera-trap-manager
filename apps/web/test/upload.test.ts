import { describe, expect, it } from "vitest";
import { byShotOrder, formatEta, pickFiles } from "@/lib/upload/upload";

const file = (name: string, size = 10, lastModified = 1000, rel?: string) => {
  const f = new File([new Uint8Array(size)], name, { lastModified });
  if (rel) Object.defineProperty(f, "webkitRelativePath", { value: rel });
  return f;
};

describe("pickFiles", () => {
  it("keeps videos and photos, skips other files and empty ones", () => {
    const r = pickFiles([file("a.MP4"), file("b.mov"), file("c.JPG"), file("d.avi"), file("notes.txt"), file("e.mp4", 0), file("Thumbs.db")]);
    expect(r.accepted.map((p) => p.file.name)).toEqual(["a.MP4", "b.mov", "c.JPG", "d.avi"]);
    expect(r.skipped).toBe(3);
  });

  it("skips exact repeats within the pick and against files already listed", () => {
    const first = pickFiles([file("a.MP4", 10, 1), file("a.MP4", 10, 1)]);
    expect(first.accepted).toHaveLength(1);
    expect(first.skipped).toBe(1);
    const again = pickFiles([file("a.MP4", 10, 1), file("a.MP4", 10, 2), file("a.MP4", 11, 1)], first.accepted);
    // same name but a different modified time or size is a different file
    expect(again.accepted).toHaveLength(2);
    expect(again.skipped).toBe(1);
  });

  it("remembers the folder a file came from", () => {
    const r = pickFiles([file("x.MP4", 10, 1, "SD/DCIM/100BUSHNELL/x.MP4"), file("y.MP4")]);
    expect(r.accepted.map((p) => p.where)).toEqual(["SD/DCIM/100BUSHNELL", ""]);
  });
});

describe("byShotOrder", () => {
  it("orders by modified time, then name", () => {
    const picked = pickFiles([file("b.MP4", 10, 5), file("a.MP4", 10, 5), file("z.MP4", 10, 1)]).accepted;
    expect(picked.sort(byShotOrder).map((p) => p.file.name)).toEqual(["z.MP4", "a.MP4", "b.MP4"]);
  });
});

describe("formatEta", () => {
  it("formats minutes and hours", () => {
    expect(formatEta(65)).toBe("1:05");
    expect(formatEta(0)).toBe("0:00");
    expect(formatEta(3725)).toBe("1:02:05");
    expect(formatEta(Number.NaN)).toBe("—");
    expect(formatEta(-1)).toBe("—");
  });
});

import { uploadOutcome } from "@/lib/upload/upload";
describe("uploadOutcome separates what is already uploaded from what is missing", () => {
  it("counts imported and duplicate as stored, the rest as missing", () => {
    expect(uploadOutcome(["imported", "imported", "duplicate", "failed", "cancelled", "waiting"])).toEqual({ stored: 3, missing: 3, failed: 1, cancelled: 2 });
  });
  it("nothing missing when every file arrived", () => {
    expect(uploadOutcome(["imported", "duplicate"]).missing).toBe(0);
  });
});
