// The event record sheet (P12): one CSV row per event, for people who open it in Excel.
//
// Rules this file keeps in one place so the route and its tests agree:
//  - UTF-8 with a byte order mark, so Excel reads Chinese correctly without an import wizard.
//  - A text cell that starts with = + - @ (or a tab / carriage return) gets a single quote put in front, so a note such
//    as "=HYPERLINK(...)" is shown as text and never run as a formula.
//  - Every file name is listed as it really is (CAM001.MP4, CAM002.MP4, CAM005.MP4: no gaps are filled in) and
//    duplicates are kept: the sheet describes what is stored, it does not tidy it.
import { csvEscape, formatIsoWithOffset } from "@ctm/core";

export const BOM = "﻿";

export const SHEET_COLUMNS = [
  "專案",
  "事件編號",
  "布設（相機）",
  "地點",
  "批次",
  "開始時間",
  "結束時間",
  "時區",
  "類型",
  "標記狀態",
  "標記摘要",
  "備註",
  "檔案數",
  "影片數",
  "照片數",
  "包含檔案",
] as const;
export type SheetColumn = (typeof SHEET_COLUMNS)[number];

const TYPE_LABEL: Record<string, string> = {
  animal: "動物",
  human: "人",
  vehicle: "車輛",
  blank: "空拍",
  unknown: "無法辨識",
  unclassified: "尚未分類",
};

/** A spreadsheet reads a cell that starts with one of these as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** Text for one cell: formula-guarded, then quoted if it needs to be. */
export function sheetCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return csvEscape(typeof value === "string" && FORMULA_START.test(text) ? `'${text}` : text);
}

export interface SheetEvent {
  id: string;
  startAt: Date;
  endAt: Date;
  cameraName: string;
  locationName: string | null;
  timezone: string;
  batchName: string | null;
  observations: { type: string; speciesName: string | null; count: number | null; comments: string | null }[];
  media: { originalFilename: string; type: string; note: string | null }[];
}

/** "2026-10-12 04:01:09": the camera's own wall clock; the time zone is a column of its own. */
const localTime = (d: Date, tz: string) => formatIsoWithOffset(d, tz).slice(0, 19).replace("T", " ");

/** "+08:00" of the zone at that moment. */
const offsetOf = (d: Date, tz: string) => {
  const iso = formatIsoWithOffset(d, tz);
  return iso.endsWith("Z") ? "+00:00" : iso.slice(19);
};

export function eventRow(projectName: string, e: SheetEvent): Record<SheetColumn, string | number> {
  const real = e.observations.filter((o) => o.type !== "unclassified");
  const types = [...new Set(real.map((o) => TYPE_LABEL[o.type] ?? o.type))];
  const summary = real.map((o) => {
    if (o.type !== "animal") return TYPE_LABEL[o.type] ?? o.type;
    return `${o.speciesName ?? "（物種未填）"}${o.count && o.count > 1 ? `×${o.count}` : ""}`;
  });
  const notes = [...real.map((o) => o.comments), ...e.media.map((m) => m.note)].filter((t): t is string => !!t && t.trim() !== "");
  const videos = e.media.filter((m) => m.type === "VIDEO").length;
  return {
    專案: projectName,
    事件編號: e.id,
    "布設（相機）": e.cameraName,
    地點: e.locationName ?? "",
    批次: e.batchName ?? "",
    開始時間: localTime(e.startAt, e.timezone),
    結束時間: localTime(e.endAt, e.timezone),
    時區: `${e.timezone} (UTC${offsetOf(e.startAt, e.timezone)})`,
    類型: types.length ? types.join("、") : "尚未分類",
    標記狀態: real.length ? "已標記" : "未標記",
    標記摘要: summary.join("；"),
    備註: notes.join("；"),
    檔案數: e.media.length,
    影片數: videos,
    照片數: e.media.length - videos,
    包含檔案: e.media.map((m) => m.originalFilename).join(", "),
  };
}

export const headerLine = () => `${SHEET_COLUMNS.map(sheetCell).join(",")}\r\n`;
export const rowLine = (row: Record<SheetColumn, string | number>) => `${SHEET_COLUMNS.map((c) => sheetCell(row[c])).join(",")}\r\n`;
