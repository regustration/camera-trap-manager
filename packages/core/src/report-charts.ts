// Static SVG charts for the report. Pure strings: the web preview shows the very same SVG that is uploaded to Notion
// (Notion image blocks accept .svg), so what the person approves is what gets published.
import type { ProjectStats } from "./stats.ts";

const FONT = "'Noto Sans TC','Microsoft JhengHei','PingFang TC',sans-serif";
const INK = "#1f2933";
const MUTED = "#6b7785";
const BAR = "#2f7d5b";
const GRID = "#e3e8ee";

export const escapeXml = (s: string) =>
  s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);

/** Axis maximum and ticks (whole numbers). */
function scale(max: number): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 4, ticks: [0, 1, 2, 3, 4] };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, Math.ceil([1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag));
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  return { top, ticks };
}

const frame = (w: number, h: number, title: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}">` +
  `<rect width="${w}" height="${h}" fill="#ffffff"/>` +
  `<text x="24" y="32" font-size="18" font-weight="600" fill="${INK}">${escapeXml(title)}</text>${body}</svg>`;

/** Horizontal bars: independent detections of the most detected species. */
export function speciesChartSvg(stats: ProjectStats, limit = 10): string {
  const rows = stats.species.slice(0, limit);
  const w = 720;
  const left = 170;
  const right = 60;
  const rowH = 30;
  const top = 56;
  const h = top + Math.max(1, rows.length) * rowH + 24;
  if (!rows.length) return frame(w, 100, "各物種獨立偵測次數", `<text x="24" y="70" font-size="14" fill="${MUTED}">尚無已辨識的物種</text>`);
  const max = Math.max(...rows.map((r) => r.detections));
  const plot = w - left - right;
  let body = "";
  rows.forEach((r, i) => {
    const y = top + i * rowH;
    const len = max > 0 ? Math.max(2, Math.round((r.detections / max) * plot)) : 2;
    body +=
      `<text x="${left - 10}" y="${y + 18}" font-size="14" text-anchor="end" fill="${INK}">${escapeXml(r.name.slice(0, 12))}</text>` +
      `<rect x="${left}" y="${y + 4}" width="${len}" height="20" rx="3" fill="${BAR}"/>` +
      `<text x="${left + len + 8}" y="${y + 19}" font-size="13" fill="${MUTED}">${r.detections}</text>`;
  });
  return frame(w, h, "各物種獨立偵測次數", body);
}

/** Vertical bars: independent detections per month. */
export function monthlyChartSvg(stats: ProjectStats): string {
  const w = 720;
  const h = 300;
  const l = 52;
  const r = 20;
  const t = 56;
  const b = 44;
  const data = stats.monthly;
  if (!data.length) return frame(w, 100, "每月獨立偵測次數", `<text x="24" y="70" font-size="14" fill="${MUTED}">尚無偵測資料</text>`);
  const { top, ticks } = scale(Math.max(...data.map((d) => d.detections)));
  const ph = h - t - b;
  const pw = w - l - r;
  const slot = pw / data.length;
  const bw = Math.min(40, slot * 0.7);
  const y = (v: number) => t + ph - (v / top) * ph;
  let body = "";
  for (const tk of ticks) {
    body +=
      `<line x1="${l}" x2="${w - r}" y1="${y(tk)}" y2="${y(tk)}" stroke="${GRID}"/>` +
      `<text x="${l - 8}" y="${y(tk) + 4}" font-size="12" text-anchor="end" fill="${MUTED}">${tk}</text>`;
  }
  // Show about 12 month labels at most.
  const every = Math.ceil(data.length / 12);
  data.forEach((d, i) => {
    const cx = l + slot * i + slot / 2;
    const bh = ph - (y(d.detections) - t);
    body += `<rect x="${cx - bw / 2}" y="${y(d.detections)}" width="${bw}" height="${Math.max(d.detections > 0 ? 1 : 0, bh)}" rx="2" fill="${BAR}"/>`;
    if (i % every === 0) body += `<text x="${cx}" y="${h - b + 20}" font-size="12" text-anchor="middle" fill="${MUTED}">${escapeXml(d.month.replace("-", "/"))}</text>`;
  });
  return frame(w, h, "每月獨立偵測次數", body);
}

/** Vertical bars: independent detections by local hour of day. */
export function hourlyChartSvg(stats: ProjectStats): string {
  const w = 720;
  const h = 280;
  const l = 52;
  const r = 20;
  const t = 56;
  const b = 40;
  const { top, ticks } = scale(Math.max(...stats.hourly, 0));
  const ph = h - t - b;
  const slot = (w - l - r) / 24;
  const y = (v: number) => t + ph - (v / top) * ph;
  let body = "";
  for (const tk of ticks) {
    body +=
      `<line x1="${l}" x2="${w - r}" y1="${y(tk)}" y2="${y(tk)}" stroke="${GRID}"/>` +
      `<text x="${l - 8}" y="${y(tk) + 4}" font-size="12" text-anchor="end" fill="${MUTED}">${tk}</text>`;
  }
  stats.hourly.forEach((v, i) => {
    const cx = l + slot * i + slot / 2;
    body += `<rect x="${cx - slot * 0.35}" y="${y(v)}" width="${slot * 0.7}" height="${Math.max(v > 0 ? 1 : 0, t + ph - y(v))}" rx="2" fill="${BAR}"/>`;
    if (i % 3 === 0) body += `<text x="${cx}" y="${h - b + 18}" font-size="12" text-anchor="middle" fill="${MUTED}">${String(i).padStart(2, "0")}</text>`;
  });
  return frame(w, h, "各時段獨立偵測次數（當地時間）", body);
}

export interface ReportChart {
  key: "species" | "monthly" | "hourly";
  caption: string;
  svg: string;
}

export function reportCharts(stats: ProjectStats): ReportChart[] {
  return [
    { key: "species", caption: "各物種獨立偵測次數", svg: speciesChartSvg(stats) },
    { key: "monthly", caption: "每月獨立偵測次數", svg: monthlyChartSvg(stats) },
    { key: "hourly", caption: "各時段獨立偵測次數", svg: hourlyChartSvg(stats) },
  ];
}
