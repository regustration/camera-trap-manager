<script setup lang="ts">
import { computed, ref } from "vue";
import type { ReportSummary, ReportStatus } from "@/api";
import { canDelete, day, period, statusLabels } from "./reportDisplay";

const props = defineProps<{ reports: ReportSummary[]; isAdmin: boolean; busy: boolean }>();
const emit = defineEmits<{ open: [id: string]; create: []; remove: [report: ReportSummary] }>();
const filter = ref<ReportStatus | "all">("all");
const query = ref("");
const recent = computed(() => props.reports.find((r) => r.status === "DRAFT"));
const matches = computed(() => props.reports.filter((r) => r.title.toLowerCase().includes(query.value.trim().toLowerCase())));
const filters = computed(() => [
  { key: "all" as const, label: "全部", count: matches.value.length },
  ...(["DRAFT", "PUBLISHED", "PUBLISHING", "FAILED"] as const).map((key) => ({
    key, label: statusLabels[key], count: matches.value.filter((r) => r.status === key).length,
  })).filter((f) => f.count || f.key === filter.value || f.key === "DRAFT" || f.key === "PUBLISHED"),
]);
const visible = computed(() => matches.value.filter((r) => filter.value === "all" || r.status === filter.value));
</script>

<template lang="pug">
  section.report-list
    .list-tools
      h2 報告列表
      button.primary(type="button" :disabled="busy" @click="emit('create')") ＋ 建立報告
    .recent(v-if="recent")
      .recent-icon(aria-hidden="true")
        svg(width="20" height="20" viewBox="0 0 24 24")
          path(d="M14 2H5a1 1 0 0 0-1 1v18a1 1 0 0 0 1 1h7M14 2v6h6l-6-6ZM8 12h4m-4 4h2m4 5 1-4 5-5 3 3-5 5-4 1Z")
      .report-name
        small 最近的草稿
        strong {{ recent.title }}
        span.muted {{ period(recent) }} · {{ day(recent.createdAt) }} 建立
      button(type="button" :disabled="busy" @click="emit('open', recent.id)") 繼續編輯 →
    template(v-if="reports.length")
      .list-tools
        .filters(role="group" aria-label="報告狀態")
          button(v-for="f in filters" :key="f.key" type="button" :aria-pressed="filter === f.key" @click="filter = f.key")
            | {{ f.label }}
            span {{ f.count }}
        label.search-box
          svg(width="18" height="18" viewBox="0 0 24 24" aria-hidden="true")
            circle(cx="10" cy="10" r="7")
            path(d="m15 15 6 6")
          input(type="search" aria-label="搜尋報告名稱" placeholder="搜尋報告名稱" v-model="query")
      .report-rows(v-if="visible.length" role="table" aria-label="專案報告")
        .report-row.row-head(role="row")
          span(role="columnheader") 報告名稱／調查期間
          span(role="columnheader") 狀態
          span(role="columnheader") 建立日期
          span(role="columnheader") 操作
        .report-row(v-for="r in visible" :key="r.id" role="row")
          .report-entry(role="cell")
            svg(width="18" height="18" viewBox="0 0 24 24" aria-hidden="true")
              path(d="M14 2H5v20h14V7l-5-5ZM14 2v6h5M8 12h8m-8 4h6")
            .report-name
              button.report-title(:disabled="busy" @click="emit('open', r.id)") {{ r.title }}
              span.muted {{ period(r) }}
          div(role="cell")
            span.badge(:class="r.status") {{ statusLabels[r.status] }}
          time.muted(role="cell" :datetime="r.createdAt") {{ day(r.createdAt) }}
          .report-ops(role="cell")
            button.link(:disabled="busy" @click="emit('open', r.id)") {{ r.status === "DRAFT" || r.status === "FAILED" ? "編輯" : "檢視" }} ↗
            a(v-if="r.notionUrl" :href="r.notionUrl" aria-label="開啟 Notion 頁面" title="開啟 Notion 頁面" target="_blank" rel="noopener noreferrer")
              svg(width="18" height="18" viewBox="0 0 24 24" aria-hidden="true")
                path(d="M10 4H4v16h16v-6M14 3h7v7m0-7L10 14")
            button.trash-btn(v-if="canDelete(r, isAdmin)" :aria-label="'刪除「' + r.title + '」'" title="刪除" :disabled="busy" @click="emit('remove', r)")
              svg(width="17" height="17" viewBox="0 0 24 24" aria-hidden="true")
                path(d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7")
      p.muted(role="status") {{ visible.length ? "共 " + visible.length + " 份報告" : "沒有符合條件的報告。" }}
    p.muted(v-else-if="!busy") 還沒有報告。建立第一份草稿，系統會產生報告文字、圖表與精選影像。
</template>

<style scoped>
.report-list, .report-name { display: flex; flex-direction: column; gap: 12px; }
h2, p { margin: 0; font-size: 1rem; }
.list-tools, .recent, .filters, .report-entry, .report-ops, .search-box {
  display: flex; align-items: center; flex-wrap: wrap; gap: 12px;
}
.list-tools { justify-content: space-between; }
.recent, .report-rows { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; }
.recent { padding: 14px 16px; margin-bottom: 4px; }
.recent-icon { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 8px; background: var(--ok-bg); color: var(--accent); }
svg { flex: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; fill: none; }
.report-name { min-width: 0; gap: 4px; overflow-wrap: anywhere; align-items: flex-start; }
.recent .report-name { flex: 1 1 216px; }
.report-name small { color: var(--accent); }
.report-name small, .report-name span, p { font-size: .85rem; }
.filters { gap: 4px; }
.filters button, .report-title, .trash-btn { background: none; border: none; padding: 0; }
.filters button { padding: 6px 10px; color: var(--muted); }
.filters button[aria-pressed="true"] { color: var(--accent); background: var(--ok-bg); font-weight: 600; }
.filters span { margin-left: 6px; font-size: .75rem; padding: 0 7px; background: var(--line); color: var(--text); border-radius: 999px; }
.search-box { width: min(100%, 210px); flex-wrap: nowrap; position: relative; }
.search-box svg { position: absolute; left: 8px; color: var(--muted); }
.search-box input { width: 100%; min-width: 0; padding-left: 34px; }
.report-row { display: grid; grid-template-columns: minmax(0,1fr) 76px 104px 128px; gap: 12px; align-items: center; padding: 8px 10px; }
.report-row + .report-row { border-top: 1px solid var(--line); }
.row-head { font-size: .8rem; font-weight: 600; color: var(--muted); }
.report-entry { flex-wrap: nowrap; gap: 10px; }
.report-entry svg, .report-ops a, .trash-btn { color: var(--muted); }
.report-title { font-weight: 600; text-align: left; overflow-wrap: anywhere; }
.report-title:hover, .report-ops a:hover { color: var(--accent); }
.report-ops { gap: 2px; }
.report-ops a, .trash-btn { padding: 6px; display: inline-flex; }
.trash-btn:hover { color: var(--danger); }
time { font-size: .9rem; font-variant-numeric: tabular-nums; }
@container report (max-width: 655px) {
  .report-row { grid-template-columns: minmax(0,1fr) auto; gap: 8px; }
  .row-head, .report-entry svg, .recent-icon { display: none; }
  .report-row > :nth-child(even) { justify-self: end; }
  .search-box { width: 100%; }
  .filters button { font-size: .9rem; padding: 6px; }
}
</style>
