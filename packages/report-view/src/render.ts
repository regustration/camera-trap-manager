// Draws a ReportPayload into an element: header, then the markdown with its charts, tables and media.
// Used by the public viewer and by the editor preview, so what the editor sees is what a reader gets.
//
// Safety: markdown is rendered with raw HTML switched off, so report text can never put markup on the page; the only
// strings set as HTML are that output and the SVG the chart functions draw. Everything else goes through textContent.
import {
  type ReportBlock,
  type ReportPayload,
  type PublicReportItem,
  BADGE_LEGEND,
  METRIC_LABEL,
  bySpeciesGroup,
  speciesBadges,
  badgeSvg,
  exploreChart,
  exploreOptions,
  expandStats,
  parseReportMarkdown,
  reportCharts,
  speciesTableRows,
  themedChartSvg,
} from "@ctm/core/report";
import MarkdownIt from "markdown-it";
import { exploreBar } from "./explore.ts";
import { formatDay, formatDayTime, formatSize, slashDay } from "./format.ts";

export interface RenderOptions {
  /** Address of the n-th featured thumbnail (1-based), or null when there is none to show. */
  thumbUrl: (n: number) => string | null;
  /** The payload's markdown split into the editor's blocks: each is wrapped in an element with data-block. */
  sections?: ReadonlyArray<{ key: string; markdown: string }>;
}

const md = new MarkdownIt({ html: false, linkify: true, typographer: false, breaks: false });
const defaultLinkOpen = md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx]!.attrSet("rel", "noopener noreferrer");
  tokens[idx]!.attrSet("target", "_blank");
  return defaultLinkOpen(tokens, idx, options, env, self);
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function renderReport(root: HTMLElement, payload: ReportPayload, opts: RenderOptions): void {
  const doc = el("article", "rv-doc");
  doc.append(header(payload));
  const body = el("div", "rv-body");
  const draw = (markdown: string) => parseReportMarkdown(markdown).blocks.flatMap((b) => renderBlock(b, payload, opts));
  if (opts.sections?.length) {
    for (const s of opts.sections) {
      const block = el("section", "rv-block");
      block.dataset.block = s.key;
      block.append(...draw(s.markdown));
      body.append(block);
    }
  } else body.append(...draw(payload.markdown));
  doc.append(body, footer(payload));
  root.replaceChildren(doc);
}

function header(p: ReportPayload): HTMLElement {
  const head = el("header", "rv-head");
  const period = p.period.from || p.period.to ? `${p.period.from ? slashDay(p.period.from) : "…"} – ${p.period.to ? slashDay(p.period.to) : "…"}` : null;
  head.append(el("p", "rv-kicker", [p.projectName, period].filter(Boolean).join(" · ")));
  head.append(el("h1", "rv-title", p.title));
  head.append(el("p", "rv-meta", `更新於 ${formatDay(p.publishedAt)} · 第 ${p.rev} 版`));
  return head;
}

function footer(p: ReportPayload): HTMLElement {
  const m = METRIC_LABEL[p.metric];
  const f = el("footer", "rv-foot");
  f.append(
    el(
      "p",
      undefined,
      `獨立偵測：同一點位、同一物種相隔 ${p.stats.independenceMin} 分鐘內的紀錄合併計一次。${m.short}：${m.unit}。`,
    ),
  );
  if (p.stats.species.some((s) => speciesBadges(s).length)) f.append(el("p", undefined, `${BADGE_LEGEND}。`));
  return f;
}

function renderBlock(b: ReportBlock, p: ReportPayload, opts: RenderOptions): HTMLElement[] {
  switch (b.kind) {
    case "markdown": {
      const div = el("div", "rv-prose");
      div.innerHTML = md.render(expandStats(b.text, p.stats, p.metric));
      return [div];
    }
    case "chart":
      return [chartFigure(b.key, p)];
    case "table":
      return [tableBlock(p, b.limit)];
    case "media":
      return [mediaBlock(b, p, opts)];
    case "note": {
      const aside = el("aside", `rv-note rv-note-${b.type}`);
      aside.setAttribute("role", "note");
      for (const inner of b.blocks) aside.append(...renderBlock(inner, p, opts));
      return [aside];
    }
    case "unknown": {
      const box = el("div", "rv-unknown", `此版本無法顯示「${b.name}」，請更新或洽報告作者。`);
      return [box];
    }
  }
}

// ---------------------------------------------------------------- charts

// a magnifier with a plus in it
const ZOOM_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M10.5 7.5v6M7.5 10.5h6"/></svg>';

function chartFigure(key: string, p: ReportPayload): HTMLElement {
  const chart = reportCharts(p.stats, [key], p.metric)[0];
  const fig = el("figure", "rv-figure");
  if (!chart) {
    fig.append(el("p", "rv-unknown", `沒有「${key}」圖表可顯示。`));
    return fig;
  }
  const scroll = el("div", "rv-scroll");
  // One tooltip for the figure, outside the part that is redrawn.
  attachTips(scroll, fig);
  let current: string | null = null;
  const drawSvg = (svg: string) => {
    current = themedChartSvg(svg);
    scroll.innerHTML = current;
    const node = scroll.querySelector("svg");
    node?.setAttribute("role", "img");
    node?.setAttribute("aria-label", chart.caption);
  };
  // What the chart itself cannot say: a remark about the chosen view, or the title of a view that is not a drawing.
  const note = el("p", "rv-chart-note");
  note.hidden = true;
  const say = (text = "") => {
    note.textContent = text;
    note.hidden = !text;
  };
  const zoom = el("button", "rv-zoom-button");
  zoom.type = "button";
  zoom.title = "放大";
  zoom.setAttribute("aria-label", `放大：${chart.caption}`);
  zoom.innerHTML = ZOOM_ICON;
  zoom.addEventListener("click", () => {
    if (current) openZoom(fig.closest<HTMLElement>(".rv") ?? document.body, chart.caption, current);
  });
  // the button sits over the right end of the title band the chart draws, and stays put when the chart scrolls
  const stage = el("div", "rv-stage");
  stage.append(scroll, zoom);
  drawSvg(chart.svg);
  const options = exploreOptions(p.stats, key);
  if (options) {
    fig.append(
      exploreBar(p.stats, key, options, (view) => {
        say();
        zoom.hidden = false;
        if (!view) return drawSvg(chart.svg);
        const out = exploreChart(p.stats, key, p.metric, view);
        if (out.type === "svg") {
          drawSvg(out.svg);
          say(out.note);
          return;
        }
        current = null;
        zoom.hidden = true;
        say(chart.caption);
        if (out.type === "empty") scroll.replaceChildren(el("p", "rv-empty", out.message));
        else if (out.type === "speciesTable") scroll.replaceChildren(speciesTable({ ...p, stats: out.stats }, Number.POSITIVE_INFINITY));
        else scroll.replaceChildren(dataTable(chart.caption, out.head, out.rows));
      }),
    );
  }
  fig.append(note, stage);
  return fig;
}

/** The species table block, with the same species and site choice as the charts. */
function tableBlock(p: ReportPayload, limit: number): HTMLElement {
  const options = exploreOptions(p.stats, "speciesTable");
  if (!options) return speciesTable(p, limit);
  const box = el("div", "rv-figure");
  const holder = el("div");
  holder.append(speciesTable(p, limit));
  box.append(
    exploreBar(p.stats, "speciesTable", options, (view) => {
      if (!view) return holder.replaceChildren(speciesTable(p, limit));
      const out = exploreChart(p.stats, "speciesTable", p.metric, view);
      holder.replaceChildren(out.type === "speciesTable" ? speciesTable({ ...p, stats: out.stats }, limit) : el("p", "rv-empty", out.type === "empty" ? out.message : ""));
    }),
    holder,
  );
  return box;
}

/** A plain sortable table: the first column is a name, the rest are numbers. */
function dataTable(caption: string, head: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number | null>>): HTMLElement {
  const table = el("table", "rv-table");
  const thead = el("thead");
  const tbody = el("tbody");
  const headRow = el("tr");
  let sort: { col: number; dir: number } | null = null;
  const draw = () => {
    const sorted = [...rows];
    if (sort) {
      const { col, dir } = sort;
      sorted.sort((a, b) => {
        const x = a[col] ?? -1;
        const y = b[col] ?? -1;
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "zh-TW")) * dir;
      });
    }
    tbody.replaceChildren(
      ...sorted.map((r) => {
        const tr = el("tr");
        r.forEach((v, i) => tr.append(el("td", i ? "rv-num" : undefined, v === null ? "—" : String(v))));
        return tr;
      }),
    );
    [...headRow.children].forEach((th, i) => th.setAttribute("aria-sort", sort?.col === i ? (sort.dir === 1 ? "ascending" : "descending") : "none"));
  };
  head.forEach((label, i) => {
    const th = el("th", i ? "rv-num" : undefined);
    th.scope = "col";
    const btn = el("button", "rv-sort", label);
    btn.type = "button";
    btn.addEventListener("click", () => {
      sort = { col: i, dir: sort?.col === i ? -sort.dir : i ? -1 : 1 };
      draw();
    });
    th.append(btn);
    headRow.append(th);
  });
  thead.append(headRow);
  table.append(el("caption", "rv-sr", caption), thead, tbody);
  draw();
  return table;
}

/**
 * Hover (or tap) tooltip for chart marks: an element with a data-tip attribute shows its text, the first line as heading.
 * Listens on `container`, puts the tooltip in `host` (the container itself by default); it follows the pointer and never takes the pointer itself.
 */
export function attachTips(container: HTMLElement, host: HTMLElement = container): void {
  const tip = el("div", "rv-tip");
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  host.append(tip);
  const hide = () => {
    tip.hidden = true;
  };
  const show = (target: Element, x: number, y: number) => {
    const text = target.getAttribute("data-tip");
    if (!text) return hide();
    const [head, ...rest] = text.split("\n");
    tip.replaceChildren(el("strong", undefined, head), ...rest.map((l) => el("span", undefined, l)));
    tip.hidden = false;
    const box = tip.getBoundingClientRect();
    const left = Math.min(Math.max(8, x + 14), window.innerWidth - box.width - 8);
    const top = y + 18 + box.height > window.innerHeight ? y - box.height - 12 : y + 18;
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(Math.max(8, top))}px`;
  };
  const at = (e: PointerEvent) => (e.target instanceof Element ? e.target.closest("[data-tip]") : null);
  container.addEventListener("pointermove", (e) => {
    const t = at(e);
    if (t) show(t, e.clientX, e.clientY);
    else hide();
  });
  container.addEventListener("pointerdown", (e) => {
    const t = at(e);
    if (t) show(t, e.clientX, e.clientY);
    else hide();
  });
  container.addEventListener("pointerleave", hide);
  container.addEventListener("scroll", hide);
}

function openZoom(root: HTMLElement, title: string, svgHtml: string): void {
  const dlg = el("dialog", "rv-zoom");
  dlg.setAttribute("aria-label", title);
  const holder = el("div", "rv-zoom-body");
  holder.innerHTML = svgHtml;
  attachTips(holder);
  const close = el("button", "rv-link-button", "關閉");
  close.type = "button";
  close.addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => dlg.remove());
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
  dlg.append(close, holder);
  root.append(dlg);
  dlg.showModal();
}

// ---------------------------------------------------------------- species table

function speciesTable(p: ReportPayload, limit: number): HTMLElement {
  const rows = speciesTableRows(p.stats, limit, p.metric);
  const m = METRIC_LABEL[p.metric];
  const wrap = el("div", "rv-scroll rv-tablewrap");
  if (!rows.length) {
    wrap.append(el("p", "rv-unknown", "還沒有已標記物種的統計。"));
    return wrap;
  }
  type Row = (typeof rows)[number];
  const cols: Array<{ label: string; num: boolean; get: (r: Row) => string | number | null; show: (r: Row) => string }> = [
    { label: "物種", num: false, get: (r) => r.name, show: (r) => r.name },
    { label: "獨立偵測", num: true, get: (r) => r.detections, show: (r) => String(r.detections) },
    { label: m.short, num: true, get: (r) => r.rai, show: (r) => (r.rai === null ? "—" : String(r.rai)) },
    { label: "出現點位", num: true, get: (r) => r.deployments, show: (r) => String(r.deployments) },
  ];
  let sort = { col: 1, dir: -1 };
  const table = el("table", "rv-table");
  const caption = el("caption", "rv-sr", `物種統計（${m.short}：${m.unit}）`);
  const thead = el("thead");
  const tbody = el("tbody");
  const headRow = el("tr");
  const heads: HTMLTableCellElement[] = [];

  const draw = () => {
    const sorted = [...rows].sort((a, b) => {
      const x = cols[sort.col]!.get(a);
      const y = cols[sort.col]!.get(b);
      const c = typeof x === "string" || typeof y === "string" ? String(x).localeCompare(String(y), "zh-TW") : (x ?? -1) - (y ?? -1);
      return c * sort.dir || a.name.localeCompare(b.name, "zh-TW");
    });
    const line = (r: Row) => {
      const tr = el("tr");
      cols.forEach((c, i) => {
        const td = el("td", c.num ? "rv-num" : undefined);
        td.append(document.createTextNode(c.show(r)));
        if (i === 0) {
          for (const b of speciesBadges(r)) {
            const tag = el("span", `rv-tag rv-tag-${b.kind}`);
            tag.innerHTML = badgeSvg(b); // fixed text from speciesBadges, never user input
            tag.title = b.title;
            tag.setAttribute("role", "img");
            tag.setAttribute("aria-label", b.title);
            td.append(tag);
          }
        }
        tr.append(td);
      });
      return tr;
    };
    // Sorting happens inside each class.
    tbody.replaceChildren(
      ...bySpeciesGroup(sorted).flatMap((g) => {
        if (!g.label) return g.rows.map(line);
        const head = el("tr", "rv-group");
        const th = el("th", undefined, g.label);
        th.colSpan = cols.length;
        th.scope = "colgroup";
        head.append(th);
        return [head, ...g.rows.map(line)];
      }),
    );
    heads.forEach((th, i) => th.setAttribute("aria-sort", i === sort.col ? (sort.dir === 1 ? "ascending" : "descending") : "none"));
  };
  cols.forEach((c, i) => {
    const th = el("th", c.num ? "rv-num" : undefined);
    th.scope = "col";
    const btn = el("button", "rv-sort", c.label);
    btn.type = "button";
    btn.addEventListener("click", () => {
      sort = { col: i, dir: sort.col === i ? -sort.dir : c.num ? -1 : 1 };
      draw();
    });
    th.append(btn);
    heads.push(th);
    headRow.append(th);
  });
  thead.append(headRow);
  table.append(caption, thead, tbody);
  draw();
  wrap.append(table);
  return wrap;
}

// ---------------------------------------------------------------- featured media

function mediaBlock(b: Extract<ReportBlock, { kind: "media" }>, p: ReportPayload, opts: RenderOptions): HTMLElement {
  const indexOf = new Map(p.items.map((it, i) => [it.id, i + 1]));
  let items = p.items;
  if (b.id) items = items.filter((i) => i.id === b.id);
  else if (b.species) items = items.filter((i) => i.species === b.species);
  const wrap = el("section", "rv-media");
  if (!items.length) {
    wrap.append(el("p", "rv-unknown", "這裡沒有可顯示的精選影像。"));
    return wrap;
  }
  const groups = new Map<string, PublicReportItem[]>();
  for (const it of items) {
    const key = it.species ?? "（未指定物種）";
    groups.set(key, [...(groups.get(key) ?? []), it]);
  }
  for (const [species, list] of groups) {
    const shown = b.max ? list.slice(0, b.max) : list;
    if (!b.id && !b.species) wrap.append(el("h3", "rv-media-species", species));
    const ul = el("ul", "rv-cards");
    for (const it of shown) ul.append(mediaCard(it, indexOf.get(it.id)!, opts));
    wrap.append(ul);
  }
  return wrap;
}

function mediaCard(it: PublicReportItem, n: number, opts: RenderOptions): HTMLElement {
  const li = el("li", "rv-card");
  const url = it.hasThumb ? opts.thumbUrl(n) : null;
  const thumb = el("div", "rv-thumb");
  if (url) {
    const img = el("img");
    img.src = url;
    img.loading = "lazy";
    img.alt = `${it.species ?? "未指定物種"}，${formatDayTime(it.takenAt)}`;
    img.addEventListener("error", () => {
      img.remove();
      thumb.classList.add("rv-thumb-none");
      thumb.textContent = it.type === "VIDEO" ? "影片" : "照片";
    });
    thumb.append(img);
  } else {
    thumb.classList.add("rv-thumb-none");
    thumb.textContent = it.type === "VIDEO" ? "影片" : "照片";
  }
  if (it.type === "VIDEO") thumb.append(el("span", "rv-badge", "影片"));
  const info = el("div", "rv-card-info");
  info.append(el("span", "rv-card-date", formatDayTime(it.takenAt)));
  if (it.downloadUrl) {
    const a = el("a", "rv-link", `下載原始檔（${formatSize(it.sizeBytes)}）`);
    a.href = it.downloadUrl;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    info.append(a);
  } else {
    info.append(el("span", "rv-muted", "沒有提供下載"));
  }
  li.append(thumb, info);
  return li;
}
