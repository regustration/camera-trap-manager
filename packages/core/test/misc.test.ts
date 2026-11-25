import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { groupEvents } from "../src/events.ts";
import { parseCameraFilename, stripBrandPrefix } from "../src/filename.ts";
import { LocalStorage, newMediaId, originalKey } from "../src/storage.ts";

describe("parseCameraFilename", () => {
  it("parses Bushnell MMDD+seq", () => {
    expect(parseCameraFilename("07220012.MOV")).toEqual({
      pattern: "BUSHNELL",
      sequence: 12,
      monthDay: { month: 7, day: 22 },
      ext: "mov",
    });
  });
  it("parses Browning IMG_ sequence", () => {
    expect(parseCameraFilename("IMG_0053.MP4")).toMatchObject({ pattern: "BROWNING", sequence: 53, monthDay: null });
  });
  it("rejects impossible dates and unknown names", () => {
    expect(parseCameraFilename("13990001.MOV").pattern).toBe("UNKNOWN");
    expect(parseCameraFilename("holiday.mp4").pattern).toBe("UNKNOWN");
  });
  it("strips the brand prefix used by sample names", () => {
    expect(stripBrandPrefix("bushnell-01220006.MOV")).toBe("01220006.MOV");
  });
});

describe("groupEvents", () => {
  const at = (id: string, iso: string, durationSec = 0) => ({ id, takenAt: new Date(iso), durationSec });
  it("groups bursts and splits on gaps", () => {
    const groups = groupEvents(
      [
        at("c", "2026-07-22T10:05:00Z"),
        at("a", "2026-07-22T10:00:00Z", 30),
        at("b", "2026-07-22T10:00:50Z"),
      ],
      60,
    );
    expect(groups.map((g) => g.map((x) => x.id))).toEqual([["a", "b"], ["c"]]);
  });
  it("is empty for empty input", () => {
    expect(groupEvents([])).toEqual([]);
  });
});

describe("storage", () => {
  const roots: string[] = [];
  afterAll(async () => {
    await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
  });

  it("originalKey depends only on the id", () => {
    const id = newMediaId();
    expect(originalKey(id, ".MOV")).toBe(`originals/${id.slice(0, 2)}/${id}.mov`);
  });

  it("put / open / move / remove, and rejects keys that escape the root", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ctm-store-"));
    roots.push(dir);
    const src = join(dir, "src.bin");
    await writeFile(src, "hello");
    const store = new LocalStorage(join(dir, "root"));

    expect(await store.put(src, "originals/ab/x.bin")).toEqual({ key: "originals/ab/x.bin", sizeBytes: 5 });
    let body = "";
    for await (const c of store.open("originals/ab/x.bin", { start: 1, end: 3 })) body += c;
    expect(body).toBe("ell");

    await store.move("originals/ab/x.bin", "originals/cd/y.bin");
    expect(await store.exists("originals/ab/x.bin")).toBe(false);
    expect(await store.exists("originals/cd/y.bin")).toBe(true);
    await store.remove("originals/cd/y.bin");
    expect(await store.exists("originals/cd/y.bin")).toBe(false);

    await expect(store.put(src, "../escape.bin")).rejects.toThrow();
    await expect(store.put(src, "/abs.bin")).rejects.toThrow();
  });
});
