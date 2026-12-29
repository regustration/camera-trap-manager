// Burned-in information strip at the bottom of every frame: camera name, temperature, pressure
// (Browning), and the camera's own date/time. OCR is noisy, so this module is deliberately defensive:
// a field is accepted only when it parses AND is physically plausible, otherwise it is left null.
//
//   Bushnell: [logo] M  CORE_CAM   82F 27C  (moon)  07-09-2026 17:48:41     MM-DD-YYYY, 24 h
//   Browning: [logo] 29.42 inHg  (thermo) 28C (moon) 07/22/2026 10:09AM CAMERA1    MM/DD/YYYY, 12 h
export interface OverlayReading {
  /** Raw OCR text, kept so a wrong parse can be diagnosed later. */
  text: string;
  layout: "BUSHNELL" | "BROWNING" | null;
  cameraName: string | null;
  temperatureC: number | null;
  pressureInHg: number | null;
  /** The camera's wall-clock time on the strip, as a floating Date (UTC fields = wall fields). */
  wallTime: Date | null;
}

const EMPTY = (text: string): OverlayReading => ({
  text,
  layout: null,
  cameraName: null,
  temperatureC: null,
  pressureInHg: null,
  wallTime: null,
});

function wall(y: number, mo: number, d: number, h: number, mi: number, s: number): Date | null {
  if (y < 2000 || y > 2099 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return t.getUTCMonth() === mo - 1 ? t : null; // rejects 02-31 and friends
}

/** The strip is ASCII; OCR sprinkles icon garbage around it. Keep only what parsing can use. */
const clean = (s: string) => s.replace(/[^\x20-\x7e]/g, " ").replace(/\s+/g, " ").trim();

const NAME_TOKEN = /[A-Za-z][A-Za-z0-9_.-]{2,}/g;
// The maker's logo is printed next to the name ("Bushnell CORE_CAM 78F"): it is never the camera's name.
const BRAND = /^(bushnell|browning|reconyx|spypoint)$/i;
const NOT_A_NAME = /^(inhg|am|pm|[0-9.]+(inhg)?|bushnell|browning|reconyx|spypoint)$/i;

/** A name that is only the maker's logo: what older readings stored by mistake. */
export const isBrandName = (name: string) => BRAND.test(name);

export function parseOverlayText(raw: string): OverlayReading {
  const text = clean(raw.replace(/\n+/g, " "));
  if (!text) return EMPTY(raw.trim());
  const out = EMPTY(raw.trim());

  const date = /(\d{2})\s*[-/]\s*(\d{2})\s*[-/]\s*(\d{4})/.exec(text);
  const t24 = /(\d{2}):(\d{2}):(\d{2})/.exec(text);
  const t12 = /(\d{1,2}):(\d{2})\s*([AaPp])\s*[Mm]/.exec(text);
  const hasPressure = /in\s*hg/i.test(text);

  out.layout = t12 || hasPressure ? "BROWNING" : t24 ? "BUSHNELL" : null;

  if (date) {
    const mo = Number(date[1]);
    const d = Number(date[2]);
    const y = Number(date[3]);
    if (t24) out.wallTime = wall(y, mo, d, Number(t24[1]), Number(t24[2]), Number(t24[3]));
    else if (t12) {
      const h12 = Number(t12[1]);
      if (h12 >= 1 && h12 <= 12) {
        const pm = t12[3]!.toUpperCase() === "P";
        out.wallTime = wall(y, mo, d, (h12 % 12) + (pm ? 12 : 0), Number(t12[2]), 0);
      }
    }
  }

  // Temperature. Bushnell prints both "82F 27C": use °C, and drop it if F disagrees (a misread digit).
  const c = /(-?\d{1,3})\s*C\b/.exec(text);
  const f = /(-?\d{1,3})\s*F\b/.exec(text);
  const cVal = c ? Number(c[1]) : null;
  const fVal = f ? Number(f[1]) : null;
  // °F alone is never used: a misread "27C" as "270" must not turn a stray "32F" into 0 °C.
  if (cVal !== null && cVal >= -40 && cVal <= 60) {
    const consistent = fVal === null || Math.abs(((fVal - 32) * 5) / 9 - cVal) <= 1.5;
    if (consistent) out.temperatureC = cVal;
  }

  const p = /(\d{2}\.\d{2})\s*in\s*hg/i.exec(text);
  if (p) {
    const v = Number(p[1]);
    if (v >= 24 && v <= 32) out.pressureInHg = v; // below ~24 inHg means a misread, not weather
  }

  out.cameraName = findName(text, out.layout, { t12, t24, c, f });
  return out;
}

function findName(
  text: string,
  layout: OverlayReading["layout"],
  m: { t12: RegExpExecArray | null; t24: RegExpExecArray | null; c: RegExpExecArray | null; f: RegExpExecArray | null },
): string | null {
  let region = "";
  if (layout === "BROWNING" && m.t12) region = text.slice(m.t12.index + m.t12[0].length); // right of the time
  else if (layout === "BUSHNELL") {
    const stop = [m.f?.index, m.c?.index].filter((x): x is number => x !== undefined);
    region = stop.length ? text.slice(0, Math.min(...stop)) : text.slice(0, m.t24?.index ?? text.length); // left of the temperature
  }
  const tokens = (region.match(NAME_TOKEN) ?? []).filter((t) => !NOT_A_NAME.test(t));
  if (!tokens.length) return null;
  // Browning prints one token; Bushnell may have icon noise before it, so take the longest.
  const best = layout === "BROWNING" ? tokens[0]! : tokens.reduce((a, b) => (b.length > a.length ? b : a));
  return best.toUpperCase().replace(/^[._-]+|[._-]+$/g, "");
}

/**
 * Names compare by letters and digits only, with look-alikes folded (O/0, I/L/1, G/6, S/5, B/8, Z/2):
 * OCR read CAMERA06 as CAMERAOG and prints "_" as "." — none of that is a real mismatch.
 */
export function normalizeOverlayName(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1")
    .replace(/G/g, "6")
    .replace(/S/g, "5")
    .replace(/B/g, "8")
    .replace(/Z/g, "2");
}

const alnum = (n: string) => n.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * true / false, or null when there is nothing to compare. One stray trailing LETTER is forgiven: the Browning
 * strip often reads "CAMERA1" as "CAMERA1T". A trailing digit is not (CAMERA1 and CAMERA12 are different cameras).
 */
export function overlayNameMatches(read: string | null | undefined, registered: string | null | undefined): boolean | null {
  if (!read || !registered) return null; // nothing to compare
  const a = alnum(read);
  const b = alnum(registered);
  if (!a || !b) return null;
  if (normalizeOverlayName(a) === normalizeOverlayName(b)) return true;
  const [long, short] = a.length >= b.length ? [a, b] : [b, a];
  return long.length - short.length === 1 && /[A-Z]$/.test(long) && normalizeOverlayName(long.slice(0, -1)) === normalizeOverlayName(short);
}

/** Majority value among the non-null candidates (first wins a tie). */
function majority<T>(values: Array<T | null>, key: (v: T) => string = String): T | null {
  const tally = new Map<string, { v: T; n: number }>();
  for (const v of values) {
    if (v === null) continue;
    const k = key(v);
    const cur = tally.get(k);
    if (cur) cur.n++;
    else tally.set(k, { v, n: 1 });
  }
  let best: { v: T; n: number } | null = null;
  for (const e of tally.values()) if (!best || e.n > best.n) best = e;
  return best?.v ?? null;
}

/**
 * Several frames of one clip read independently: the name, temperature and pressure do not change during a
 * clip, so a value seen in most frames beats one OCR slip. The time comes from the first frame that has one.
 */
export function mergeReadings(readings: readonly OverlayReading[]): OverlayReading {
  if (!readings.length) return EMPTY("");
  return {
    text: readings.map((r) => r.text).filter(Boolean).join("\n"),
    layout: majority(readings.map((r) => r.layout)),
    cameraName: majority(readings.map((r) => r.cameraName), normalizeOverlayName),
    temperatureC: majority(readings.map((r) => r.temperatureC)),
    pressureInHg: majority(readings.map((r) => r.pressureInHg)),
    wallTime: readings.find((r) => r.wallTime)?.wallTime ?? null,
  };
}

/** One frame cropped to the bottom strip and enlarged: what the OCR reads. 4% of the height holds both brands' strips. */
export function buildOverlayStripArgs(input: string, output: string, seekSec: number): string[] {
  return [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-ss",
    Math.max(0, seekSec).toFixed(2),
    "-i",
    input,
    "-frames:v",
    "1",
    "-vf",
    "crop=iw:ih*0.040:0:ih*0.960,scale=iw*3:-1:flags=lanczos,format=gray",
    output,
  ];
}

/** Where to sample: a few points inside the clip, avoiding the very start (fade-in) and the very end. */
export function overlaySeekPoints(durationSec: number | null | undefined): number[] {
  if (!durationSec || durationSec < 2) return [0];
  return [0.15, 0.5, 0.85].map((f) => Math.round(durationSec * f * 100) / 100);
}

/**
 * The camera one SD card was really shot with, when it is not the one the batch is registered on: the name most of
 * its files show, if more than half agree and it does not match. `cameraId` is the project's camera with that
 * name, or null when none is registered yet.
 */
export function otherCameraRead(
  counts: ReadonlyArray<{ name: string | null; count: number }>,
  registered: string | null | undefined,
  cameras: ReadonlyArray<{ id: string; name: string; overlayName: string | null }>,
): { read: string; cameraId: string | null; cameraName: string | null } | null {
  const tally = new Map<string, { read: string; n: number }>();
  let named = 0;
  for (const c of counts) {
    if (!c.name || isBrandName(c.name)) continue;
    const key = normalizeOverlayName(c.name);
    const cur = tally.get(key) ?? { read: c.name, n: 0 };
    cur.n += c.count;
    named += c.count;
    tally.set(key, cur);
  }
  const top = [...tally.values()].sort((a, b) => b.n - a.n)[0];
  if (!top || top.n * 2 <= named || overlayNameMatches(top.read, registered) !== false) return null;
  const match = cameras.find((c) => overlayNameMatches(top.read, c.overlayName) === true);
  return { read: top.read, cameraId: match?.id ?? null, cameraName: match?.name ?? null };
}
