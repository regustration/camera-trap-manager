import type { OverlayInfo } from "@/api";
// Display helpers. Two kinds of times exist and must not be mixed up:
//   wall clock  = what the camera recorded; carried as an ISO string whose fields are read as-is
//   instant     = the real moment (takenAt); shown in the deployment's timezone

/** "2022-01-22T19:32:02.000Z" -> "2022-01-22 19:32:02" (fields read literally, no tz conversion). */
export function formatWall(iso: string): string {
  return iso.slice(0, 19).replace("T", " ");
}

/** Real instant shown in `tz` as "YYYY-MM-DD HH:mm:ss". */
export function formatInstant(iso: string, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(iso));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

/**
 * "2026/09/20 19:29:34 ～ 19:30:21": slashes in the date, and the end repeats its date only when it is a different day.
 * Both ends are read in `tz`.
 */
export function formatInstantRange(startIso: string, endIso: string, tz: string): string {
  const [sd = "", st = ""] = formatInstant(startIso, tz).split(" ");
  const [ed = "", et = ""] = formatInstant(endIso, tz).split(" ");
  const slash = (d: string) => d.replaceAll("-", "/");
  return `${slash(sd)} ${st} ～ ${ed === sd ? "" : `${slash(ed)} `}${et}`;
}

/** <input type="datetime-local" step="1"> value -> floating wall ISO ("2026-07-15T08:00:00Z"). */
export function wallFromInput(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return null;
  return `${value.length === 16 ? `${value}:00` : value}Z`;
}

/**
 * Parse a pasted coordinate pair such as "24.5, 121.2", "24.5 121.2" or "24.5°, 121.2°".
 * Decimal degrees only, latitude first (the order Google Maps copies). Returns null if it is not a valid pair.
 */
export function parseCoordinatePair(text: string): { lat: number; lon: number } | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*°?\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*°?\s*$/.exec(text);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 ? { lat, lon } : null;
}

export function formatCoords(lat: number | null, lon: number | null): string {
  return lat === null || lon === null ? "—" : `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

/** "2026-07-01T08:00:00" -> the value a datetime-local input wants ("2026-07-01T08:00"). */
export const toInputValue = (local: string | null): string => (local ? local.slice(0, 16) : "");

/** An input's text -> number, or null when empty/invalid. */
export function numOrNull(v: unknown): number | null {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Offset seconds -> "+1,270 天 12:28:00". */
export function formatOffset(sec: number): string {
  const sign = sec < 0 ? "-" : "+";
  let rest = Math.abs(sec);
  const days = Math.floor(rest / 86400);
  rest -= days * 86400;
  const h = Math.floor(rest / 3600);
  rest -= h * 3600;
  const m = Math.floor(rest / 60);
  const s = rest - m * 60;
  const hms = [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
  return `${sign}${days.toLocaleString("en-US")} 天 ${hms}`;
}

export function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1e3))} KB`;
}

export function formatDuration(sec: number | null): string {
  if (sec == null) return "—";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec - m * 60);
  return m ? `${m}:${String(s).padStart(2, "0")}` : `${s} 秒`;
}

const ISSUE_LABELS: Record<string, { label: string; warning: boolean }> = {
  FUTURE: { label: "時間在未來", warning: false },
  BEFORE_DEPLOYMENT: { label: "早於布設期間", warning: false },
  AFTER_DEPLOYMENT: { label: "晚於布設期間", warning: false },
  BATCH_OUTLIER: { label: "與同批其他檔案差距過大", warning: false },
  SOURCE_MISMATCH: { label: "檔案修改時間不一致", warning: true },
  FILENAME_DATE_MISMATCH: { label: "檔名日期不符", warning: true },
};

/** The API stores issues as "CODE: message; CODE: message". */
export function parseIssues(note: string | null): Array<{ code: string; label: string; warning: boolean }> {
  if (!note) return [];
  const codes = [...note.matchAll(/(?:^|; )([A-Z_]+): /g)].map((m) => m[1]!);
  return codes.map((code) => ({
    code,
    label: ISSUE_LABELS[code]?.label ?? code,
    warning: ISSUE_LABELS[code]?.warning ?? false,
  }));
}

/** An instant for reading: in the given zone, without the seconds when they are zero ("2026-09-30 12:00"). */
function readableInstant(iso: string, tz: string): string {
  return formatInstant(iso, tz).replace(/:00$/, "");
}

/**
 * The detail of each issue in the stored note, in the same order as parseIssues, in Chinese and with its times in the
 * deployment's zone (the API stores English text with UTC instants). "" when the label says it all.
 */
export function issueDetails(note: string | null, tz: string): string[] {
  if (!note) return [];
  const iso = "\\d{4}-\\d{2}-\\d{2}T[\\d:.]+Z";
  return note
    .split("; ")
    .filter((x) => /^[A-Z_]+: /.test(x))
    .map((part) => {
      const code = part.slice(0, part.indexOf(":"));
      const text = part.slice(code.length + 2).trim();
      const at = text.match(new RegExp(iso))?.[0];
      switch (code) {
        case "FUTURE":
          return at ? `這個時間（${readableInstant(at, tz)}）比現在晚超過一天` : "";
        case "BEFORE_DEPLOYMENT":
          return at ? `布設開始於 ${readableInstant(at, tz)}` : "";
        case "AFTER_DEPLOYMENT":
          return at ? `布設結束於 ${readableInstant(at, tz)}` : "";
        case "SOURCE_MISMATCH":
          return "影片內的時間和檔案修改時間差距很大（複製或上傳時，修改時間可能已遺失）";
        case "FILENAME_DATE_MISMATCH":
          return "檔名裡的月日和記錄的日期不同";
        case "BATCH_OUTLIER":
          return "";
        default:
          return text;
      }
    });
}

export const STATUS_LABEL: Record<string, string> = { OK: "正常", SUSPECT: "可疑", CORRECTED: "已校正" };

export const OBS_TYPE_LABEL: Record<string, string> = {
  animal: "動物",
  human: "人",
  vehicle: "車輛",
  blank: "沒有動物（空拍）",
  unknown: "無法辨識",
  unclassified: "尚未分類",
};
export const LIFE_STAGE_LABEL: Record<string, string> = { adult: "成體", subadult: "亞成體", juvenile: "幼體" };
export const SEX_LABEL: Record<string, string> = { female: "雌", male: "雄" };
export const SAMPLING_LABEL: Record<string, string> = {
  opportunistic: "機會性（沒有特別的取樣設計）",
  targeted: "目標導向（針對特定地點或物種）",
  simpleRandom: "簡單隨機",
  systematicRandom: "系統隨機",
  clusteredRandom: "群集隨機",
  experimental: "實驗設計",
};
export const CONTRIBUTOR_ROLE_LABEL: Record<string, string> = {
  contact: "聯絡人",
  principalInvestigator: "計畫主持人",
  rightsHolder: "權利人",
  publisher: "發布者",
  contributor: "貢獻者",
};

/** One-line summary of an observation, e.g. "山羌 ×2 · 成體 · 雌"; with brief, only "山羌 ×2". */
export function describeObservation(
  o: {
    type: string;
    speciesName: string | null;
    count: number | null;
    lifeStage: string | null;
    sex: string | null;
  },
  opts: { brief?: boolean } = {},
): string {
  if (o.type !== "animal") return OBS_TYPE_LABEL[o.type] ?? o.type;
  const parts = [`${o.speciesName ?? "（物種）"}${o.count && o.count > 1 ? ` ×${o.count}` : ""}`];
  if (opts.brief) return parts[0]!;
  if (o.lifeStage) parts.push(LIFE_STAGE_LABEL[o.lifeStage] ?? o.lifeStage);
  if (o.sex) parts.push(SEX_LABEL[o.sex] ?? o.sex);
  return parts.join(" · ");
}

/**
 * The chips of an event: the same species is one chip whatever the sex or age, with the counts added up
 * (a male and a female 山羌 → "山羌 ×2"); other types appear once.
 */
export function summarizeObservations(
  list: ReadonlyArray<{ type: string; speciesId?: string | null; speciesName: string | null; count: number | null }>,
): Array<{ key: string; type: string; label: string }> {
  const groups = new Map<string, { type: string; name: string; total: number }>();
  for (const o of list) {
    const key = o.type === "animal" ? `animal:${o.speciesId ?? o.speciesName ?? ""}` : o.type;
    const g = groups.get(key) ?? { type: o.type, name: o.type === "animal" ? (o.speciesName ?? "（物種）") : (OBS_TYPE_LABEL[o.type] ?? o.type), total: 0 };
    g.total += o.type === "animal" ? Math.max(o.count ?? 1, 1) : 0;
    groups.set(key, g);
  }
  return [...groups].map(([key, g]) => ({ key, type: g.type, label: g.type === "animal" && g.total > 1 ? `${g.name} ×${g.total}` : g.name }));
}

/** True while the worker has not finished the thumbnail/proxy yet. */
export const isProcessing = (status: string) => status === "PENDING" || status === "PROCESSING";

export const ROLE_LABEL: Record<string, string> = { ADMIN: "管理員", EDITOR: "編輯者", VIEWER: "檢視者" };

/** What each project role can do here, as the pages enforce it (see canEditRole / isAdminRole / canUseImport). */
export const ROLE_ABILITY: Record<string, string[]> = {
  VIEWER: ["瀏覽、播放、搜尋、統計與地圖"],
  EDITOR: ["檢視者能做的一切", "標記事件、校正時間、批次整理、編輯相機與布設、製作報告"],
  ADMIN: ["編輯者能做的一切", "匯入與收件匣、管理成員與專案設定"],
};

export const canEditRole = (role: string | undefined) => role === "EDITOR" || role === "ADMIN";
export const isAdminRole = (role: string | undefined) => role === "ADMIN";
/** Importing (inbox and web upload) is for project administrators only. Mirrors IMPORT_MIN_ROLE in the API (apps/api/src/auth/authz.ts). */
export const canUseImport = (role: string | undefined) => role === "ADMIN";

/** One line each for the burned-in strip column. Empty list = read, but nothing legible. */
export function describeOverlay(o: OverlayInfo): { state: "pending" | "empty" | "ok"; parts: string[] } {
  if (!o.read) return { state: "pending", parts: [] };
  const parts: string[] = [];
  if (o.cameraName) parts.push(o.cameraName);
  if (o.temperatureC !== null) parts.push(`${o.temperatureC}°C`);
  if (o.pressureInHg !== null) parts.push(`${o.pressureInHg.toFixed(2)} inHg`);
  return { state: parts.length ? "ok" : "empty", parts };
}

/** Files whose on-screen camera name disagrees with the camera registered for this deployment. */
export const overlayMismatches = <T extends { overlay: OverlayInfo }>(rows: ReadonlyArray<T>): T[] =>
  rows.filter((r) => r.overlay.nameMatches === false);

/** What an event row shows under its thumbnail: when it started in the deployment's timezone, how many files, how long in total. */
export function eventSummary(
  e: { startAt: string; media: ReadonlyArray<{ durationSec: number | null }> },
  tz: string,
): { date: string; time: string; files: number; durationSec: number | null } {
  const [date = "", time = ""] = formatInstant(e.startAt, tz).split(" ");
  const total = e.media.reduce((sum, m) => sum + (m.durationSec ?? 0), 0);
  return { date, time, files: e.media.length, durationSec: total > 0 ? total : null };
}

/** An instant in `tz`, split for display: year, "MM/DD", "HH:mm" and the seconds. */
export function splitInstant(iso: string, tz: string): { year: string; md: string; hm: string; second: string } {
  const [date = "", time = ""] = formatInstant(iso, tz).split(" ");
  const [year = "", month = "", day = ""] = date.split("-");
  const [hour = "", minute = "", second = ""] = time.split(":");
  return { year, md: `${month}/${day}`, hm: `${hour}:${minute}`, second };
}
