// The controls above a chart: species, camera site, form. The choice lives on the page only and is never saved.
import {
  type ExploreAxis,
  type ExploreKind,
  type ExploreOptions,
  type ExploreView,
  type ProjectStats,
  SPECIES_GROUPS,
  defaultSpecies,
  defaultView,
  siteName,
  speciesBadges,
  badgeSvg,
} from "@ctm/core/report";

const KIND: Record<ExploreKind, string> = { bar: "長條圖", line: "折線圖", table: "表格" };
const AXIS: Record<ExploreAxis, string> = { hour: "依時段", month: "依月份", site: "依點位" };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** `changed` gets the reader's choice, or null when they ask for the chart as the author left it. */
export function exploreBar(stats: ProjectStats, key: string, options: ExploreOptions, changed: (view: ExploreView | null) => void): HTMLElement {
  const bar = el("div", "rv-explore");
  let view = defaultView();
  const update = (patch: Partial<ExploreView>) => {
    view = { ...view, ...patch };
    changed(view);
  };
  const usual = defaultSpecies(stats, key);
  const syncs: Array<() => void> = [];

  if (options.species) {
    const pick = el("details", "rv-pick");
    const summary = el("summary");
    const panel = el("div", "rv-pick-panel");
    const quick = el("div", "rv-pick-quick");
    const list = el("div", "rv-pick-items");
    const boxes: HTMLInputElement[] = [];
    let chosen = new Set(usual);
    const sync = () => {
      summary.textContent = `物種（${chosen.size}/${stats.species.length}）`;
      boxes.forEach((b, i) => (b.checked = chosen.has(i)));
    };
    const choose = (next: Iterable<number>) => {
      chosen = new Set(next);
      sync();
      update({ species: [...chosen] });
    };
    const all = stats.species.map((_, i) => i);
    const presets: Array<[string, number[]]> = [
      ["全部", all],
      ["保育類", all.filter((i) => stats.species[i]!.protectedLevel)],
      ["外來種", all.filter((i) => stats.species[i]!.alien === true)],
      ...SPECIES_GROUPS.map((g): [string, number[]] => [g.label, all.filter((i) => stats.species[i]!.group === g.key)]),
      ["清除", []],
    ];
    for (const [name, members] of presets) {
      if (!members.length && name !== "清除") continue;
      const b = el("button", undefined, name);
      b.type = "button";
      b.addEventListener("click", () => choose(members));
      quick.append(b);
    }
    stats.species.forEach((s, i) => {
      const label = el("label");
      const box = el("input");
      box.type = "checkbox";
      box.addEventListener("change", () => choose(box.checked ? [...chosen, i] : [...chosen].filter((x) => x !== i)));
      boxes.push(box);
      label.append(box, document.createTextNode(s.name));
      for (const b of speciesBadges(s)) {
        const tag = el("span", `rv-tag rv-tag-${b.kind}`);
        tag.innerHTML = badgeSvg(b); // fixed text from speciesBadges, never user input
        tag.title = b.title;
        tag.setAttribute("role", "img");
        tag.setAttribute("aria-label", b.title);
        label.append(tag);
      }
      list.append(label);
    });
    panel.append(quick, list);
    pick.append(summary, panel);
    bar.append(pick);
    syncs.push(() => {
      chosen = new Set(usual);
      pick.open = false;
      sync();
    });
    sync();
  }

  const select = (name: string, choices: Array<[string, string]>, value: () => string, run: (v: string) => void) => {
    const s = el("select");
    s.setAttribute("aria-label", name);
    for (const [v, text] of choices) {
      const o = el("option", undefined, text);
      o.value = v;
      s.append(o);
    }
    s.value = value();
    s.addEventListener("change", () => run(s.value));
    syncs.push(() => (s.value = value()));
    bar.append(s);
  };
  if (options.site) {
    select(
      "相機點位",
      [["", "全部點位"], ...stats.deployments.map((d, i): [string, string] => [String(i), siteName(d)])],
      () => (view.site === null ? "" : String(view.site)),
      (v) => update({ site: v === "" ? null : Number(v) }),
    );
  }
  if (options.axes.length) select("橫軸", options.axes.map((a): [string, string] => [a, AXIS[a]]), () => view.axis, (v) => update({ axis: v as ExploreAxis }));
  if (options.kinds.length) select("圖型", options.kinds.map((k): [string, string] => [k, KIND[k]]), () => view.kind, (v) => update({ kind: v as ExploreKind }));

  const reset = el("button", "rv-link-button", "還原");
  reset.type = "button";
  reset.addEventListener("click", () => {
    view = defaultView();
    for (const s of syncs) s();
    changed(null);
  });
  bar.append(reset);
  return bar;
}
