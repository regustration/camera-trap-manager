// Pure helpers for fast tagging: which event comes next, what a key press means.
import type { EventRow, ObservationType, Species } from "@/api";

/** "Tagged" = something other than the "unclassified" placeholder was recorded (same rule as the events tab and the API). */
export const isTagged = (e: Pick<EventRow, "observations">) => e.observations.some((o) => o.type !== "unclassified");

/**
 * The next event after `fromId` (in the given order) that still needs tagging, wrapping around to the start.
 * Never returns the event it started from. null when everything else is tagged.
 */
export function nextUntagged<E extends Pick<EventRow, "id" | "observations">>(events: readonly E[], fromId: string | null): E | null {
  const from = fromId === null ? -1 : events.findIndex((e) => e.id === fromId);
  for (let step = 1; step <= events.length; step++) {
    const e = events[(from + step + events.length) % events.length];
    if (e && e.id !== fromId && !isTagged(e)) return e;
  }
  return null;
}

/**
 * Like nextUntagged, but never leaves the batch of the event it starts from: a batch is one unit of work, and the
 * next batch must not be started by accident. With no starting event it looks at the whole list.
 */
export function nextUntaggedInBatch<E extends Pick<EventRow, "id" | "observations" | "batchId">>(
  events: readonly E[],
  fromId: string | null,
): E | null {
  const from = fromId === null ? undefined : events.find((e) => e.id === fromId);
  return nextUntagged(from ? events.filter((e) => e.batchId === from.batchId) : events, fromId);
}

/**
 * Each event's number inside its batch, from 1, in the order given (the API lists events by start time). The list must
 * hold whole batches, which it does: it is loaded per batch or for the whole deployment.
 */
export function eventNumbers(events: readonly Pick<EventRow, "id" | "batchId">[]): Map<string, number> {
  const count = new Map<string | null, number>();
  return new Map(
    events.map((e) => {
      const n = (count.get(e.batchId) ?? 0) + 1;
      count.set(e.batchId, n);
      return [e.id, n];
    }),
  );
}

/** nextUntaggedInBatch going backwards through the list. */
export function prevUntaggedInBatch<E extends Pick<EventRow, "id" | "observations" | "batchId">>(
  events: readonly E[],
  fromId: string | null,
): E | null {
  return nextUntaggedInBatch([...events].reverse(), fromId);
}

/** The neighbour of `fromId` (delta -1 / +1), without wrapping; null at either end or when `fromId` is unknown. */
export function neighbour<E extends { id: string }>(events: readonly E[], fromId: string, delta: -1 | 1): E | null {
  const i = events.findIndex((e) => e.id === fromId);
  return i < 0 ? null : (events[i + delta] ?? null);
}

/**
 * Names of rare species recorded on this event (once each, in order). Only drives a suggestion to keep a backup of
 * the video: nothing is flagged because of it.
 */
export function rareSpeciesOn(event: Pick<EventRow, "observations">, species: readonly Pick<Species, "id" | "rare" | "commonName">[]): string[] {
  const rare = new Map(species.filter((s) => s.rare).map((s) => [s.id, s.commonName]));
  const names: string[] = [];
  for (const o of event.observations) {
    const name = o.type === "animal" && o.speciesId ? rare.get(o.speciesId) : undefined;
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}

export type KeyCommand =
  | { kind: "type"; type: Extract<ObservationType, "blank" | "human" | "vehicle" | "unknown"> }
  | { kind: "next" }
  | { kind: "prev" }
  | { kind: "undo" }
  | { kind: "stars"; stars: 1 | 2 | 3 } // Shift + 1..3: rate the clip being watched
  | { kind: "keep" } // toggle "keep a backup of this video"
  | { kind: "close" }
  // playback of the event's clips (the inline player)
  | { kind: "play" }
  | { kind: "step"; direction: -1 | 1 }
  | { kind: "rate"; direction: -1 | 1 }
  | { kind: "fullscreen" }
  | { kind: "original" }
  | { kind: "mute" }
  | { kind: "snapshot" } // enter / leave screenshot mode
  | { kind: "snapshotSave" } // Enter: save the frame on screen as a PNG (only inside screenshot mode)
  | { kind: "clip"; direction: -1 | 1 }; // another file of the same event

export interface KeyInput {
  key: string;
  /** Physical key ("Digit3"): with Shift held, `key` is "#" or similar. */
  code?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  /** tagName of the focused element, if any. */
  targetTag?: string;
  /** True inside a contenteditable element. */
  editable?: boolean;
}

const TYPING = new Set(["INPUT", "SELECT", "TEXTAREA"]);
/**
 * Elements that already act on Space (a focused button clicks): doing it twice would cancel out. VIDEO stays in the list
 * as a safeguard: the panel's own player has no native controls (so it never takes focus), but a video with controls
 * elsewhere on the page would toggle itself.
 */
const HANDLES_SPACE = new Set(["BUTTON", "A", "SUMMARY", "VIDEO"]);

/**
 * What a key press means while tagging, or null to leave it alone. Keys typed into a form field are never
 * shortcuts (a "b" in the comment box is a "b"), and browser shortcuts (Ctrl/Alt/Cmd + key) are never hijacked.
 */
export function keyCommand(e: KeyInput): KeyCommand | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  if (e.editable || (e.targetTag && TYPING.has(e.targetTag.toUpperCase()))) return null;
  const star = e.shiftKey ? /^Digit([1-3])$/.exec(e.code ?? "") : null;
  if (star) return { kind: "stars", stars: Number(star[1]) as 1 | 2 | 3 };
  const tag = e.targetTag?.toUpperCase();
  switch (e.key) {
    case " ":
      return tag && HANDLES_SPACE.has(tag) ? null : { kind: "play" };
    case ",":
      return { kind: "step", direction: -1 };
    case ".":
      return { kind: "step", direction: 1 };
    case "[":
      return { kind: "rate", direction: -1 };
    case "]":
      return { kind: "rate", direction: 1 };
    case "f":
    case "F":
      return { kind: "fullscreen" };
    case "o":
    case "O":
      return { kind: "original" };
    case "m":
    case "M":
      return { kind: "mute" };
    case "s":
    case "S":
      return { kind: "snapshot" };
    case "Enter":
      return tag && HANDLES_SPACE.has(tag) ? null : { kind: "snapshotSave" }; // a focused button handles Enter itself
    case "c":
    case "C":
    case ">":
      return { kind: "clip", direction: 1 };
    case "<":
      return { kind: "clip", direction: -1 };
    case "b":
    case "B":
      return { kind: "type", type: "blank" };
    case "h":
    case "H":
      return { kind: "type", type: "human" };
    case "v":
    case "V":
      return { kind: "type", type: "vehicle" };
    case "x":
    case "X":
      return { kind: "type", type: "unknown" };
    case "ArrowRight":
      return tag === "VIDEO" ? null : { kind: "next" }; // a focused video that has native controls seeks with the arrows itself
    case "n":
    case "N":
      return { kind: "next" };
    case "ArrowLeft":
      return tag === "VIDEO" ? null : { kind: "prev" };
    case "p":
    case "P":
      return { kind: "prev" };
    case "k":
    case "K":
      return { kind: "keep" };
    case "z":
    case "Z":
      return { kind: "undo" };
    case "Escape":
      return { kind: "close" };
    default:
      return null;
  }
}

/** The species dropdown's "type a new one" value. */
export const NEW_SPECIES = "__new";

/** The non-animal tags that have a one-key shortcut. Animals are picked from the dropdown instead. */
export const QUICK_TYPES = [
  { type: "blank", key: "B" },
  { type: "human", key: "H" },
  { type: "vehicle", key: "V" },
  { type: "unknown", key: "X" },
] as const;

/** A blank shot next to anything already recorded contradicts itself, so the shortcut refuses. */
export const quickBlocked = (type: ObservationType, tagged: boolean) => type === "blank" && tagged;

/** What the tag form hands over when it is submitted. */
export interface TagFormValues {
  type: ObservationType;
  speciesId: string;
  newCommonName: string;
  newScientificName: string;
  count: number | null;
  lifeStage: string;
  sex: string;
  behavior: string;
  comments: string;
}
