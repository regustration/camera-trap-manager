// Static SVG charts for the report. Pure strings: the web preview shows the very same SVG that the report website draws
// so what the person previews is what readers get.
//
// Every chart is a card: title + one-line subtitle (what the numbers mean), labelled axes with units, light grid,
// value labels on the bars, the highest bar in an accent colour, and a footer with the counting rule.
import { siteName } from "./site.ts";
import { BADGE_LEGEND, BADGE_SIZE, type SpeciesMarked, badgeShape, bySpeciesGroup, speciesBadges } from "./species-marks.ts";
import { type AbundanceMetric, METRIC_LABEL, type ProjectStats, abundance } from "./stats.ts";

const FONT = "'Noto Sans TC','Microsoft JhengHei','PingFang TC',sans-serif";
const INK = "#1f2933";
const MUTED = "#6b7785";
const GRID = "#e6ebf0";
const AXIS = "#b8c2cc";
const BAR_TOP = "#3f9c74";
const BAR_BOTTOM = "#2a6f52";
const ACCENT_TOP = "#f4a340";
const ACCENT_BOTTOM = "#d9822b";
// Not pure white: themedChartSvg tells the card background from the white text and markers by its exact value.
const CARD_BG = "#fefefe";
const PROTECTED_INK = "#8a5a00";
const ALIEN_INK = "#a3306f";
const HEAD_BG = "#f3f8f5";

const FULL_WIDTH = 760;
/** Width of the drawing being made, in SVG units. A page narrower than the full width draws at its own size, 1 unit = 1px. */
let W = FULL_WIDTH;
/** How much of the drawing is visible at once: a chart wider than this scrolls sideways, so running text wraps here. */
let VISIBLE = FULL_WIDTH;
/** A page that frames the chart itself asks for no card outline and no rounded corners of its own. */
let FLAT = false;
const compact = () => VISIBLE < 560;

/** Draws a chart that needs at least `width` units, whatever the page; the next chart starts from the page width again. */
function atLeast(width: number, draw: () => string): string {
  const before = W;
  W = Math.max(W, width);
  try {
    return draw();
  } finally {
    W = before;
  }
}

/** Draws for a page `width` px wide (the full-width drawing when omitted or wider). Charts are built synchronously. */
export function drawAt<T>(width: number | undefined, draw: () => T, options: { flat?: boolean } = {}): T {
  FLAT = options.flat === true;
  W = VISIBLE = width === undefined || width >= FULL_WIDTH ? FULL_WIDTH : Math.max(300, Math.round(width));
  try {
    return draw();
  } finally {
    W = VISIBLE = FULL_WIDTH;
    FLAT = false;
  }
}

export const escapeXml = (s: string) =>
  s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);

/**
 * Hover text of a mark, as a data-tip attribute (lines separated by a line feed; the first line is the heading). The
 * report viewer shows it in a tooltip; anywhere else the attribute does nothing.
 */
const tip = (...lines: Array<string | number>) => ` data-tip="${escapeXml(lines.join("\n")).replace(/\n/g, "&#10;")}"`;
/** An invisible rectangle over a mark (or a whole row or column), so it is easy to point at. */
const hit = (x: number, y: number, w: number, h: number, t: string) =>
  `<rect x="${num(x)}" y="${num(y)}" width="${num(Math.max(1, w))}" height="${num(h)}" fill="transparent"${t}/>`;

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

const num = (n: number) => Math.round(n * 100) / 100;

const textWidth = (s: string, fontSize: number) => [...s].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e80 ? 1 : 0.58) * fontSize, 0);

/** Breaks a line of running text to fit `room`, preferably after punctuation. */
function wrap(text: string, fontSize: number, room: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (textWidth(rest, fontSize) > room) {
    let n = 1;
    while (textWidth(rest.slice(0, n + 1), fontSize) <= room) n++;
    const at = Math.max(...["，", "；", "。", "（", " "].map((c) => rest.lastIndexOf(c, n - 1) + (c === "（" ? 0 : 1)));
    if (at > n / 2) n = at;
    out.push(rest.slice(0, n).trimEnd());
    rest = rest.slice(n).trimStart();
  }
  return [...out, rest];
}

/** Left margin that just fits the widest row label (CJK ≈ 1 em, Latin ≈ 0.58 em) plus the card padding and a gap to the axis. */
function labelMargin(labels: readonly string[], fontSize: number, min = 80): number {
  const widest = Math.max(0, ...labels.map((s) => textWidth(s, fontSize)));
  return Math.max(min, Math.ceil(widest) + 34);
}

/** Vertical gradients used by the bars; ids are per chart so several inline SVGs on one page do not clash. */
const defs = (id: string) =>
  `<defs>` +
  `<linearGradient id="${id}-bar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${BAR_TOP}"/><stop offset="1" stop-color="${BAR_BOTTOM}"/></linearGradient>` +
  `<linearGradient id="${id}-hot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ACCENT_TOP}"/><stop offset="1" stop-color="${ACCENT_BOTTOM}"/></linearGradient>` +
  `<linearGradient id="${id}-barh" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${BAR_BOTTOM}"/><stop offset="1" stop-color="${BAR_TOP}"/></linearGradient>` +
  `<linearGradient id="${id}-hith" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${ACCENT_BOTTOM}"/><stop offset="1" stop-color="${ACCENT_TOP}"/></linearGradient>` +
  `</defs>`;

/** Card with a tinted header (title + subtitle) and a footer note. On a narrow page both notes take more lines. */
function frame(id: string, h: number, title: string, subtitle: string, body: string, footer = ""): string {
  const subs = wrap(subtitle, 12.5, VISIBLE - 48);
  const feet = footer ? wrap(footer, 11.5, VISIBLE - 40) : [];
  const down = (subs.length - 1) * 17;
  const height = h + down + Math.max(0, feet.length - 1) * 16;
  const lines = (list: string[], y: number, step: number, attrs: string) =>
    list.map((line, i) => `<text x="24" y="${y + i * step}" ${attrs} fill="${MUTED}">${escapeXml(line)}</text>`).join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" data-down="${down}" font-family="${FONT}" role="img" aria-label="${escapeXml(title)}">` +
    defs(id) +
    (FLAT
      ? `<rect width="${W}" height="${height}" fill="${CARD_BG}"/><rect width="${W}" height="${64 + down}" fill="${HEAD_BG}"/>`
      : `<rect x="0.5" y="0.5" width="${W - 1}" height="${height - 1}" rx="12" fill="${CARD_BG}" stroke="${GRID}"/>` +
        `<path d="M0.5 12.5a12 12 0 0 1 12-12h${W - 25}a12 12 0 0 1 12 12V${64 + down}H0.5z" fill="${HEAD_BG}"/>`) +
    `<rect x="0" y="22" width="5" height="26" rx="2.5" fill="${BAR_TOP}"/>` +
    `<text x="24" y="30" font-size="18" font-weight="700" fill="${INK}">${escapeXml(title)}</text>` +
    lines(subs, 52, 17, `font-size="12.5"`) +
    (down ? `<g transform="translate(0 ${down})">${body}</g>` : body) +
    lines(feet, height - 14 - (feet.length - 1) * 16, 16, `font-size="11.5"`) +
    `</svg>`
  );
}

/**
 * Marks the part of a chart that a page keeps in view while the rest scrolls sideways: the row names, `left` units wide,
 * between `top` and `bottom` of the body.
 */
const stick = (svg: string, left: number, top: number, bottom: number) =>
  svg.replace(/ data-down="(\d+)"/, (_, down) => ` data-stick="${left} ${top + Number(down)} ${bottom + Number(down)} ${VISIBLE}"`);

const empty = (id: string, title: string, subtitle: string, msg: string) =>
  frame(id, 150, title, subtitle, `<text x="${W / 2}" y="108" font-size="14" text-anchor="middle" fill="${MUTED}">${escapeXml(msg)}</text>`);

const rule = (stats: ProjectStats) => `獨立偵測：同點位同物種 ${stats.independenceMin} 分鐘內合併計為 1 次`;

// ---------------------------------------------------------------- species badges and group headings

/** Room the badges of one species take next to its name. */
const badgesWidth = (s: SpeciesMarked) => speciesBadges(s).length * (BADGE_SIZE + 3);

/** Outlined badges in a row starting at x, centred on cy. */
function badges(s: SpeciesMarked, x: number, cy: number): string {
  let out = "";
  for (const b of speciesBadges(s)) {
    const color = b.kind === "alien" ? ALIEN_INK : PROTECTED_INK;
    out += `<g${tip(b.title)}>${badgeShape(b, num(x), num(cy - BADGE_SIZE / 2), color)}</g>`;
    x += BADGE_SIZE + 3;
  }
  return out;
}

const HEAD = 24; // a group heading
const groupHeading = (y: number, text: string, color: string = MUTED) =>
  `<text x="24" y="${y + 15}" font-size="12" font-weight="700" fill="${color}">${escapeXml(text)}</text>` +
  `<line x1="24" x2="${W - 24}" y1="${y + 20}" y2="${y + 20}" stroke="${color}" stroke-opacity="0.35"/>`;
const legendText = (y: number) => `<text x="24" y="${y}" font-size="11.5" fill="${MUTED}">${BADGE_LEGEND}</text>`;

/** Axis title helpers. */
const xTitle = (cx: number, y: number, text: string) =>
  `<text x="${cx}" y="${y}" font-size="12.5" font-weight="600" text-anchor="middle" fill="${INK}">${escapeXml(text)}</text>`;
const yTitle = (cx: number, cy: number, text: string) =>
  `<text transform="translate(${cx} ${cy}) rotate(-90)" font-size="12.5" font-weight="600" text-anchor="middle" fill="${INK}">${escapeXml(text)}</text>`;

/** Overview tiles: the headline numbers of the survey. */
export function overviewChartSvg(stats: ProjectStats, metric: AbundanceMetric = "RAI"): string {
  const s = stats.summary;
  const tiles: Array<{ label: string; value: string; unit: string }> = [
    { label: "相機點位", value: String(s.deployments), unit: "個" },
    { label: "調查努力量", value: s.cameraDays.toLocaleString("en-US"), unit: "台日" },
    { label: "獨立偵測", value: s.detections.toLocaleString("en-US"), unit: "次" },
    { label: "辨識物種", value: String(s.speciesCount), unit: "種" },
    { label: `相對豐度 ${METRIC_LABEL[metric].short}`, value: String(abundance(metric, s.detections, s.cameraDays) ?? "—"), unit: METRIC_LABEL[metric].unit.replace("/", " / ") },
    { label: "影像檔案", value: s.files.toLocaleString("en-US"), unit: "個" },
  ];
  const cols = compact() ? 2 : 3;
  const gap = compact() ? 10 : 14;
  const pad = compact() ? 14 : 24;
  const tw = (W - pad * 2 - gap * (cols - 1)) / cols;
  const th = compact() ? 92 : 82; // a narrow tile puts the unit under the number
  const top = 80;
  let body = "";
  tiles.forEach((t, i) => {
    const x = pad + (i % cols) * (tw + gap);
    const y = top + Math.floor(i / cols) * (th + gap);
    body +=
      `<rect x="${num(x)}" y="${y}" width="${num(tw)}" height="${th}" rx="10" fill="#f7faf8" stroke="${GRID}"/>` +
      `<rect x="${num(x)}" y="${y + 14}" width="4" height="${th - 28}" rx="2" fill="${i === 4 ? ACCENT_TOP : BAR_TOP}"/>` +
      `<text x="${num(x + 18)}" y="${y + 26}" font-size="12.5" fill="${MUTED}">${escapeXml(t.label)}</text>` +
      `<text x="${num(x + 18)}" y="${y + 58}" font-size="26" font-weight="700" fill="${INK}">${escapeXml(t.value)}${compact() ? "" : `<tspan font-size="12" font-weight="400" fill="${MUTED}" dx="6">${escapeXml(t.unit)}</tspan>`}</text>` +
      (compact() ? `<text x="${num(x + 18)}" y="${y + 78}" font-size="12" fill="${MUTED}">${escapeXml(t.unit)}</text>` : "");
  });
  const lines = Math.ceil(tiles.length / cols);
  const h = top + lines * th + (lines - 1) * gap + 44;
  return frame("overview", h, "調查概況", "整個調查期間的重點數字", body, rule(stats));
}

/** Horizontal bars: independent detections of the most detected species. */
export function speciesChartSvg(stats: ProjectStats, limit = Number.POSITIVE_INFINITY, metric: AbundanceMetric = "RAI"): string {
  const title = "各物種獨立偵測次數";
  const rows = stats.species.slice(0, limit);
  const sub = `長條越長代表越常被拍到，數字後為 ${METRIC_LABEL[metric].short}（${METRIC_LABEL[metric].unit}）`;
  if (!rows.length) return empty("species", title, sub, "尚無已辨識的物種");
  const left = labelMargin(rows.map((r) => r.name.slice(0, 10)), 13.5) + Math.max(0, ...rows.map(badgesWidth));
  const right = compact() ? 62 : 150; // room for "320  ·  RAI 51.2" after the longest bar; narrow pages leave the index to the tooltip
  const top = 80;
  const rowH = 30;
  const axisH = 52;
  const plotW = W - left - right;
  const sections = bySpeciesGroup(rows);
  const headings = sections.filter((g) => g.label).length;
  const marked = rows.some((r) => speciesBadges(r).length > 0);
  const plotBottom = top + rows.length * rowH + headings * HEAD;
  const h = plotBottom + axisH + 30 + (marked ? 18 : 0);
  const max = Math.max(...rows.map((r) => r.detections));
  const { top: axisMax, ticks } = scale(max);
  const x = (v: number) => left + (v / axisMax) * plotW;
  let body = "";
  for (const tk of ticks) {
    body +=
      `<line x1="${num(x(tk))}" x2="${num(x(tk))}" y1="${top - 4}" y2="${plotBottom}" stroke="${GRID}"/>` +
      `<text x="${num(x(tk))}" y="${plotBottom + 18}" font-size="12" text-anchor="middle" fill="${MUTED}">${tk}</text>`;
  }
  body += `<line x1="${left}" x2="${left}" y1="${top - 4}" y2="${plotBottom}" stroke="${AXIS}"/>`;
  let y = top;
  let hotDone = false;
  const bar = (r: (typeof rows)[number]) => {
    const len = Math.max(2, Math.round(x(r.detections) - left));
    const hot = !hotDone && r.detections === max;
    if (hot) hotDone = true;
    const bw = badgesWidth(r);
    body +=
      `<text x="${left - 10 - bw}" y="${y + 19}" font-size="13.5" text-anchor="end" fill="${INK}">${escapeXml(r.name.slice(0, 10))}</text>` +
      `<rect x="${left}" y="${y + 5}" width="${len}" height="20" rx="4" fill="url(#species-${hot ? "hith" : "barh"})"/>` +
      `<text x="${left + len + 8}" y="${y + 20}" font-size="13" font-weight="600" fill="${INK}">${r.detections} 次${compact() ? "" : `<tspan font-weight="400" fill="${MUTED}" font-size="12" dx="14">${METRIC_LABEL[metric].short} ${abundance(metric, r.detections, stats.summary.cameraDays) ?? "—"}</tspan>`}</text>` +
      hit(24, y, W - 48, rowH, tip(r.name, `獨立偵測 ${r.detections} 次`, `${METRIC_LABEL[metric].short} ${abundance(metric, r.detections, stats.summary.cameraDays) ?? "—"}（${METRIC_LABEL[metric].unit}）`, `出現於 ${r.deployments} 個點位`)) +
      badges(r, left - 7 - bw, y + 15);
    y += rowH;
  };
  for (const section of sections) {
    if (section.label) {
      body += groupHeading(y, section.label);
      y += HEAD;
    }
    section.rows.forEach(bar);
  }
  body += xTitle(left + plotW / 2, plotBottom + 42, "獨立偵測次數（次）");
  if (marked) body += legendText(h - 32);
  return frame("species", h, title, sub, body, rule(stats));
}

/** Plot margins of the column and line charts, and how many labels of `width` px fit under them. */
const margins = () => (compact() ? { l: 46, r: 30, yt: 14 } : { l: 66, r: 24, yt: 20 });
const step = (count: number, plot: number, width: number) => Math.ceil(count / Math.max(2, Math.min(12, Math.floor(plot / width))));

/** Vertical bars: independent detections per month. */
export function monthlyChartSvg(stats: ProjectStats): string {
  const title = "每月獨立偵測次數";
  const sub = "各月份全部物種的獨立偵測合計，可看出季節變化";
  const data = stats.monthly;
  if (!data.length) return empty("monthly", title, sub, "尚無偵測資料");
  const h = 360;
  const { l, r, yt } = margins();
  const t = 90;
  const b = 78;
  const { top, ticks } = scale(Math.max(...data.map((d) => d.detections)));
  const ph = h - t - b;
  const pw = W - l - r;
  const slot = pw / data.length;
  const bw = Math.min(40, slot * 0.7);
  const y = (v: number) => t + ph - (v / top) * ph;
  const peak = Math.max(...data.map((d) => d.detections));
  let body = "";
  for (const tk of ticks) {
    body +=
      `<line x1="${l}" x2="${W - r}" y1="${num(y(tk))}" y2="${num(y(tk))}" stroke="${tk === 0 ? AXIS : GRID}"/>` +
      `<text x="${l - 8}" y="${num(y(tk) + 4)}" font-size="12" text-anchor="end" fill="${MUTED}">${tk}</text>`;
  }
  const every = step(data.length, pw, 54);
  let peakDone = false;
  data.forEach((d, i) => {
    const cx = l + slot * i + slot / 2;
    const bh = Math.max(d.detections > 0 ? 1 : 0, t + ph - y(d.detections));
    const hot = d.detections === peak && peak > 0 && !peakDone;
    if (hot) peakDone = true;
    body += `<rect x="${num(cx - bw / 2)}" y="${num(t + ph - bh)}" width="${num(bw)}" height="${num(bh)}" rx="3" fill="url(#monthly-${hot ? "hot" : "bar"})"/>`;
    body += hit(l + slot * i, t, slot, ph, tip(d.month.replace("-", "/"), `獨立偵測 ${d.detections} 次`));
    if (d.detections > 0 && ((data.length <= 14 && slot >= 22) || hot)) {
      body += `<text x="${num(cx)}" y="${num(t + ph - bh - 6)}" font-size="11.5" font-weight="600" text-anchor="middle" fill="${INK}">${d.detections}</text>`;
    }
    if (i % every === 0) body += `<text x="${num(cx)}" y="${h - b + 18}" font-size="12" text-anchor="middle" fill="${MUTED}">${escapeXml(d.month.replace("-", "/"))}</text>`;
  });
  body += xTitle(l + pw / 2, h - b + 44, "月份（年/月）") + yTitle(yt, t + ph / 2, "獨立偵測次數（次）");
  return frame("monthly", h, title, sub, body, rule(stats));
}

/** The same monthly totals as a line. */
export function monthlyLineSvg(stats: ProjectStats): string {
  const title = "每月獨立偵測次數";
  const sub = "各月份的獨立偵測合計，可看出季節變化";
  const data = stats.monthly;
  if (!data.length) return empty("monthly", title, sub, "尚無偵測資料");
  const h = 360;
  const { l, r, yt } = margins();
  const t = 90;
  const b = 78;
  const ph = h - t - b;
  const pw = W - l - r;
  const { top, ticks } = scale(Math.max(...data.map((d) => d.detections)));
  const x = (i: number) => l + (data.length === 1 ? pw / 2 : (i / (data.length - 1)) * pw);
  const y = (v: number) => t + ph - (v / top) * ph;
  let body = "";
  for (const tk of ticks) {
    body +=
      `<line x1="${l}" x2="${W - r}" y1="${num(y(tk))}" y2="${num(y(tk))}" stroke="${tk === 0 ? AXIS : GRID}"/>` +
      `<text x="${l - 8}" y="${num(y(tk) + 4)}" font-size="12" text-anchor="end" fill="${MUTED}">${tk}</text>`;
  }
  const every = step(data.length, pw, 54);
  body += `<polyline points="${data.map((d, i) => `${num(x(i))},${num(y(d.detections))}`).join(" ")}" fill="none" stroke="${BAR_BOTTOM}" stroke-width="2.5" stroke-linejoin="round"/>`;
  data.forEach((d, i) => {
    body += `<circle cx="${num(x(i))}" cy="${num(y(d.detections))}" r="3.5" fill="#ffffff" stroke="${BAR_BOTTOM}" stroke-width="2"/>`;
    body += `<circle cx="${num(x(i))}" cy="${num(y(d.detections))}" r="12" fill="transparent"${tip(d.month.replace("-", "/"), `獨立偵測 ${d.detections} 次`)}/>`;
    if (i % every === 0) body += `<text x="${num(x(i))}" y="${h - b + 18}" font-size="12" text-anchor="middle" fill="${MUTED}">${escapeXml(d.month.replace("-", "/"))}</text>`;
  });
  body += xTitle(l + pw / 2, h - b + 44, "月份（年/月）") + yTitle(yt, t + ph / 2, "獨立偵測次數（次）");
  return frame("monthly", h, title, sub, body, rule(stats));
}

/** The column of totals beside a heat map: its heading and the numbers end at the same x. */
const TOTAL_END = 56; // from the plot's right edge: clear of the "24" on the scale, plus three characters of 12px
const totalHead = (plotRight: number, y: number) => `<text data-scale x="${num(plotRight + TOTAL_END)}" y="${y}" font-size="12" text-anchor="end" fill="${MUTED}">總次數</text>`;
const totalCell = (plotRight: number, y: number, n: number) => `<text x="${num(plotRight + TOTAL_END)}" y="${y}" font-size="12" text-anchor="end" font-weight="700" fill="${ACCENT_BOTTOM}">${n}</text>`;

/** Heatmap of species against months or camera sites; values[row][column] are independent detections. */
export function gridHeatSvg(stats: ProjectStats, rows: ProjectStats["species"], columns: readonly string[], values: readonly number[][], axis: string): string {
  return atLeast(compact() && rows.length ? Math.max(520, 150 + columns.length * 34) : 0, () => gridHeat(stats, rows, columns, values, axis));
}

function gridHeat(stats: ProjectStats, rows: ProjectStats["species"], columns: readonly string[], values: readonly number[][], axis: string): string {
  const title = "各物種出現分布";
  const sub = `各物種在不同${axis.replace(/（.*/, "")}的獨立偵測次數；顏色深淺以各物種自己的最大值為準`;
  if (!rows.length || !columns.length) return empty("hourly", title, sub, "尚無偵測資料");
  const left = labelMargin(rows.map((r) => r.name.slice(0, 10)), 13.5) + Math.max(0, ...rows.map(badgesWidth));
  const right = compact() ? 62 : 96;
  const slant = columns.length > 6 || columns.some((c) => textWidth(c.slice(0, 8), 11.5) > (W - left - right) / columns.length - 2);
  const sections = bySpeciesGroup(rows.map((r, i) => ({ ...r, i })));
  const headed = !slant && !!sections[0]?.label; // slanted names do not fit in a heading row
  const top = slant ? 150 : headed ? 70 : 100;
  const rowH = 30;
  const cw = (W - left - right) / columns.length;
  const plotBottom = top + rows.length * rowH + sections.filter((g) => g.label).length * HEAD;
  const marked = rows.some((r) => speciesBadges(r).length > 0);
  const h = plotBottom + 30 + 28 + (marked ? 18 : 0);
  let body = "";
  const names = (baseline: number) => {
    columns.forEach((c, i) => {
      const cx = num(left + cw * (i + 0.5));
      const at = slant ? `text-anchor="start" transform="rotate(-45 ${cx} ${baseline})"` : `text-anchor="middle"`;
      body += `<text x="${cx}" y="${baseline}" font-size="11.5" ${at} fill="${MUTED}">${escapeXml(c.slice(0, 8))}</text>`;
    });
  };
  if (!headed) {
    names(top - 8);
    body += totalHead(W - right, top - 8);
  }
  let y = top;
  for (const section of sections) {
    if (section.label) {
      body += groupHeading(y, section.label);
      if (headed) {
        names(y + 15);
        body += totalHead(W - right, y + 15);
      }
      y += HEAD;
    }
    for (const r of section.rows) {
      const bw = badgesWidth(r);
      const cells = values[r.i]!;
      const max = Math.max(1, ...cells);
      body += `<text x="${left - 10 - bw}" y="${y + 19}" font-size="13.5" text-anchor="end" fill="${INK}">${escapeXml(r.name.slice(0, 10))}</text>` + badges(r, left - 7 - bw, y + 15);
      cells.forEach((v, i) => {
        const t = v / max;
        const fill = v === 0 ? "#f1f4f6" : `rgb(${Math.round(222 - t * 180)},${Math.round(240 - t * 128)},${Math.round(230 - t * 148)})`;
        body += `<rect x="${num(left + cw * i + 1)}" y="${y + 2}" width="${num(Math.max(1, cw - 2))}" height="${rowH - 4}" rx="3" fill="${fill}"${tip(r.name, columns[i]!, `獨立偵測 ${v} 次`)}/>`;
      });
      body += totalCell(W - right, y + 19, cells.reduce((a, c) => a + c, 0));
      y += rowH;
    }
  }
  if (marked) body += legendText(h - 32);
  return stick(frame("hourly", h, title, sub, body, rule(stats)), left, 64, plotBottom);
}

/** Heatmap: when each species is active (rows = species, columns = local hour of day). */
export function hourlyChartSvg(stats: ProjectStats, limit = 8): string {
  // 24 hours need room; a narrow page scrolls them past the names
  const seen = stats.species.some((s) => s.hourly.some((v) => v > 0));
  return atLeast(compact() && seen ? 540 : 0, () => hourlyHeat(stats, limit));
}

function hourlyHeat(stats: ProjectStats, limit: number): string {
  const title = "各物種出沒時段";
  const sub = "各物種在一天中不同時段的獨立偵測次數；顏色越深，代表該物種越常在該時段出現";
  // Native animals first (the most detected `limit` of them), then every alien species as a group of its own.
  const seen = stats.species.filter((s) => s.hourly.length === 24 && s.hourly.some((v) => v > 0));
  const natives = seen.filter((s) => s.alien !== true).slice(0, limit);
  const aliens = seen.filter((s) => s.alien === true);
  const rows = [...natives, ...aliens];
  if (!rows.length) return empty("hourly", title, sub, "尚無偵測資料");
  // By class when the statistics know it; older ones keep the native / alien split.
  const sections = rows.some((r) => r.group)
    ? bySpeciesGroup(rows)
    : [
        { label: null, rows: natives },
        { label: natives.length ? "外來種" : null, rows: aliens },
      ].filter((g) => g.rows.length > 0);
  const marked = rows.some((r) => speciesBadges(r).length > 0);
  const left = labelMargin(rows.map((r) => r.name.slice(0, 10)), 13.5) + Math.max(0, ...rows.map(badgesWidth));
  const right = compact() ? 62 : 96;
  // With group headings the clock scale shares each heading's row; without them it stands once above the grid.
  const headed = !!sections[0]?.label;
  const top = headed ? 70 : 96;
  const rowH = 30;
  const cw = (W - left - right) / 24;
  const plotBottom = top + rows.length * rowH + sections.filter((g) => g.label).length * HEAD;
  const h = plotBottom + 40 + 30 + 28 + (marked ? 18 : 0);
  let body = "";
  // Labels sit on the cell EDGES (the clock time the hour starts), with a tick: "03" is the line between 02:59 and 03:00,
  // so the cell right of it is 03:00-04:00. A label centred on the cell would read like the middle of the hour.
  const clock = (textY: number, tickY: number) => {
    for (let i = 0; i <= 24; i += 3) {
      const x = num(left + cw * i);
      body +=
        `<line x1="${x}" x2="${x}" y1="${tickY}" y2="${tickY + 4}" stroke="${AXIS}"/>` +
        `<text data-scale x="${x}" y="${textY}" font-size="12" text-anchor="middle" fill="${MUTED}">${String(i).padStart(2, "0")}</text>`;
    }
  };
  if (!headed) {
    clock(top - 9, top - 5);
    body += totalHead(W - right, top - 9);
  }
  let y = top;
  const heat = (r: (typeof rows)[number]) => {
    const isAlien = r.alien === true;
    const bw = badgesWidth(r);
    const max = Math.max(...r.hourly);
    const total = r.hourly.reduce((a, b) => a + b, 0);
    body += `<text x="${left - 10 - bw}" y="${y + 19}" font-size="13.5" text-anchor="end" fill="${isAlien ? ALIEN_INK : INK}">${escapeXml(r.name.slice(0, 10))}</text>` + badges(r, left - 7 - bw, y + 15);
    r.hourly.forEach((v, i) => {
      const x = left + cw * i;
      // Per-species scale: the pattern of a rare species stays readable next to a common one.
      const t = v / max;
      const fill = v === 0 ? "#f1f4f6" : `rgb(${Math.round(222 - t * 180)},${Math.round(240 - t * 128)},${Math.round(230 - t * 148)})`;
      const hh = (n: number) => String(n % 24).padStart(2, "0");
      body += `<rect x="${num(x + 1)}" y="${y + 2}" width="${num(cw - 2)}" height="${rowH - 4}" rx="3" fill="${fill}"${tip(r.name, `${hh(i)}:00–${hh(i + 1)}:00`, `獨立偵測 ${v} 次`)}/>`;
    });
    // Shades show when; the total says how much data the pattern rests on.
    body += totalCell(W - right, y + 19, total);
    y += rowH;
  };
  for (const section of sections) {
    if (section.label) {
      body += groupHeading(y, section.label, section.label === "外來種" ? ALIEN_INK : MUTED);
      clock(y + 15, y + 20);
      body += totalHead(W - right, y + 15);
      y += HEAD;
    }
    const from = y;
    section.rows.forEach(heat);
    body += `<line x1="${left}" x2="${left}" y1="${from}" y2="${y}" stroke="${AXIS}"/>`;
  }
  if (marked) body += legendText(h - 32);
  body += xTitle(compact() ? (left + VISIBLE) / 2 : left + (cw * 24) / 2, plotBottom + 24, "一天中的時刻（時，當地時間）");
  const svg = frame("hourly", h, title, sub, body, `${rule(stats)}；右側為各物種的獨立偵測總次數，顏色深淺以各物種自己的最大值為準`);
  return stick(svg, left, 64, plotBottom);
}

const SERIES = ["#2f7d5b", "#e08a2b", "#3b6fb6", "#8a5bb5", "#c4475a"];
const metricTitle = (m: AbundanceMetric) => `${METRIC_LABEL[m].short}（${METRIC_LABEL[m].unit}）`;
const day10 = (d: Date | string) => new Date(d).toISOString().slice(0, 10).replace(/-/g, "/");

/** Horizontal bars: abundance index of every camera site, highest first. */
export function deploymentChartSvg(stats: ProjectStats, metric: AbundanceMetric = "RAI", limit = 12): string {
  const title = "各相機點位比較";
  const rows = stats.deployments
    .map((d) => ({ d, v: abundance(metric, d.detections, d.cameraDays) }))
    .sort((a, b) => (b.v ?? -1) - (a.v ?? -1) || siteName(a.d).localeCompare(siteName(b.d)))
    .slice(0, limit);
  const sub = `各點位的 ${METRIC_LABEL[metric].short}（已除以各自的調查努力量，可直接比較）；右側為物種數與台日`;
  if (!rows.length) return empty("deployments", title, sub, "尚無相機點位");
  const stacked = compact(); // the name gets a line of its own above the bar
  const left = stacked ? 24 : labelMargin(rows.map(({ d }) => siteName(d).slice(0, 14)), 13);
  const right = stacked ? 56 : 130;
  const top = 80;
  const rowH = stacked ? 46 : 30;
  const plotW = W - left - right;
  const max = Math.max(0, ...rows.map((r) => r.v ?? 0));
  const { top: axisMax, ticks } = scale(max);
  const x = (v: number) => left + (v / axisMax) * plotW;
  const plotBottom = top + rows.length * rowH;
  const h = plotBottom + 52 + 30;
  let body = "";
  for (const tk of ticks) {
    body +=
      `<line x1="${num(x(tk))}" x2="${num(x(tk))}" y1="${top - 4}" y2="${plotBottom}" stroke="${GRID}"/>` +
      `<text x="${num(x(tk))}" y="${plotBottom + 18}" font-size="12" text-anchor="middle" fill="${MUTED}">${tk}</text>`;
  }
  body += `<line x1="${left}" x2="${left}" y1="${top - 4}" y2="${plotBottom}" stroke="${AXIS}"/>`;
  rows.forEach(({ d, v }, i) => {
    const y = top + i * rowH;
    const barY = stacked ? y + 22 : y + 5;
    const len = v === null ? 0 : Math.max(2, Math.round(x(v) - left));
    body +=
      (stacked
        ? `<text x="${left}" y="${y + 17}" font-size="13" fill="${INK}">${escapeXml(siteName(d).slice(0, 14))}</text>`
        : `<text x="${left - 10}" y="${y + 19}" font-size="13" text-anchor="end" fill="${INK}">${escapeXml(siteName(d).slice(0, 14))}</text>`) +
      `<rect x="${left}" y="${barY}" width="${len}" height="20" rx="4" fill="url(#deployments-${i === 0 ? "hith" : "barh"})"/>` +
      `<text x="${left + len + 8}" y="${barY + 15}" font-size="13" font-weight="600" fill="${INK}">${v === null ? "—" : v}</text>` +
      (stacked
        ? `<text x="${W - 14}" y="${y + 17}" font-size="11.5" text-anchor="end" fill="${MUTED}">${d.speciesCount} 種 · ${d.cameraDays} 台日</text>`
        : `<text x="${W - right + 14}" y="${y + 20}" font-size="12" fill="${MUTED}">${d.speciesCount} 種 · ${d.cameraDays} 台日</text>`) +
      hit(24, y, W - 48, rowH, tip(siteName(d), `${METRIC_LABEL[metric].short} ${v ?? "—"}（${METRIC_LABEL[metric].unit}）`, `獨立偵測 ${d.detections} 次`, `${d.speciesCount} 種 · ${d.cameraDays} 台日`));
  });
  body += xTitle(left + plotW / 2, plotBottom + 42, metricTitle(metric));
  return frame("deployments", h, title, sub, body, rule(stats));
}

/** Line chart: species found as camera sites are added. */
export function accumulationChartSvg(stats: ProjectStats): string {
  const title = "物種累積曲線";
  const sub = "隨著納入的相機點位增加，累積發現的物種數；曲線趨緩代表再增加點位也很少有新物種";
  const acc = stats.accumulation ?? [];
  if (acc.length < 2) {
    return empty("accumulation", title, sub, stats.accumulation ? "相機點位少於 2 個，無法畫出曲線" : "這份報告建立時沒有記錄這項資料，請重新製作");
  }
  const h = 360;
  const { l, yt } = margins();
  const r = compact() ? 20 : 40;
  const t = 90;
  const b = 78;
  const ph = h - t - b;
  const pw = W - l - r;
  const n = acc.length;
  const { top, ticks } = scale(Math.max(...acc.map((p) => p.max)));
  const x = (k: number) => l + (n === 1 ? pw / 2 : ((k - 1) / (n - 1)) * pw);
  const y = (v: number) => t + ph - (v / top) * ph;
  let body = "";
  for (const tk of ticks) {
    body +=
      `<line x1="${l}" x2="${W - r}" y1="${num(y(tk))}" y2="${num(y(tk))}" stroke="${tk === 0 ? AXIS : GRID}"/>` +
      `<text x="${l - 8}" y="${num(y(tk) + 4)}" font-size="12" text-anchor="end" fill="${MUTED}">${tk}</text>`;
  }
  const every = step(n, pw, 30);
  acc.forEach((p) => {
    if ((p.samples - 1) % every === 0 || p.samples === n) body += `<text x="${num(x(p.samples))}" y="${h - b + 18}" font-size="12" text-anchor="middle" fill="${MUTED}">${p.samples}</text>`;
  });
  const upper = acc.map((p) => `${num(x(p.samples))},${num(y(p.max))}`);
  const lower = [...acc].reverse().map((p) => `${num(x(p.samples))},${num(y(p.min))}`);
  body += `<polygon points="${[...upper, ...lower].join(" ")}" fill="${BAR_TOP}" opacity="0.18"/>`;
  body += `<polyline points="${acc.map((p) => `${num(x(p.samples))},${num(y(p.mean))}`).join(" ")}" fill="none" stroke="${BAR_BOTTOM}" stroke-width="2.5" stroke-linejoin="round"/>`;
  for (const p of acc) body += `<circle cx="${num(x(p.samples))}" cy="${num(y(p.mean))}" r="3.5" fill="#ffffff" stroke="${BAR_BOTTOM}" stroke-width="2"/>`;
  for (const p of acc) body += `<circle cx="${num(x(p.samples))}" cy="${num(y(p.mean))}" r="12" fill="transparent"${tip(`納入 ${p.samples} 個點位`, `平均 ${Math.round(p.mean * 10) / 10} 種`, `最少 ${p.min} 種，最多 ${p.max} 種`)}/>`;
  const last = acc[n - 1]!;
  body += `<text x="${num(x(n))}" y="${num(y(last.mean) - 10)}" font-size="12.5" font-weight="700" text-anchor="end" fill="${INK}">${last.max} 種</text>`;
  body += xTitle(l + pw / 2, h - b + 44, "納入的相機點位數（個）") + yTitle(yt, t + ph / 2, "累積物種數（種）");
  return frame("accumulation", h, title, sub, body, "線為隨機排列點位 100 次的平均，淺色帶為最少到最多；只計已指定物種");
}

/** Timeline: when every camera was working. */
export function effortChartSvg(stats: ProjectStats, limit = 15): string {
  const title = "調查努力量時間線";
  const sub = "每個相機點位實際運作的期間；空白處代表沒有在拍，解讀每月偵測數時要一起看";
  const rows = stats.deployments
    .filter((d) => d.effortFrom && d.effortTo)
    .map((d) => ({ d, a: new Date(d.effortFrom!).getTime(), b: new Date(d.effortTo!).getTime() }))
    .sort((p, q) => p.a - q.a)
    .slice(0, limit);
  if (!rows.length) return empty("effort", title, sub, stats.deployments.some((d) => "effortFrom" in d) ? "尚無調查努力量" : "這份報告建立時沒有記錄這項資料，請重新製作");
  const stacked = compact();
  const left = stacked ? 24 : labelMargin(rows.map(({ d }) => siteName(d).slice(0, 14)), 13);
  const right = stacked ? 20 : 40;
  const top = 80;
  const rowH = stacked ? 42 : 26;
  const plotW = W - left - right;
  const min = Math.min(...rows.map((r) => r.a));
  const max = Math.max(...rows.map((r) => r.b));
  const span = Math.max(1, max - min);
  const x = (ms: number) => left + ((ms - min) / span) * plotW;
  const plotBottom = top + rows.length * rowH;
  const h = plotBottom + 52 + 30;
  let body = "";
  const dates = stacked ? 2 : 5;
  for (let i = 0; i <= dates; i++) {
    const ms = min + (span * i) / dates;
    body +=
      `<line x1="${num(x(ms))}" x2="${num(x(ms))}" y1="${top - 4}" y2="${plotBottom}" stroke="${GRID}"/>` +
      `<text x="${num(x(ms))}" y="${plotBottom + 18}" font-size="11.5" text-anchor="${i === 0 ? "start" : i === dates ? "end" : "middle"}" fill="${MUTED}">${day10(new Date(ms))}</text>`;
  }
  rows.forEach(({ d, a, b }, i) => {
    const y = top + i * rowH;
    // one bar per stretch the camera worked; older reports only know the first and last day
    const bars = d.effortPeriods?.length ? d.effortPeriods.map((p) => [new Date(p.from).getTime(), new Date(p.to).getTime()] as const) : [[a, b] as const];
    body += stacked
      ? `<text x="${left}" y="${y + 15}" font-size="13" fill="${INK}">${escapeXml(siteName(d).slice(0, 14))}</text>`
      : `<text x="${left - 10}" y="${y + 17}" font-size="13" text-anchor="end" fill="${INK}">${escapeXml(siteName(d).slice(0, 14))}</text>`;
    for (const [from, to] of bars) {
      body += `<rect x="${num(x(from))}" y="${y + (stacked ? 20 : 4)}" width="${num(Math.max(3, x(to) - x(from)))}" height="16" rx="4" fill="url(#effort-barh)"${tip(siteName(d), `${day10(new Date(from))} – ${day10(new Date(to))}`, `${d.cameraDays} 台日`)}/>`;
    }
    const [first, firstEnd] = bars[0]!;
    if (x(firstEnd) - x(first) > 70) body += `<text x="${num(x(first) + 8)}" y="${y + (stacked ? 32 : 16)}" font-size="11" fill="#ffffff">${d.cameraDays} 台日</text>`;
  });
  return frame("effort", h, title, sub, body, `共 ${stats.summary.cameraDays} 台日（各相機運作天數加總）`);
}

/** Lines: abundance index per month for the most detected species. */
export function trendChartSvg(stats: ProjectStats, metric: AbundanceMetric = "RAI"): string {
  const title = "主要物種的月別趨勢";
  const sub = `偵測最多的前幾種動物每月的 ${METRIC_LABEL[metric].short}（除以當月調查努力量），用來看季節變化`;
  const tr = stats.trend;
  if (!tr || !tr.species.length || !tr.months.length) {
    return empty("trend", title, sub, stats.trend ? "尚無偵測資料" : "這份報告建立時沒有記錄這項資料，請重新製作");
  }
  const { l, r, yt } = margins();
  const t = 90;
  // Where each species goes in the legend; it wraps when the row is full.
  let lx = l;
  let line = 0;
  const marksOf = (s: { speciesId: string | null; name: string }) => stats.species.find((x) => x.speciesId === s.speciesId && x.name === s.name) ?? {};
  const legend = tr.species.map((s) => {
    const label = s.name.slice(0, 8);
    const marks: SpeciesMarked = marksOf(s);
    const width = 30 + label.length * 13 + badgesWidth(marks);
    if (lx > l && lx + width > W - r) {
      lx = l;
      line++;
    }
    const at = { x: lx, line, label, marks };
    lx += width + 22;
    return at;
  });
  const h = 400 + line * 22;
  const b = 112 + line * 22;
  const ph = h - t - b;
  const pw = W - l - r;
  const n = tr.months.length;
  const series = tr.species.map((s) => ({
    name: s.name,
    pts: s.detections.map((c, i) => ((tr.cameraDays[i] ?? 0) >= 1 ? abundance(metric, c, tr.cameraDays[i]!) : null)),
  }));
  const { top, ticks } = scale(Math.max(0, ...series.flatMap((s) => s.pts.map((v) => v ?? 0))));
  const x = (i: number) => l + (n === 1 ? pw / 2 : (i / (n - 1)) * pw);
  const y = (v: number) => t + ph - (v / top) * ph;
  let body = "";
  for (const tk of ticks) {
    body +=
      `<line x1="${l}" x2="${W - r}" y1="${num(y(tk))}" y2="${num(y(tk))}" stroke="${tk === 0 ? AXIS : GRID}"/>` +
      `<text x="${l - 8}" y="${num(y(tk) + 4)}" font-size="12" text-anchor="end" fill="${MUTED}">${tk}</text>`;
  }
  const every = step(n, pw, 54);
  tr.months.forEach((m, i) => {
    if (i % every === 0) body += `<text x="${num(x(i))}" y="${h - b + 18}" font-size="12" text-anchor="middle" fill="${MUTED}">${escapeXml(m.replace("-", "/"))}</text>`;
  });
  series.forEach((s, si) => {
    const color = SERIES[si % SERIES.length]!;
    // A month without enough effort breaks the line instead of drawing a false zero.
    let run: string[] = [];
    const flush = () => {
      if (run.length > 1) body += `<polyline points="${run.join(" ")}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>`;
      run = [];
    };
    s.pts.forEach((v, i) => {
      if (v === null) return flush();
      run.push(`${num(x(i))},${num(y(v))}`);
      if (i === n - 1 || s.pts[i + 1] === null) flush();
    });
    s.pts.forEach((v, i) => {
      if (v !== null) body += `<circle cx="${num(x(i))}" cy="${num(y(v))}" r="3.5" fill="#ffffff" stroke="${color}" stroke-width="2"/>`;
    });
    s.pts.forEach((v, i) => {
      if (v !== null) body += `<circle cx="${num(x(i))}" cy="${num(y(v))}" r="11" fill="transparent"${tip(s.name, tr.months[i]!.replace("-", "/"), `${METRIC_LABEL[metric].short} ${v}`, `獨立偵測 ${tr.species[si]!.detections[i] ?? 0} 次`)}/>`;
    });
  });
  // Legend under the x axis title.
  legend.forEach(({ x: at, line: row, label, marks }, si) => {
    const color = SERIES[si % SERIES.length]!;
    const ly = h - 34 - (line - row) * 22;
    body +=
      `<line x1="${at}" x2="${at + 22}" y1="${ly}" y2="${ly}" stroke="${color}" stroke-width="2.5"/><circle cx="${at + 11}" cy="${ly}" r="3.5" fill="#ffffff" stroke="${color}" stroke-width="2"/>` +
      `<text x="${at + 30}" y="${ly + 4}" font-size="12.5" fill="${INK}">${escapeXml(label)}</text>` +
      badges(marks, at + 33 + label.length * 13, ly);
  });
  body += xTitle(l + pw / 2, h - b + 44, "月份（年/月）") + yTitle(yt, t + ph / 2, metricTitle(metric));
  return frame("trend", h, title, sub, body, "當月調查努力量不足 1 台日時不畫點（線會中斷）");
}

/**
 * The same chart with its main colours as CSS custom properties with the original colour as fallback, so a page can
 * recolour it for dark mode: `fill="var(--chart-ink,#1f2933)"`. Only the named palette is replaced; white text on bars,
 * heat-map cells and the series colours stay as drawn. The editor preview uses the plain SVG.
 */
export const CHART_CSS_VARS = [
  ["--chart-ink", INK],
  ["--chart-muted", MUTED],
  ["--chart-grid", GRID],
  ["--chart-axis", AXIS],
  ["--chart-surface", CARD_BG],
  ["--chart-head", HEAD_BG],
  ["--chart-tile", "#f7faf8"],
  ["--chart-bar-top", BAR_TOP],
  ["--chart-bar-bottom", BAR_BOTTOM],
  ["--chart-hot-top", ACCENT_TOP],
  ["--chart-hot-bottom", ACCENT_BOTTOM],
  // Heat-map cells: nothing seen, and the ramp from a little (lo) to the most for that species (hi).
  ["--chart-cell-empty", "#f1f4f6"],
  ["--chart-protected", PROTECTED_INK],
  ["--chart-alien", ALIEN_INK],
] as const;

/** Ends of the heat-map ramp as drawn in hourlyChartSvg (rgb(222,240,230) -> rgb(42,128,82)). */
const HEAT_LO = "rgb(222,240,230)";
const HEAT_HI = "rgb(42,128,82)";

export function themedChartSvg(svg: string): string {
  let out = svg;
  for (const [name, hex] of CHART_CSS_VARS) out = out.split(`="${hex}"`).join(`="var(${name},${hex === CARD_BG ? "#ffffff" : hex})"`);
  // The ramp goes light -> dark on a white card; on a dark card the style sheet turns it around by redefining the two ends.
  out = out.replace(/fill="rgb\((\d+),(\d+),(\d+)\)"/g, (m, r) => {
    const t = Math.min(1, Math.max(0, (222 - Number(r)) / 180));
    return `fill="color-mix(in srgb, var(--chart-heat-hi,${HEAT_HI}) ${Math.round(t * 100)}%, var(--chart-heat-lo,${HEAT_LO}))"`;
  });
  return out;
}

/** Everything a report can contain besides the text and the featured media. */
export const REPORT_CHART_KEYS = ["overview", "species", "deployments", "monthly", "trend", "hourly", "accumulation", "effort", "speciesTable"] as const;
export type ReportChartKey = (typeof REPORT_CHART_KEYS)[number];

export const REPORT_CHART_CATALOG: ReadonlyArray<{ key: ReportChartKey; label: string; description: string }> = [
  { key: "overview", label: "調查概況", description: "點位數、調查努力量、獨立偵測、物種數、RAI 等重點數字" },
  { key: "species", label: "各物種獨立偵測次數", description: "全部已標記物種的獨立偵測次數與指標，長條圖" },
  { key: "deployments", label: "各相機點位比較", description: "各點位的豐度指數排名（已除以調查努力量），含物種數與台日" },
  { key: "monthly", label: "每月獨立偵測次數", description: "各月份的偵測合計，看季節變化" },
  { key: "trend", label: "主要物種月別趨勢", description: "前 5 種動物每月的豐度指數折線圖，看季節變化" },
  { key: "hourly", label: "各物種出沒時段", description: "各物種在 24 小時的活動熱度圖，含高峰時段" },
  { key: "accumulation", label: "物種累積曲線", description: "隨相機點位增加累積發現的物種數，檢查調查努力量夠不夠" },
  { key: "effort", label: "調查努力量時間線", description: "各相機實際運作的期間，解讀每月偵測數時的對照" },
  { key: "speciesTable", label: "物種統計表", description: "物種、獨立偵測、RAI、出現點位的表格" },
];

export const isReportChartKey = (k: string): k is ReportChartKey => (REPORT_CHART_KEYS as readonly string[]).includes(k);

export interface ReportChart {
  key: Exclude<ReportChartKey, "speciesTable">;
  caption: string;
  svg: string;
}

/** The SVG charts, in fixed order, limited to `keys` (all when omitted). The species table is not an SVG: see speciesTableRows. */
export function reportCharts(stats: ProjectStats, keys: readonly string[] = REPORT_CHART_KEYS, metric: AbundanceMetric = "RAI"): ReportChart[] {
  const all: ReportChart[] = [
    { key: "overview", caption: "調查概況", svg: overviewChartSvg(stats, metric) },
    { key: "species", caption: "各物種獨立偵測次數", svg: speciesChartSvg(stats, undefined, metric) },
    { key: "deployments", caption: "各相機點位比較", svg: deploymentChartSvg(stats, metric) },
    { key: "monthly", caption: "每月獨立偵測次數", svg: monthlyChartSvg(stats) },
    { key: "trend", caption: "主要物種月別趨勢", svg: trendChartSvg(stats, metric) },
    { key: "hourly", caption: "各物種出沒時段", svg: hourlyChartSvg(stats) },
    { key: "accumulation", caption: "物種累積曲線", svg: accumulationChartSvg(stats) },
    { key: "effort", caption: "調查努力量時間線", svg: effortChartSvg(stats) },
  ];
  return all.filter((c) => keys.includes(c.key));
}
