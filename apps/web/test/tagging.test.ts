import { describe, expect, it } from "vitest";
import type { Species } from "../src/api";
import { isTagged, keyCommand, neighbour, nextUntagged, quickSpecies, rareSpeciesOn } from "../src/tagging";

const ev = (id: string, ...types: string[]) => ({ id, observations: types.map((type) => ({ type })) }) as never as Parameters<typeof isTagged>[0] & { id: string };

describe("isTagged", () => {
  it("anything but the 'unclassified' placeholder counts", () => {
    expect(isTagged(ev("a"))).toBe(false);
    expect(isTagged(ev("a", "unclassified"))).toBe(false);
    expect(isTagged(ev("a", "blank"))).toBe(true);
    expect(isTagged(ev("a", "unclassified", "animal"))).toBe(true);
  });
});

describe("nextUntagged", () => {
  const list = [ev("1", "animal"), ev("2"), ev("3", "blank"), ev("4", "unclassified"), ev("5", "human")];

  it("finds the next one that needs tagging, skipping tagged events", () => {
    expect(nextUntagged(list, "1")?.id).toBe("2");
    expect(nextUntagged(list, "2")?.id).toBe("4");
    expect(nextUntagged(list, "3")?.id).toBe("4");
  });
  it("wraps around to the start, and never returns the starting event", () => {
    expect(nextUntagged(list, "4")?.id).toBe("2");
    expect(nextUntagged(list, "5")?.id).toBe("2");
  });
  it("is null when nothing else is left (even if the starting event is itself untagged)", () => {
    expect(nextUntagged([ev("1", "animal"), ev("2", "blank")], "1")).toBeNull();
    expect(nextUntagged([ev("1")], "1")).toBeNull();
    expect(nextUntagged([], "1")).toBeNull();
  });
  it("starts from the top when the current event is gone or there is none", () => {
    expect(nextUntagged(list, null)?.id).toBe("2");
    expect(nextUntagged(list, "deleted")?.id).toBe("2");
  });
  it("after tagging the current event, moves on instead of staying put", () => {
    const after = [ev("1", "animal"), ev("2", "animal"), ev("3")];
    expect(nextUntagged(after, "2")?.id).toBe("3");
  });
});

describe("neighbour", () => {
  const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("steps either way without wrapping", () => {
    expect(neighbour(list, "b", 1)?.id).toBe("c");
    expect(neighbour(list, "b", -1)?.id).toBe("a");
    expect(neighbour(list, "a", -1)).toBeNull();
    expect(neighbour(list, "c", 1)).toBeNull();
    expect(neighbour(list, "zzz", 1)).toBeNull();
  });
});

describe("quickSpecies", () => {
  const sp = (id: string, commonName: string, usageCount: number): Species => ({ id, commonName, scientificName: null, rare: false, usageCount });
  it("most used first, ties by name, at most nine", () => {
    const list = [sp("a", "野豬", 5), sp("b", "山羌", 50), sp("c", "白鼻心", 5), sp("d", "獼猴", 0)];
    const top = quickSpecies(list);
    expect(top[0]!.id).toBe("b");
    expect(top.map((s) => s.id).slice(1, 3).sort()).toEqual(["a", "c"]);
    expect(top.at(-1)!.id).toBe("d");
    const many = Array.from({ length: 20 }, (_, i) => sp(String(i), `種${i}`, i));
    expect(quickSpecies(many)).toHaveLength(9);
    expect(quickSpecies(many)[0]!.usageCount).toBe(19);
    expect(quickSpecies(many, 3)).toHaveLength(3);
  });
  it("does not reorder the caller's array", () => {
    const list = [sp("a", "a", 1), sp("b", "b", 9)];
    quickSpecies(list);
    expect(list.map((s) => s.id)).toEqual(["a", "b"]);
  });
  it("copes with no species", () => {
    expect(quickSpecies([])).toEqual([]);
  });
});

describe("keyCommand", () => {
  it("digits pick a quick species, zero-based", () => {
    expect(keyCommand({ key: "1" })).toEqual({ kind: "species", index: 0 });
    expect(keyCommand({ key: "9" })).toEqual({ kind: "species", index: 8 });
    expect(keyCommand({ key: "0" })).toBeNull();
    expect(keyCommand({ key: "#", code: "Digit3", shiftKey: true })).toEqual({ kind: "stars", stars: 3 });
    expect(keyCommand({ key: "^", code: "Digit6", shiftKey: true })).toBeNull();
    expect(keyCommand({ key: "#", code: "Digit3", shiftKey: true, targetTag: "INPUT" })).toBeNull();
  });
  it("letters tag the non-animal types", () => {
    expect(keyCommand({ key: "b" })).toEqual({ kind: "type", type: "blank" });
    expect(keyCommand({ key: "B" })).toEqual({ kind: "type", type: "blank" });
    expect(keyCommand({ key: "h" })).toEqual({ kind: "type", type: "human" });
    expect(keyCommand({ key: "v" })).toEqual({ kind: "type", type: "vehicle" });
    expect(keyCommand({ key: "x" })).toEqual({ kind: "type", type: "unknown" });
  });
  it("navigation, undo and close", () => {
    expect(keyCommand({ key: "ArrowRight" })).toEqual({ kind: "next" });
    expect(keyCommand({ key: "n" })).toEqual({ kind: "next" });
    expect(keyCommand({ key: "ArrowLeft" })).toEqual({ kind: "prev" });
    expect(keyCommand({ key: "p" })).toEqual({ kind: "prev" });
    expect(keyCommand({ key: "z" })).toEqual({ kind: "undo" });
    expect(keyCommand({ key: "Escape" })).toEqual({ kind: "close" });
  });
  it("K toggles keeping a backup of the video", () => {
    expect(keyCommand({ key: "k" })).toEqual({ kind: "keep" });
    expect(keyCommand({ key: "K" })).toEqual({ kind: "keep" });
    expect(keyCommand({ key: "k", targetTag: "INPUT" })).toBeNull();
    expect(keyCommand({ key: "k", ctrlKey: true })).toBeNull();
  });
  it("never fires while typing in a field, a menu or a text area", () => {
    for (const targetTag of ["INPUT", "input", "SELECT", "TEXTAREA"]) expect(keyCommand({ key: "b", targetTag })).toBeNull();
    expect(keyCommand({ key: "1", editable: true })).toBeNull();
    expect(keyCommand({ key: "b", targetTag: "BODY" })).not.toBeNull();
    expect(keyCommand({ key: "b", targetTag: "BUTTON" })).not.toBeNull();
  });
  it("never hijacks browser shortcuts", () => {
    expect(keyCommand({ key: "z", ctrlKey: true })).toBeNull(); // Ctrl+Z
    expect(keyCommand({ key: "b", metaKey: true })).toBeNull();
    expect(keyCommand({ key: "1", altKey: true })).toBeNull();
  });
  it("ignores everything else", () => {
    for (const key of ["a", "Tab", "F5", "ArrowUp", "q", "-"]) expect(keyCommand({ key })).toBeNull();
  });
});

describe("keyCommand: playback keys", () => {
  it("maps the player keys", () => {
    expect(keyCommand({ key: " " })).toEqual({ kind: "play" });
    expect(keyCommand({ key: "," })).toEqual({ kind: "step", direction: -1 });
    expect(keyCommand({ key: "." })).toEqual({ kind: "step", direction: 1 });
    expect(keyCommand({ key: "[" })).toEqual({ kind: "rate", direction: -1 });
    expect(keyCommand({ key: "]" })).toEqual({ kind: "rate", direction: 1 });
    expect(keyCommand({ key: "f" })).toEqual({ kind: "fullscreen" });
    expect(keyCommand({ key: "F" })).toEqual({ kind: "fullscreen" });
    expect(keyCommand({ key: "o" })).toEqual({ kind: "original" });
    expect(keyCommand({ key: "m" })).toEqual({ kind: "mute" });
    expect(keyCommand({ key: "s" })).toEqual({ kind: "snapshot" });
    expect(keyCommand({ key: "S" })).toEqual({ kind: "snapshot" });
    expect(keyCommand({ key: "Enter" })).toEqual({ kind: "snapshotSave" });
    expect(keyCommand({ key: "Enter", targetTag: "BUTTON" })).toBeNull();
    expect(keyCommand({ key: "Enter", targetTag: "INPUT" })).toBeNull();
    expect(keyCommand({ key: "c" })).toEqual({ kind: "clip", direction: 1 });
    expect(keyCommand({ key: ">" })).toEqual({ kind: "clip", direction: 1 });
    expect(keyCommand({ key: "<" })).toEqual({ kind: "clip", direction: -1 });
  });

  it("Space is left alone where the element already handles it, so it never toggles twice", () => {
    for (const targetTag of ["BUTTON", "button", "A", "SUMMARY", "VIDEO"]) expect(keyCommand({ key: " ", targetTag })).toBeNull();
    expect(keyCommand({ key: " ", targetTag: "BODY" })).toEqual({ kind: "play" });
    expect(keyCommand({ key: " ", targetTag: "INPUT" })).toBeNull(); // typing a space
  });

  it("the arrows still seek inside a focused video instead of changing the event", () => {
    expect(keyCommand({ key: "ArrowLeft", targetTag: "VIDEO" })).toBeNull();
    expect(keyCommand({ key: "ArrowRight", targetTag: "VIDEO" })).toBeNull();
    expect(keyCommand({ key: "ArrowRight", targetTag: "BODY" })).toEqual({ kind: "next" });
    expect(keyCommand({ key: "n", targetTag: "VIDEO" })).toEqual({ kind: "next" }); // N/P still work there
  });

  it("none of them fires while typing or with a browser modifier", () => {
    for (const key of [" ", ",", ".", "[", "]", "f", "o", "m", "c"]) {
      expect(keyCommand({ key, targetTag: "TEXTAREA" })).toBeNull();
      expect(keyCommand({ key, ctrlKey: true })).toBeNull();
      expect(keyCommand({ key, metaKey: true })).toBeNull();
    }
  });
});

describe("rareSpeciesOn", () => {
  const species = [
    { id: "tiger-cat", commonName: "石虎", rare: true },
    { id: "deer", commonName: "山羌", rare: false },
    { id: "pangolin", commonName: "穿山甲", rare: true },
  ];
  const withObs = (...o: Array<{ type: string; speciesId?: string }>) =>
    ({ observations: o.map((x) => ({ speciesId: null, ...x })) }) as never as Parameters<typeof rareSpeciesOn>[0];

  it("names the rare species on the event, once each, in the order recorded", () => {
    const e = withObs({ type: "animal", speciesId: "pangolin" }, { type: "animal", speciesId: "deer" }, { type: "animal", speciesId: "tiger-cat" }, { type: "animal", speciesId: "pangolin" });
    expect(rareSpeciesOn(e, species)).toEqual(["穿山甲", "石虎"]);
  });
  it("common species, non-animals and untagged events give no suggestion", () => {
    expect(rareSpeciesOn(withObs({ type: "animal", speciesId: "deer" }), species)).toEqual([]);
    expect(rareSpeciesOn(withObs({ type: "blank" }, { type: "human" }), species)).toEqual([]);
    expect(rareSpeciesOn(withObs(), species)).toEqual([]);
  });
  it("a species id that is not in the list is ignored", () => {
    expect(rareSpeciesOn(withObs({ type: "animal", speciesId: "gone" }), species)).toEqual([]);
  });
});
