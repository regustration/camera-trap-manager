<script setup lang="ts">
import type { ReportDetail } from "@/api";

defineProps<{
  charts: ReportDetail["charts"];
  rows?: ReportDetail["speciesTable"];
  metric: ReportDetail["metric"];
  paper?: boolean;
}>();
</script>

<template lang="pug">
  .report-figures(:class="{ 'on-paper': paper }")
    //- These SVGs come from the same renderer as the Notion output.
    figure(v-for="chart in charts" :key="chart.key" data-chart-scroll :aria-label="chart.caption" v-html="chart.svg")
    template(v-if="rows?.length")
      .tablecard(data-chart-scroll)
        h4 物種統計表
        table
          thead
            tr
              th(scope="col") 排名
              th(scope="col") 物種
              th.num(scope="col") 獨立偵測（次）
              th.num(scope="col") {{ metric === "OI" ? "OI（次/1000小時）" : "RAI（次/100台日）" }}
              th.num(scope="col") 出現點位（個）
          tbody
            tr(v-for="(row, n) in rows" :key="row.name")
              td {{ n + 1 }}
              td
                | {{ row.name }}
                span.alien-tag(v-if="row.alien") 外來種
              td.num {{ row.detections }}
              td.num {{ row.rai ?? "—" }}
              td.num {{ row.deployments }}
      p {{ metric === "OI" ? "OI（出現指數）＝ 獨立偵測次數 ÷ 相機工作小時 × 1000" : "RAI（相對豐度指數）＝ 獨立偵測次數 ÷ 調查努力量（台日）× 100" }}，用來比較不同物種或點位的相對活動量。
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
  background: #fff;
  box-shadow: 0 1px 2px #0f172a14, 0 4px 14px #0f172a0f;
}
figure :deep(svg) {
  display: block;
  width: 100%;
  height: auto;
  min-width: 560px;
}
.tablecard { color: #1f2933; padding: 14px 18px; }
.tablecard h4 { margin: 0 0 8px; font-size: 1rem; }
.tablecard table {
  min-width: 470px;
  width: 100%;
  border-collapse: collapse;
  font-size: .9rem;
}
.tablecard th { background: #f3f8f5; text-align: left; }
.tablecard th, .tablecard td { padding: 6px 10px; border-bottom: 1px solid #e6ebf0; }
.tablecard th.num, .tablecard td.num { text-align: right; font-variant-numeric: tabular-nums; }
.alien-tag { margin-left: 6px; padding: 0 6px; border-radius: 999px; background: #f6e3ef; color: #a3306f; font-size: .72rem; font-weight: 600; }
p { margin: 0; font-size: .85rem; }
.on-paper figure, .on-paper .tablecard { box-shadow: none; border: 1px solid #dde3df; }
</style>
