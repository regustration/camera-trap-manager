import { describe, expect, it } from "vitest";
import { syncNote } from "@/lib/upload/inbox";

describe("syncNote", () => {
  const now = Date.parse("2026-11-30T10:00:00Z");
  const GB = 1024 ** 3;
  const sync = (pendingGb: number, paused = false, at = "2026-11-30T09:59:30Z") => ({
    measuredAt: at,
    pendingBytes: pendingGb * GB,
    thresholdBytes: 64 * GB,
    paused,
  });

  it("says nothing when little is waiting, nothing is known, or the number is old", () => {
    expect(syncNote(null, now)).toBeNull();
    expect(syncNote(sync(0.4), now)).toBeNull();
    expect(syncNote(sync(30, false, "2026-11-30T09:50:00Z"), now)).toBeNull();
  });

  it("reports progress without alarm while uploading", () => {
    expect(syncNote(sync(12.5), now)).toMatchObject({ warn: false, text: expect.stringContaining("12.5 GB") });
  });

  it("warns when new files are on hold", () => {
    const n = syncNote(sync(70, true), now)!;
    expect(n.warn).toBe(true);
    expect(n.text).toContain("暫停匯入新檔案");
    expect(n.text).toContain("64.0 GB");
  });
});
