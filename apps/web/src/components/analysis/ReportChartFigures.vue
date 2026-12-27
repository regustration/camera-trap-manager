<script setup lang="ts">
// The charts of one report, drawn from the SVG the server made. Hovering a mark shows its numbers, like on the report website.
import { onMounted, ref } from "vue";
import { BADGE_LEGEND, badgeSvg, bySpeciesGroup, speciesBadges, themedChartSvg } from "@ctm/core/report";
import type { ReportDetail } from "@/api";
import "@ctm/report-view/report.css";

defineProps<{
  charts: ReportDetail["charts"];
  rows?: ReportDetail["speciesTable"];
  metric: ReportDetail["metric"];
  paper?: boolean;
}>();

const root = ref<HTMLElement | null>(null);
const tips = ref<HTMLElement | null>(null);
onMounted(async () => {
  if (!root.value || !tips.value) return;
  const theme = document.documentElement.dataset.theme;
  for (const el of [root.value, tips.value]) {
    if (theme) el.setAttribute("data-theme", theme);
    else el.removeAttribute("data-theme");
  }
  const { attachTips } = await import("@ctm/report-view");
  attachTips(root.value, tips.value);
});
</script>

<template lang="pug">
  .report-figures.rv(ref="root" :class="{ 'on-paper': paper }")
    //- These SVGs come from the same renderer as the report website.
    //- the tooltip lives in this element, which Vue never redraws; .rv gives it the report colours
    .tipbox(ref="tips")
    figure(v-for="chart in charts" :key="chart.key" data-chart-scroll :aria-label="chart.caption" v-html="themedChartSvg(chart.svg)")
    template(v-if="rows?.length")
      .tablecard(data-chart-scroll)
        h4 物種統計表
        table(:class="{ grouped: !!bySpeciesGroup(rows)[0]?.label }")
          thead
            tr
              th(scope="col") 排名
              th(scope="col") 物種
              th.num(scope="col") 獨立偵測（次）
              th.num(scope="col") {{ metric === "OI" ? "OI（次/1000小時）" : "RAI（次/100台日）" }}
              th.num(scope="col") 出現點位（個）
          tbody(v-for="g in bySpeciesGroup(rows)" :key="g.label ?? ''")
            tr(v-if="g.label")
              th.group(colspan="5" scope="colgroup") {{ g.label }}
            tr(v-for="row in g.rows" :key="row.name")
              td {{ rows.indexOf(row) + 1 }}
              td
                | {{ row.name }}
                span.mark(v-for="b in speciesBadges(row)" :key="b.text" :class="b.kind" :title="b.title" role="img" :aria-label="b.title" v-html="badgeSvg(b)")
                span.sci(v-if="row.scientificName") {{ row.scientificName }}
              td.num {{ row.detections }}
              td.num {{ row.rai ?? "—" }}
              td.num {{ row.deployments }}
      p {{ metric === "OI" ? "OI（出現指數）＝ 獨立偵測次數 ÷ 相機工作小時 × 1000" : "RAI（相對豐度指數）＝ 獨立偵測次數 ÷ 調查努力量（台日）× 100" }}，用來比較不同物種或點位的相對活動量。
      p(v-if="rows.some((r) => speciesBadges(r).length)") {{ BADGE_LEGEND }}

</template>

<style scoped>
.report-figures {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}
figure, .tablecard {
  margin: 0;
  overflow-x: auto;
  border-radius: 12px;
  background: var(--chart-surface);
  box-shadow: 0 1px 2px #0f172a14, 0 4px 14px #0f172a0f;
}
figure :deep(svg) {
  display: block;
  width: 100%;
  height: auto;
  min-width: 560px;
}
.tipbox { display: contents; }
.tablecard { color: var(--ink); padding: 14px 18px; }
.tablecard h4 { margin: 0 0 8px; font-size: 1rem; }
.tablecard table {
  min-width: 470px;
  width: 100%;
  border-collapse: collapse;
  font-size: 1rem;
}
.tablecard th { background: var(--chart-head); text-align: left; }
.tablecard th, .tablecard td { padding: 6px 10px; border-bottom: 1px solid var(--chart-grid); }
.tablecard th.num, .tablecard td.num { text-align: right; font-variant-numeric: tabular-nums; }
.mark { display: inline-block; margin-left: 6px; line-height: 0; vertical-align: middle; }
.mark.alien { color: var(--alien); }
.mark.protected { color: var(--protected); }
/* the same as the report website: a class is a tinted band, its species sit one step in */
.tablecard th.group { background: color-mix(in srgb, var(--accent) 16%, var(--chart-surface)); color: var(--accent); font-size: 1.05rem; letter-spacing: .05em; box-shadow: inset 3px 0 var(--accent); }
.grouped tbody td:first-child { padding-left: 26px; }
.tablecard th:first-child { white-space: nowrap; }
.sci { display: block; font-size: 0.85rem; font-style: italic; color: var(--muted); }
p { margin: 0; font-size: 0.93rem; }
.on-paper figure, .on-paper .tablecard { box-shadow: none; border: 1px solid var(--chart-grid); }
</style>
