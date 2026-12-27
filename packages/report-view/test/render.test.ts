// @vitest-environment jsdom
import { buildReportPayload, computeStats } from "@ctm/core/report";
import { describe, expect, it } from "vitest";
import { renderReport } from "../src/render.ts";

const D = (iso: string) => new Date(iso);
const species = new Map([
  ["deer", { name: "山羌", scientificName: null }],
  ["boar", { name: "野豬", scientificName: null, alien: true }],
]);
const dep = {
  id: "d1", cameraName: "cam-1", locationName: "甲區", latitude: 24.1, longitude: 121.2, timezone: "Asia/Taipei",
  start: D("2026-07-01T00:00:00Z"), end: D("2026-07-11T00:00:00Z"), firstMedia: null, lastMedia: null, files: 3,
};
const ev = (at: string, sp: string) => ({ deploymentId: "d1", startAt: D(at), endAt: new Date(D(at).getTime() + 60_000), observations: [{ type: "animal", speciesId: sp, count: 1 }] });
const stats = computeStats({
  deployments: [dep],
  events: [ev("2026-07-02T10:00:00Z", "deer"), ev("2026-07-03T10:00:00Z", "deer"), ev("2026-07-04T10:00:00Z", "boar")],
  species,
  now: D("2026-12-01T00:00:00Z"),
});
const items = [
  { speciesName: "山羌", type: "VIDEO" as const, takenAt: D("2026-07-02T10:00:00Z"), hasThumb: true, shareUrl: "https://u.pcloud.link/a", sizeBytes: 5_000_000 },
  { speciesName: "山羌", type: "PHOTO" as const, takenAt: D("2026-07-03T10:00:00Z"), hasThumb: false, shareUrl: null, sizeBytes: 900 },
  { speciesName: "野豬", type: "PHOTO" as const, takenAt: D("2026-07-04T10:00:00Z"), hasThumb: true, shareUrl: "https://u.pcloud.link/c", sizeBytes: 2048 },
];
const payload = (markdown: string) =>
  buildReportPayload({ title: "測試報告", projectName: "測試專案", periodFrom: "2026-07-01", periodTo: "2026-07-31", metric: "RAI", markdown, snapshot: stats, items, rev: 2, publishedAt: D("2026-12-20T00:00:00Z") });
const draw = (markdown: string) => {
  const root = document.createElement("div");
  renderReport(root, payload(markdown), { thumbUrl: (n) => `/t/${n}` });
  return root;
};

describe("renderReport", () => {
  it("shows the header, with no number cards of its own", () => {
    const root = draw("## 摘要\n\n共 :stat{key=deployments} 個點位");
    expect(root.querySelector("h1")!.textContent).toBe("測試報告");
    expect(root.querySelector(".rv-kicker")!.textContent).toBe("測試專案 · 2026/07/01 – 2026/07/31");
    expect(root.querySelector(".rv-facts")!.textContent).toBe("資料期間 2026 年 7 月・1 個相機點位・3 筆影像紀錄");
    expect(root.querySelector(".rv-meta")!.textContent).toContain("第 2 版");
    expect(root.querySelector("dl")).toBeNull(); // the numbers are the overview chart's
    expect(root.querySelector(".rv-prose h2")!.textContent).toBe("摘要");
    expect(root.querySelector(".rv-prose p")!.textContent).toBe("共 1 個點位");
  });

  it("draws charts with the page's colour variables and a zoom button", () => {
    const root = draw("::chart{key=species}\n\n::chart{key=monthly}");
    const figs = root.querySelectorAll("figure.rv-figure");
    expect(figs).toHaveLength(2);
    expect(figs[0]!.querySelector(".rv-scroll > svg")!.outerHTML).toContain("var(--chart-ink,");
    expect(figs[0]!.querySelector(".rv-scroll > svg")!.getAttribute("role")).toBe("img");
    expect(figs[0]!.querySelector(".rv-zoom-button")!.getAttribute("title")).toBe("放大");
  });

  it("never turns report text into markup", () => {
    const root = draw('<script>window.pwned=1</script>\n\n<img src=x onerror="window.pwned=1">\n\n[x](javascript:alert(1)) [ok](https://example.com)');
    expect(root.querySelector("script")).toBeNull();
    expect(root.querySelector("img")).toBeNull();
    const links = [...root.querySelectorAll(".rv-prose a")];
    expect(links.map((a) => a.getAttribute("href"))).not.toContain("javascript:alert(1)");
    const ok = links.find((a) => a.getAttribute("href") === "https://example.com")!;
    expect(ok.getAttribute("rel")).toBe("noopener noreferrer");
    expect(ok.getAttribute("target")).toBe("_blank");
  });

  it("makes a sortable species table with an alien badge", () => {
    const root = draw("::table{key=speciesTable}");
    const names = () => [...root.querySelectorAll("tbody tr td:first-child")].map((td) => td.textContent);
    expect(names()[0]).toContain("山羌"); // most detections first
    expect(root.querySelector(".rv-tag-alien")!.textContent).toBe("外");
    (root.querySelectorAll("thead button")[0] as HTMLButtonElement).click(); // by name
    expect(root.querySelector("th[aria-sort='ascending']")).not.toBeNull();
    expect(names()).toHaveLength(2);
  });

  it("lists media by species, with thumbnails, download links and no link when there is none", () => {
    const root = draw("::media{}");
    expect([...root.querySelectorAll(".rv-media-species")].map((e) => e.textContent)).toEqual(["山羌", "野豬"]);
    const cards = root.querySelectorAll(".rv-card");
    expect(cards).toHaveLength(3);
    expect(cards[0]!.querySelector("img")!.getAttribute("src")).toBe("/t/1");
    expect(cards[0]!.querySelector("a")!.getAttribute("href")).toBe("https://u.pcloud.link/a");
    expect(cards[0]!.querySelector("a")!.textContent).toContain("4.8 MB");
    expect(cards[1]!.querySelector("img")).toBeNull(); // no thumbnail stored
    expect(cards[1]!.querySelector("a")).toBeNull();
    expect(cards[2]!.querySelector("img")!.getAttribute("src")).toBe("/t/3"); // numbered by position in the payload
  });

  it("picks media by id, by species and by count", () => {
    expect(draw("::media{id=m3}").querySelectorAll(".rv-card")).toHaveLength(1);
    expect(draw('::media{species="山羌" max=1}').querySelectorAll(".rv-card")).toHaveLength(1);
    expect(draw('::media{species="穿山甲"}').querySelector(".rv-unknown")).not.toBeNull();
  });

  it("shows notes and a grey box for what it does not know", () => {
    const root = draw("::note{type=warn}\n注意\n::end\n\n::wat{a=1}");
    expect(root.querySelector("aside.rv-note-warn")!.textContent).toContain("注意");
    expect(root.querySelector(".rv-unknown")!.textContent).toContain("wat");
  });

  it("shows a tooltip over chart marks and hides it when the pointer leaves", () => {
    const root = draw("::chart{key=species}\n\n::chart{key=hourly}");
    document.body.append(root);
    const scroll = root.querySelector<HTMLElement>(".rv-scroll")!;
    const marks = [...root.querySelectorAll("[data-tip]")];
    expect(marks.length).toBeGreaterThan(10);
    const row = scroll.querySelector("[data-tip]")!;
    row.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 40, clientY: 40 }));
    const tip = root.querySelector<HTMLElement>(".rv-tip")!;
    expect(tip.hidden).toBe(false);
    expect(tip.querySelector("strong")!.textContent).toBe("山羌");
    expect(tip.textContent).toContain("獨立偵測 2 次");
    scroll.dispatchEvent(new MouseEvent("pointerleave"));
    expect(tip.hidden).toBe(true);
    root.remove();
  });
});

describe("editor blocks", () => {
  it("wraps each section so the editor can move or remove it", () => {
    const stats = computeStats({ deployments: [], events: [], species: new Map() });
    const sections = [{ key: "text", markdown: "## 摘要與重點發現" }, { key: "media", markdown: "::media{}" }];
    const p = buildReportPayload({ title: "t", projectName: "p", periodFrom: null, periodTo: null, metric: "RAI", markdown: "## 摘要與重點發現\n\n::media{}", snapshot: stats, items: [], rev: 1, publishedAt: new Date() });
    const root = document.createElement("div");
    renderReport(root, p, { thumbUrl: () => null, sections });
    expect([...root.querySelectorAll<HTMLElement>("[data-block]")].map((b) => b.dataset.block)).toEqual(["text", "media"]);
  });
});

describe("chart controls", () => {
  it("redraws a chart for the reader's choice and puts it back", () => {
    const root = draw("::chart{key=species}");
    document.body.append(root); // a checkbox only reports changes while it is on the page
    const chart = () => root.querySelector(".rv-figure .rv-scroll")!;
    const names = () => chart().textContent!;
    expect(names()).toContain("野豬");
    const boxes = root.querySelectorAll<HTMLInputElement>(".rv-pick input");
    boxes[1]!.click(); // the second species is the boar
    expect(names()).toContain("山羌");
    expect(names()).not.toContain("野豬");
    const kind = root.querySelector<HTMLSelectElement>('select[aria-label="圖型"]')!;
    kind.value = "table";
    kind.dispatchEvent(new Event("change"));
    expect([...chart().querySelectorAll("tbody tr td:first-child")].map((td) => td.textContent)).toEqual(["山羌"]);
    root.querySelector<HTMLButtonElement>(".rv-explore > .rv-link-button")!.click();
    expect(chart().querySelector("svg")).not.toBeNull();
    expect(names()).toContain("野豬");
    root.remove();
  });
});
