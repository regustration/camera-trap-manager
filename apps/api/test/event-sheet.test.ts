import { parseCsv } from "@ctm/core";
import { describe, expect, it } from "vitest";
import { BOM, SHEET_COLUMNS, eventRow, headerLine, rowLine, sheetCell, type SheetEvent } from "../src/event-sheet.ts";

const base: SheetEvent = {
  id: "e1",
  startAt: new Date("2026-10-11T20:01:09Z"), // 04:01:09 on the 12th in Taipei
  endAt: new Date("2026-10-11T20:01:50Z"),
  cameraName: "A01",
  locationName: "溪谷, 東側",
  timezone: "Asia/Taipei",
  batchName: "20261001-1012",
  observations: [],
  media: [
    { originalFilename: "CAM001.MP4", type: "VIDEO", note: null },
    { originalFilename: "CAM002.MP4", type: "VIDEO", note: null },
    { originalFilename: "CAM005.MP4", type: "VIDEO", note: null },
  ],
};
const parse = (rows: SheetEvent[]) => parseCsv(BOM + headerLine() + rows.map((r) => rowLine(eventRow("測試專案", r))).join(""));

describe("event record sheet (fictional sample)", () => {
  it("writes the camera's own clock with its zone, and lists the real file names", () => {
    const { columns, rows } = parse([base]);
    expect(columns).toEqual([...SHEET_COLUMNS]);
    expect(rows[0]).toMatchObject({
      專案: "測試專案",
      開始時間: "2026-10-12 04:01:09",
      結束時間: "2026-10-12 04:01:50",
      時區: "Asia/Taipei (UTC+08:00)",
      地點: "溪谷, 東側",
      標記狀態: "未標記",
      類型: "尚未分類",
      檔案數: "3",
      包含檔案: "CAM001.MP4, CAM002.MP4, CAM005.MP4",
    });
  });

  it("keeps untagged events and counts only real observations as tagged", () => {
    const only = parse([{ ...base, observations: [{ type: "unclassified", speciesName: null, count: null, comments: null }] }]).rows[0]!;
    expect(only.標記狀態).toBe("未標記");
    const tagged = parse([
      {
        ...base,
        observations: [
          { type: "animal", speciesName: "山羌", count: 2, comments: "帶著幼獸" },
          { type: "human", speciesName: null, count: null, comments: null },
        ],
      },
    ]).rows[0]!;
    expect(tagged).toMatchObject({ 標記狀態: "已標記", 類型: "動物、人", 標記摘要: "山羌×2；人", 備註: "帶著幼獸" });
  });

  it("survives commas, quotes, newlines and Chinese in every text field", () => {
    const nasty = '他說"好",\n然後離開';
    const r = parse([{ ...base, locationName: nasty, batchName: "批次,一", observations: [{ type: "animal", speciesName: "山羌", count: 1, comments: nasty }] }]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ 地點: nasty, 批次: "批次,一", 備註: nasty });
  });

  it("never lets a text cell run as a spreadsheet formula", () => {
    for (const evil of ["=1+1", "+SUM(A1)", "-2+3", "@cmd", "\t=x"]) expect(sheetCell(evil)).toBe(`'${evil}`);
    expect(sheetCell("正常 = 文字")).toBe("正常 = 文字");
    expect(sheetCell(-5)).toBe("-5"); // a real number is not text
    const r = parse([{ ...base, media: [{ originalFilename: "=cmd.MP4", type: "VIDEO", note: "=HYPERLINK(\"http://x\")" }] }]).rows[0]!;
    expect(r.包含檔案).toBe("'=cmd.MP4");
    expect(r.備註?.startsWith("'=")).toBe(true);
  });

  it("keeps duplicate names and mixed media as stored", () => {
    const r = parse([
      {
        ...base,
        media: [
          { originalFilename: "IMG_0001.JPG", type: "PHOTO", note: null },
          { originalFilename: "CAM001.MP4", type: "VIDEO", note: null },
          { originalFilename: "CAM001.MP4", type: "VIDEO", note: null },
        ],
      },
    ]).rows[0]!;
    expect(r).toMatchObject({ 檔案數: "3", 影片數: "2", 照片數: "1", 包含檔案: "IMG_0001.JPG, CAM001.MP4, CAM001.MP4" });
  });

  it("begins with the byte order mark Excel needs for UTF-8", () => {
    expect(BOM + headerLine()).toMatch(/^\uFEFF專案,/);
    expect(headerLine().endsWith("\r\n")).toBe(true);
  });
});
