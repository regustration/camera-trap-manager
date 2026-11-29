import { describe, expect, it } from "vitest";
import { classifyEntry, ignoreReason, matchProject, normalizeName, parseInboxPath, safeName } from "../src/inbox.ts";

describe("parseInboxPath", () => {
  it("takes project from level 1 and batch from level 2, however deep the file is", () => {
    expect(parseInboxPath("Wildlife/SD-01/DCIM/100BUSHNELL/a.MP4")).toEqual({ projectKey: "Wildlife", folder: "SD-01" });
    expect(parseInboxPath("Wildlife/SD-01/a.mp4")).toEqual({ projectKey: "Wildlife", folder: "SD-01" });
  });
  it("files directly in the project folder have no batch folder", () => {
    expect(parseInboxPath("Wildlife/a.mp4")).toEqual({ projectKey: "Wildlife", folder: null });
  });
  it("a file in the root has no project", () => {
    expect(parseInboxPath("a.mp4")).toBeNull();
  });
  it("never looks inside _quarantine, and skips hidden folders anywhere", () => {
    expect(parseInboxPath("_quarantine/duplicate/b1/Wildlife/a.mp4")).toBeNull();
    expect(parseInboxPath("Wildlife/.Trashes/a.mp4")).toBeNull();
    expect(parseInboxPath("Wildlife/SD/.thumbnails/a.jpg")).toBeNull();
    expect(parseInboxPath(".hidden/SD/a.mp4")).toBeNull();
  });
  it("a folder that only starts with _quarantine text is a normal project", () => {
    expect(parseInboxPath("_quarantine2/SD/a.mp4")).toEqual({ projectKey: "_quarantine2", folder: "SD" });
  });
  it("normalizes unicode and surrounding spaces", () => {
    const decomposed = "e\u0301cole"; // e + combining acute
    expect(parseInboxPath(` ${decomposed} /SD/a.mp4`)?.projectKey).toBe("\u00e9cole");
    expect(normalizeName("  台灣 ")).toBe("台灣");
  });
});

describe("ignoreReason", () => {
  it("accepts supported types, case-insensitively", () => {
    for (const n of ["a.mp4", "A.MOV", "x.avi", "p.jpg", "p.JPEG"]) expect(ignoreReason(n, 10)).toBeNull();
  });
  it("skips hidden, temporary, junk, unsupported and empty files", () => {
    expect(ignoreReason(".DS_Store", 10)).toBe("hidden");
    expect(ignoreReason("._a.mp4", 10)).toBe("hidden");
    expect(ignoreReason("a.mp4.part", 10)).toBe("temporary");
    expect(ignoreReason("a.mp4.crdownload", 10)).toBe("temporary");
    expect(ignoreReason("b.tmp", 10)).toBe("temporary");
    expect(ignoreReason("Thumbs.db", 10)).toBe("junk");
    expect(ignoreReason("desktop.ini", 10)).toBe("junk");
    expect(ignoreReason("notes.txt", 10)).toBe("unsupported");
    expect(ignoreReason("a.mp4", 0)).toBe("empty");
  });
});

describe("matchProject", () => {
  const projects = [
    { id: "11111111-1111-4111-8111-111111111111", name: "Wildlife" },
    { id: "22222222-2222-4222-8222-222222222222", name: "Forest" },
    { id: "33333333-3333-4333-8333-333333333333", name: "Forest" },
  ];
  it("matches by exact name or by project id", () => {
    expect(matchProject("Wildlife", projects)).toEqual({ kind: "ok", projectId: projects[0]!.id });
    expect(matchProject(projects[1]!.id.toUpperCase(), projects)).toEqual({ kind: "ok", projectId: projects[1]!.id });
  });
  it("does not guess: near names do not match", () => {
    expect(matchProject("wildlife", projects)).toEqual({ kind: "none" });
    expect(matchProject("Wild", projects)).toEqual({ kind: "none" });
  });
  it("refuses a name shared by several projects", () => {
    expect(matchProject("Forest", projects)).toEqual({ kind: "ambiguous", count: 2 });
  });
});

describe("classifyEntry", () => {
  const t0 = new Date("2026-11-29T10:00:00Z");
  const at = (sec: number) => new Date(t0.getTime() + sec * 1000);
  const known = (over: Partial<{ state: "SEEN" | "READY" | "RUNNING"; sizeBytes: number; mtimeMs: number }> = {}) => ({
    state: "SEEN" as const,
    sizeBytes: 100,
    mtimeMs: 5,
    lastChangedAt: t0,
    ...over,
  });
  const seen = { sizeBytes: 100, mtimeMs: 5 };

  it("a file with no row is new", () => {
    expect(classifyEntry(seen, null, t0, 30)).toEqual({ action: "new" });
  });
  it("a changed size or mtime means it is still being copied", () => {
    expect(classifyEntry({ sizeBytes: 101, mtimeMs: 5 }, known(), at(100), 30)).toEqual({ action: "changed" });
    expect(classifyEntry({ sizeBytes: 100, mtimeMs: 6 }, known(), at(100), 30)).toEqual({ action: "changed" });
  });
  it("stays SEEN until unchanged for the settle time, inclusive", () => {
    expect(classifyEntry(seen, known(), at(29), 30)).toEqual({ action: "keep" });
    expect(classifyEntry(seen, known(), at(30), 30)).toEqual({ action: "ready" });
    expect(classifyEntry(seen, known(), at(31), 30)).toEqual({ action: "ready" });
  });
  it("a READY file that is unchanged is left alone; if it changed it goes back to SEEN", () => {
    expect(classifyEntry(seen, known({ state: "READY" }), at(500), 30)).toEqual({ action: "keep" });
    expect(classifyEntry({ sizeBytes: 5, mtimeMs: 5 }, known({ state: "READY" }), at(500), 30)).toEqual({ action: "changed" });
  });
  it("never touches a file the processor has claimed", () => {
    expect(classifyEntry({ sizeBytes: 1, mtimeMs: 1 }, known({ state: "RUNNING" }), at(500), 30)).toEqual({ action: "keep" });
  });
  it("settle time 0 means ready at the next sighting", () => {
    expect(classifyEntry(seen, known(), t0, 0)).toEqual({ action: "ready" });
  });
});

describe("safeName", () => {
  it("reduces to a base name and rejects hidden/oversized names", () => {
    expect(safeName("C:\\x\\y\\a.mp4")).toBe("a.mp4");
    expect(safeName("../../a.mp4")).toBe("a.mp4");
    expect(safeName(".hidden")).toBeNull();
    expect(safeName("a".repeat(201))).toBeNull();
  });
});
