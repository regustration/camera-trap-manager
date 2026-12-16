<script setup lang="ts">
// 製作報告: pick a period -> a draft is made (stats, text, best-rated files of each species) -> edit -> publish to Notion.
// Publishing shares the ORIGINAL files through pCloud public links, so the confirm step lists exactly what goes out.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { ApiError, api, type ReportCandidate, type ReportChartOption, type ReportDetail, type ReportSummary } from "@/api";
import ReportChartCarousel from "./ReportChartCarousel.vue";
import ReportChartFigures from "./ReportChartFigures.vue";
import ReportList from "./ReportList.vue";
import { canDelete, day, period, statusLabels } from "./reportDisplay";
import { formatBytes } from "@/lib/format";
import StarRating from "@/components/shared/StarRating.vue";
import { askConfirm } from "@/lib/confirm";
import { toast } from "@/lib/toast";
import VideoDialog from "@/components/tagging/VideoDialog.vue";

const props = defineProps<{ projectId: string; projectName: string; roleLabel: string; isAdmin: boolean }>();
/** The page header is ours, so the app's ☰ (narrow screens) is too. */
const emit = defineEmits<{ menu: [] }>();

const TABS = [
  { key: "text", label: "文字" },
  { key: "charts", label: "圖表" },
  { key: "media", label: "精選影像" },
  { key: "preview", label: "整份預覽" },
] as const;
type TabKey = (typeof TABS)[number]["key"];
const tab = ref<TabKey>("text");
/** ← / → (and Home / End) move between the tabs, like a native tab strip. */
function onTabKey(e: KeyboardEvent) {
  const at = TABS.findIndex((t) => t.key === tab.value);
  const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : null;
  if (to === null) return;
  e.preventDefault();
  const next = TABS[(to + TABS.length) % TABS.length]!;
  switchTab(next.key);
  void nextTick(() => document.getElementById(`rtab-${next.key}`)?.focus());
}

const createDlg = ref<HTMLDialogElement | null>(null);
const refreshDlg = ref<HTMLDialogElement | null>(null);
const customPeriod = ref(false);
const initial = ref(true);
const saveFailed = ref(false);
const filterSpecies = ref("");
const chartKey = ref("");
const preview = computed(() => tab.value === "preview");

function switchTab(key: TabKey) {
  tab.value = key;
  window.scrollTo(0, 0);
}

const list = ref<ReportSummary[]>([]);
const ready = reactive({ notion: false, share: false });
const report = ref<ReportDetail | null>(null);
const candidates = ref<ReportCandidate[]>([]);
const showCandidates = ref(false);
const loadingCandidates = ref(false);
const loading = ref(false);
const busy = ref(false);
const error = ref<string | null>(null);
const localOnly = ref(false);
const confirming = ref(false);
const catalog = ref<ReportChartOption[]>([]);
const form = reactive({ title: "", from: "", to: "", perSpecies: 3, charts: [] as string[], metric: "RAI" as "RAI" | "OI", gap: 30 });
// Taiwanese reports (OI) merge records within 1 hour; RAI work usually uses 30 minutes.
watch(
  () => form.metric,
  (m) => (form.gap = m === "OI" ? 60 : 30),
);
const title = ref("");
const body = ref("");
/** A video (of the draft, or a candidate to add) being checked in the dialog. */
const playing = ref<(ReportDetail["items"][number] | ReportCandidate) | null>(null);

const dirty = computed(() => !!report.value && (title.value !== report.value.title || body.value !== report.value.bodyText));
function confirmLeave() {
  return !dirty.value || askConfirm({
    title: "放棄尚未儲存的變更？",
    message: ["離開這份報告後，尚未儲存的標題和內文會遺失。"],
    confirmLabel: "放棄變更", cancelLabel: "繼續編輯", danger: true,
  });
}
defineExpose({ confirmLeave });
function warnLeaving(e: BeforeUnloadEvent) {
  if (dirty.value) { e.preventDefault(); e.returnValue = true; }
}
onMounted(() => window.addEventListener("beforeunload", warnLeaving));
onBeforeUnmount(() => window.removeEventListener("beforeunload", warnLeaving));

const editable = computed(() => !!report.value?.editable);
const totalBytes = computed(() => report.value?.items.reduce((s, i) => s + i.sizeBytes, 0) ?? 0);
const groups = computed(() => {
  const m = new Map<string, { name: string; items: ReportDetail["items"] }>();
  for (const i of report.value?.items ?? []) {
    const k = i.speciesId ?? "";
    const g = m.get(k) ?? { name: i.speciesName, items: [] };
    g.items.push(i);
    m.set(k, g);
  }
  return [...m.values()];
});
const speciesNames = computed(() => Array.from(new Set([
  ...groups.value.map((g) => g.name),
  ...(showCandidates.value ? candidates.value.map((c) => c.speciesName) : []),
])));
const displayedGroups = computed(() => groups.value.filter((g) => preview.value || !filterSpecies.value || g.name === filterSpecies.value));
const filteredCandidates = computed(() => candidates.value.filter((c) => !filterSpecies.value || c.speciesName === filterSpecies.value));
const chartOptions = computed(() => {
  const r = report.value;
  if (!r) return [];
  return r.editable ? r.chartCatalog : r.chartCatalog.filter((c) => r.chartKeys.includes(c.key));
});
const selectedChart = computed(() => chartOptions.value.find((c) => c.key === chartKey.value) ?? chartOptions.value[0]);
const includedCharts = computed(() => {
  const r = report.value;
  return r?.charts.filter((c) => r.chartKeys.includes(c.key)) ?? [];
});
const chartToView = computed(() => report.value?.charts.filter((c) => c.key === selectedChart.value?.key) ?? []);
const includedTable = computed(() => report.value?.chartKeys.includes("speciesTable") ? report.value.speciesTable : undefined);
const stamp = new Intl.DateTimeFormat("zh-TW", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const snapshotTime = computed(() => report.value?.snapshotAt ? stamp.format(new Date(report.value.snapshotAt)) : "未記錄");
const invalidPeriod = computed(() => customPeriod.value && ((!form.from && !form.to) || (!!form.to && form.from > form.to)));
const summaryCounts = computed(() => [
  { label: "報告文字", n: body.value.trim() ? 1 : 0, unit: "篇" },
  { label: "圖表與統計表", n: report.value?.chartKeys.length, unit: "項" },
  { label: "精選影像", n: report.value?.items.length, unit: "個" },
]);
/** Why publishing is not possible right now (shown under the header), or null when it is. */
const publishBlock = computed(() => {
  const r = report.value;
  if (!r || !editable.value) return null;
  if (!props.isAdmin) return "發佈會公開分享原始檔，只有專案管理員能執行。";
  if (!r.notionReady || !r.shareReady) return "尚未設定 Notion 或 pCloud 分享，目前只能編輯草稿。";
  if (!r.items.length) return "還沒有精選影像，無法發佈。";
  if (r.items.some((i) => i.deleted)) return "請先移出已失效的精選影像。";
  if (dirty.value) return "請先儲存文字再發佈。";
  return null;
});

// The publish confirmation is a modal: it lists every original file that will be shared.
const publishDlg = ref<HTMLDialogElement | null>(null);
watch(confirming, (on) => {
  const d = publishDlg.value;
  if (!d) return;
  if (on && !d.open) d.showModal();
  else if (!on && d.open) d.close();
});
/** Escape does nothing while a publish is running. */
function onPublishCancel(e: Event) {
  if (busy.value) e.preventDefault();
}

function fail(e: unknown) {
  if (!(e instanceof ApiError && e.status === 401)) error.value = (e as Error).message;
}

async function loadList() {
  try {
    const r = await api.reports(props.projectId);
    list.value = r.reports;
    ready.notion = r.notionReady;
    ready.share = r.shareReady;
    // First load: everything is ticked; later loads keep what the person chose.
    if (!catalog.value.length) form.charts = r.chartCatalog.map((c) => c.key);
    catalog.value = r.chartCatalog;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) localOnly.value = true;
    else fail(e);
  }
}

async function open(id: string) {
  loading.value = true;
  error.value = null;
  showCandidates.value = confirming.value = false;
  filterSpecies.value = chartKey.value = "";
  candidates.value = [];
  saveFailed.value = false;
  try {
    const r = await api.report(id, true);
    report.value = r;
    switchTab(r.editable ? "text" : "preview");
    title.value = r.title;
    body.value = r.bodyText;
  } catch (e) {
    fail(e);
  } finally {
    loading.value = false;
  }
}

async function create() {
  if (busy.value || invalidPeriod.value) return;
  busy.value = true;
  error.value = null;
  try {
    const { id } = await api.createReport(props.projectId, {
      title: form.title.trim() || undefined,
      from: customPeriod.value ? form.from || undefined : undefined,
      to: customPeriod.value ? form.to || undefined : undefined,
      perSpecies: form.perSpecies,
      charts: form.charts,
      metric: form.metric,
      gap: form.gap,
    });
    createDlg.value?.close();
    await open(id);
    await loadList();
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}

async function saveText() {
  const r = report.value;
  if (!r || !title.value.trim() || busy.value) return;
  const changed = { title: title.value.trim(), bodyText: body.value };
  busy.value = true;
  saveFailed.value = false;
  error.value = null;
  try {
    await api.updateReport(r.id, changed);
    r.title = title.value = changed.title;
    r.bodyText = changed.bodyText;
    toast("已儲存");
    await loadList();
  } catch (e) {
    saveFailed.value = true;
    fail(e);
  } finally {
    busy.value = false;
  }
}

async function markReviewed() {
  const r = report.value;
  if (!r || dirty.value || busy.value) return;
  busy.value = true;
  error.value = null;
  try {
    await api.updateReport(r.id, { reviewed: true });
    r.needsReview = false;
    toast("已記錄文字核對結果");
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}

async function changeMetric(metric: "RAI" | "OI") {
  if (!report.value || !editable.value || metric === report.value.metric) return;
  busy.value = true;
  error.value = null;
  try {
    await api.updateReport(report.value.id, { metric });
    const r = await api.report(report.value.id, true);
    report.value.metric = r.metric;
    report.value.charts = r.charts;
    report.value.speciesTable = r.speciesTable;
    report.value.needsReview = r.needsReview;
    toast("已更新圖表指標，原有報告文字已保留。");
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}

const regenText = ref(false);
/** Re-run the statistics with today's data; the featured files and (by default) the text stay as they are. */
async function refreshStats() {
  if (!report.value || !editable.value) return;
  refreshDlg.value?.close();
  if (regenText.value) {
    const ok = await askConfirm({
      title: "重新產生報告文字？",
      message: ["會用最新統計重新產生報告文字，你目前在文字裡的修改會被覆蓋。"],
      confirmLabel: "重算並覆蓋文字",
      danger: true,
    });
    if (!ok) return;
  }
  const withText = regenText.value;
  busy.value = true;
  error.value = null;
  try {
    await api.refreshReport(report.value.id, withText);
    const r = await api.report(report.value.id, true);
    report.value.snapshotAt = r.snapshotAt;
    report.value.needsReview = r.needsReview;
    report.value.summary = r.summary;
    report.value.charts = r.charts;
    report.value.speciesTable = r.speciesTable;
    if (withText) {
      report.value.bodyText = r.bodyText;
      body.value = r.bodyText;
    }
    toast(withText
      ? "統計已用最新資料重算，報告文字也已重新產生。"
      : "統計已更新，請核對原有文字。");
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}

async function toggleChart(key: string, event: Event) {
  const r = report.value;
  if (!r?.editable || busy.value) return;
  const input = event.target as HTMLInputElement;
  const include = input.checked;
  // Keep both checkboxes aligned with the persisted value until the server accepts the change.
  input.checked = r.chartKeys.includes(key);
  const charts = include ? [...r.chartKeys, key] : r.chartKeys.filter((k) => k !== key);
  busy.value = true;
  error.value = null;
  try {
    const saved = await api.updateReport(r.id, { charts });
    r.chartKeys = saved.chartKeys ?? r.chartCatalog.filter((c) => charts.includes(c.key)).map((c) => c.key);
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}

async function setItems(items: Array<{ mediaId: string; speciesId: string | null }>) {
  if (!report.value) return;
  busy.value = true;
  error.value = null;
  try {
    await api.setReportItems(report.value.id, items);
    const r = await api.report(report.value.id);
    report.value.items = r.items;
    if (!groups.value.some((g) => g.name === filterSpecies.value)) filterSpecies.value = "";
    if (showCandidates.value) {
      candidates.value = [];
      candidates.value = (await api.reportCandidates(r.id)).candidates;
    }
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
const keep = () => (report.value?.items ?? []).map((i) => ({ mediaId: i.mediaId, speciesId: i.speciesId }));
const remove = (mediaId: string) => setItems(keep().filter((i) => i.mediaId !== mediaId));
const add = (c: ReportCandidate) => setItems([...keep(), { mediaId: c.mediaId, speciesId: c.speciesId }]);

async function toggleCandidates() {
  showCandidates.value = !showCandidates.value;
  if (!showCandidates.value && !speciesNames.value.includes(filterSpecies.value)) filterSpecies.value = "";
  if (showCandidates.value && report.value) {
    busy.value = true;
    loadingCandidates.value = true;
    candidates.value = [];
    try {
      candidates.value = (await api.reportCandidates(report.value.id)).candidates;
    } catch (e) {
      showCandidates.value = false;
      fail(e);
    } finally {
      loadingCandidates.value = false;
      busy.value = false;
    }
  }
}

async function publish() {
  if (!report.value || !editable.value || busy.value || publishBlock.value) return;
  const id = report.value.id;
  busy.value = true;
  error.value = null;
  try {
    await api.publishReport(id);
    await open(id);
    toast("已發佈到 Notion。請開啟頁面，用 Share → Publish 決定誰能看。");
    await loadList();
  } catch (e) {
    fail(e);
    const msg = error.value;
    await open(id); // shows the FAILED state; keep the message
    error.value = msg;
  } finally {
    busy.value = false;
  }
}

async function unshare() {
  if (!report.value) return;
  const ok = await askConfirm({
    title: "撤銷分享並退回草稿？",
    message: ["會撤銷所有 pCloud 分享連結，並把 Notion 上的頁面移到垃圾桶（Notion 垃圾桶可還原 30 天）。", "報告會退回草稿，可以再修改、重新發佈。"],
    confirmLabel: "撤銷並退回草稿",
    danger: true,
  });
  if (!ok) return;
  const id = report.value.id;
  busy.value = true;
  error.value = null;
  try {
    const r = await api.unshareReport(id);
    await open(id);
    toast(`已撤銷 ${r.revoked} 個 pCloud 分享連結${r.notionTrashed ? "、Notion 頁面已移到垃圾桶" : ""}，報告已退回草稿`);
  } catch (e) {
    fail(e);
    await open(id); // part of it may have been done: show the real state, keep the message
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function removeReport(r: ReportSummary) {
  const { id, title: name, status } = r;
  const fromEditor = !!report.value;
  const message = ["報告內容與精選清單會一併刪除，無法復原（原始檔案不受影響）。"];
  if (status === "PUBLISHED") message.push("這份報告已發佈：會先撤銷所有 pCloud 分享連結，並把 Notion 頁面移到垃圾桶（可在 Notion 垃圾桶還原 30 天）。");
  if (!(await askConfirm({ title: `確定刪除「${name}」？`, message, confirmLabel: "刪除", danger: true }))) return;
  busy.value = true;
  error.value = null;
  try {
    await api.deleteReport(id);
    if (fromEditor) report.value = null;
    await loadList();
    toast(`已刪除「${name}」`);
  } catch (e) {
    fail(e);
    // A published report may be part-way taken back (some links revoked): show the real state and keep the message.
    const msg = error.value;
    if (fromEditor && !dirty.value) await open(id);
    else await loadList();
    error.value = msg;
  } finally {
    busy.value = false;
  }
}

async function back() {
  if (busy.value || !(await confirmLeave())) return;
  window.scrollTo(0, 0);
  report.value = null;
  error.value = null;
  void loadList();
}

onMounted(async () => {
  await loadList();
  initial.value = false;
});
</script>

<template lang="pug">
  section.report
    header.rhead(:class="{ 'list-header': !report }")
      .rhead__top
        button.menu-btn(type="button" aria-label="開啟選單" @click="emit('menu')") ☰
        nav.crumbs(aria-label="目前位置")
          span.crumb-project {{ projectName || "尚無專案" }}
          span.sep(aria-hidden="true") ›
          h1 製作報告
        span.role(v-if="roleLabel") {{ roleLabel }}
      template(v-if="report")
        .rhead__actions
          .actions
            button.link.back-btn(:disabled="busy" @click="back") ← 報告列表
            span.badge(:class="report.status") {{ statusLabels[report.status] }}
          .actions(v-if="editable")
            span.small(role="status" :class="saveFailed && dirty ? 'failure' : 'muted'") {{ dirty ? (saveFailed ? "儲存失敗" : "有未儲存變更") : "✓ 已儲存" }}
            button(:disabled="busy || !dirty || !title.trim()" @click="saveText") 儲存變更
            button.primary(v-if="!preview" @click="switchTab('preview')") 預覽與發佈 →
            button.primary(v-else :disabled="busy || !!publishBlock" :title="publishBlock ?? ''" @click="confirming = true") {{ report.status === "FAILED" ? "重新發佈…" : "確認發佈…" }}
          .actions(v-else-if="report.status === 'PUBLISHED'")
            a.btn.btn--primary(v-if="report.notionUrl" :href="report.notionUrl" target="_blank" rel="noopener noreferrer") 開啟 Notion 頁面 ↗
            button(v-if="isAdmin" :disabled="busy" @click="unshare") 撤銷分享並退回草稿
          button(v-else :disabled="busy || loading" @click="open(report.id)") 更新發佈狀態
        .tabs(role="tablist" aria-label="報告內容" @keydown="onTabKey")
          button.tab(
            v-for="t in TABS"
            :key="t.key"
            type="button"
            role="tab"
            :id="`rtab-${t.key}`"
            :aria-selected="tab === t.key"
            :aria-controls="`rpanel-${t.key}`"
            :tabindex="tab === t.key ? 0 : -1"
            :class="{ on: tab === t.key }"
            @click="switchTab(t.key)"
          )
            | {{ t.label }}
            span.tab__n(v-if="t.key === 'charts'") {{ report.chartKeys.length }}
            span.tab__n(v-if="t.key === 'media'") {{ report.items.length }}
            span.tab__dot(v-if="t.key === 'text' && dirty" title="有未儲存的修改" aria-label="有未儲存的修改")
    p.banner(v-if="localOnly" role="status") 「製作報告」只在本機提供，這台伺服器沒有開啟這個功能。
    p.banner.failure(v-if="error" role="alert") {{ error }}
    p.muted(v-if="initial || loading" role="status") 載入中…
    ReportList(
      v-if="!localOnly && !initial"
      v-show="!report"
      :reports="list"
      :is-admin="isAdmin"
      :busy="busy || loading"
      @create="error = null; createDlg?.showModal()"
      @open="open"
      @remove="removeReport"
    )
    dialog.report-dialog.new-dialog(ref="createDlg" aria-labelledby="create-title" @cancel="onPublishCancel")
      form(@submit.prevent="create")
        h2#create-title 建立報告
        p.muted.small 以專案全部布設產生文字與統計，不套用側欄的批次篩選。建立後可繼續編輯。
        label
          | 報告標題（可留白）
          input(v-model="form.title" maxlength="200" :placeholder="projectName + ' 調查報告'")
        .options
          label.check
            input(type="radio" v-model="customPeriod" :value="false")
            | 全部調查期間
          label.check
            input(type="radio" v-model="customPeriod" :value="true")
            | 自訂日期
        .fields(v-if="customPeriod")
          label
            | 起始日
            input(v-model="form.from" type="date")
          label
            | 結束日
            input(v-model="form.to" type="date")
        p.small.failure(v-if="invalidPeriod") {{ !form.from && !form.to ? "請至少選擇一個日期。" : "起始日不能晚於結束日。" }}
        label
          | 每物種精選數（優先選取評星最高的影像）
          input(v-model.number="form.perSpecies" required type="number" min="1" max="10")
        details.pick
          summary 統計設定 · {{ form.metric }} · {{ form.gap }} 分鐘
          .fields
            label
              | 豐度指標
              select(v-model="form.metric")
                option(value="RAI") RAI（次 / 100 台日）
                option(value="OI") OI（次 / 1000 工作小時）
            label
              | 獨立偵測間隔（分鐘）
              input(v-model.number="form.gap" required type="number" min="1" max="1440")
          p.muted.small 同一點位、同一物種在間隔內算一次偵測。間隔只在建立時設定。
        details.pick
          summary 圖表與統計表（{{ form.charts.length }} ／ {{ catalog.length }}）
          label.check(v-for="c in catalog" :key="c.key")
            input(type="checkbox" :value="c.key" v-model="form.charts")
            span
              strong {{ c.label }}
              span.muted.small  {{ c.description.replaceAll("RAI", form.metric) }}
        p.muted.small(v-if="!ready.notion || !ready.share") 尚未設定 {{ [!ready.notion && "Notion", !ready.share && "pCloud 分享"].filter(Boolean).join("、") }}，仍可建立草稿。
        p.failure(v-if="error" role="alert") {{ error }}
        .dialog-actions
          button(type="button" :disabled="busy" @click="createDlg?.close()") 取消
          button.primary(type="submit" :disabled="busy || invalidPeriod || !form.gap || form.gap < 1 || form.gap > 1440") {{ busy ? "建立中…" : "建立草稿" }}
    template(v-if="report")
      p.banner.failure(v-if="report.error && report.error !== error" role="alert") {{ report.error }}
      p.muted.small(v-if="!editable") {{ report.status === "PUBLISHING" ? "正在發佈，暫時無法編輯。" : "已發佈的報告僅供檢視。專案管理員可撤銷分享並退回草稿。" }}
      p.muted.small(v-else-if="publishBlock && (!dirty || preview)") {{ publishBlock }}
      .review(v-if="report.needsReview && editable")
        span 文字待核對，請確認內文與目前的 {{ report.metric }} 圖表及統計一致。
        button(v-if="tab !== 'text'" @click="switchTab('text')") 查看文字
        button(v-else :disabled="busy || dirty" @click="markReviewed") {{ dirty ? "請先儲存變更" : "已核對文字" }}
      .workspace
        .panel(:id="'rpanel-' + tab" role="tabpanel" :aria-labelledby="'rtab-' + tab")
          template(v-if="tab === 'text'")
            .section-head
              h2 報告文字
              span.small.muted(v-if="editable") 由統計產生，可自由編輯
            label.report__field
              | 報告標題
              input(v-model="title" maxlength="200" :readonly="!editable || busy")
              span.failure(v-if="!title.trim()") 請填寫報告標題。
            label.report__field
              | 內文
              textarea(v-model="body" rows="18" maxlength="20000" :readonly="!editable || busy")
            p.small.muted(v-if="editable") 更新統計時，預設會保留你編輯的文字。
          template(v-else-if="tab === 'charts'")
            .section-head
              h2 圖表與統計
              span.small.muted(v-if="editable" aria-live="polite") 已納入 {{ report.chartKeys.length }} / {{ report.chartCatalog.length }} 項
            .options(v-if="editable")
              label.check
                | 豐度指標
                select(:value="report.metric" :disabled="busy" @change="changeMetric(($event.target as HTMLSelectElement).value as 'RAI' | 'OI')")
                  option(value="RAI") RAI（次 / 100 台日）
                  option(value="OI") OI（次 / 1000 工作小時）
              span.muted.small 獨立偵測間隔 {{ report.independenceMin }} 分鐘（建立時決定）
            ReportChartCarousel(
              v-if="selectedChart"
              :options="chartOptions"
              :model-value="selectedChart.key"
              :editable="editable"
              :included="report.chartKeys.includes(selectedChart.key)"
              :busy="busy"
              @update:model-value="chartKey = $event"
              @toggle="toggleChart(selectedChart.key, $event)"
            )
              ReportChartFigures(
                :charts="chartToView"
                :rows="selectedChart.key === 'speciesTable' ? report.speciesTable : undefined"
                :metric="report.metric"
              )
              p.muted(v-if="selectedChart.key === 'speciesTable' && !report.speciesTable.length") 目前沒有物種統計資料。
            p.muted(v-else) 這份報告沒有納入圖表。
            details.pick(v-if="editable")
              summary 管理圖表
              label.check(v-for="c in report.chartCatalog" :key="c.key")
                input(type="checkbox" :checked="report.chartKeys.includes(c.key)" :disabled="busy" @change="toggleChart(c.key, $event)")
                span
                  strong {{ c.label }}
                  span.muted.small  {{ c.description.replaceAll("RAI", report.metric) }}
          template(v-else-if="tab === 'media'")
            .section-head
              h2 精選影像
              button(v-if="editable" :disabled="busy" @click="toggleCandidates") {{ showCandidates ? "收起候選影像" : "＋ 加入影像" }}
            p.muted.small {{ report.items.length }} 個原始檔，共 {{ formatBytes(totalBytes) }}。發佈時會公開分享原始檔。
            label.check(v-if="speciesNames.length")
              | 篩選物種
              select(v-model="filterSpecies")
                option(value="") 全部物種
                option(v-for="name in speciesNames" :key="name" :value="name") {{ name }}
            p.muted.small(v-if="editable") 變更會立即儲存。移出報告不會刪除原始檔。
            p.muted(v-if="!report.items.length") 目前沒有精選影像。請從已評星的檔案加入，或到「標記事件」評星。
            h3(v-if="showCandidates") 可加入的影像
            p.muted(v-if="loadingCandidates" role="status") 載入候選影像中…
            .report__grid.cands(v-else-if="showCandidates")
              p.muted(v-if="!filteredCandidates.length") 目前篩選下沒有其他已評星的檔案。
              figure.item(v-for="c in filteredCandidates" :key="c.mediaId + (c.speciesId ?? '')")
                component.open(
                  :is="c.type === 'VIDEO' ? 'button' : 'a'"
                  v-bind="c.type === 'VIDEO' ? { type: 'button', onClick: () => (playing = c) } : { href: api.streamUrl(c.mediaId), target: '_blank', rel: 'noopener noreferrer' }"
                  :title="c.type === 'VIDEO' ? '播放影片' : '開啟原始照片'"
                )
                  img(v-if="c.hasThumb" :src="api.thumbUrl(c.mediaId)" :alt="c.filename" loading="lazy")
                  .nothumb(v-else) {{ c.type === "VIDEO" ? "影片" : "照片" }}
                  span.play(v-if="c.type === 'VIDEO'" aria-hidden="true") ▶
                figcaption
                  span.fn(:title="c.filename") {{ c.filename }}
                  span.muted.small {{ c.speciesName }} · {{ day(c.takenAt) }} · {{ formatBytes(c.sizeBytes) }}
                  StarRating(:model-value="c.rating" readonly)
                  button.link(:disabled="busy" @click="add(c)") 加入
          .section-head(v-else)
            h2 整份預覽
            span.small.muted Notion 排版可能略有差異
          .report-content(v-if="preview || tab === 'media'" :class="{ paper: preview }")
            template(v-if="preview")
              h2 {{ title }}
              h3 調查摘要
              p.prose {{ body }}
              h3(v-if="includedCharts.length") 統計圖表
              ReportChartFigures(v-if="includedCharts.length || includedTable?.length" :charts="includedCharts" :rows="includedTable" :metric="report.metric" paper)
            template(v-if="preview || tab === 'media'")
              h3(v-if="preview && report.items.length") 精選影像
              p.small(v-if="preview && report.items.length") 發佈後每筆影像會附上 pCloud 原始檔下載連結。
              .group(v-for="g in displayedGroups" :key="g.name")
                h4 {{ g.name }}（{{ g.items.length }}）
                .report__grid
                  figure.item(v-for="i in g.items" :key="i.id" :class="{ gone: i.deleted }")
                    //- open the file to check it is the one that goes into the report (photos: the original in a new tab)
                    component.open(
                      :is="i.type === 'VIDEO' ? 'button' : 'a'"
                      v-bind="i.type === 'VIDEO' ? { type: 'button', onClick: () => (playing = i) } : { href: i.deleted ? undefined : api.streamUrl(i.mediaId), target: '_blank', rel: 'noopener noreferrer' }"
                      :disabled="i.deleted || undefined"
                      :title="i.type === 'VIDEO' ? '播放影片' : '開啟原始照片'"
                    )
                      img(v-if="i.hasThumb" :src="api.thumbUrl(i.mediaId)" :alt="i.filename" loading="lazy")
                      .nothumb(v-else) {{ i.type === "VIDEO" ? "影片" : "照片" }}
                      span.play(v-if="i.type === 'VIDEO'" aria-hidden="true") ▶
                    figcaption
                      span.fn(:title="i.filename") {{ i.filename }}
                      span.muted.small(v-if="i.takenAt") {{ day(i.takenAt) }}
                      span.badge.FAILED(v-if="i.deleted") 檔案已失效
                      StarRating(:model-value="i.rating" readonly)
                      span.muted.small {{ i.type === "VIDEO" ? "影片" : "照片" }} · {{ formatBytes(i.sizeBytes) }}
                      button.link.danger(v-if="editable && !preview" :disabled="busy" @click="remove(i.mediaId)") 移出報告
                      span.badge.OK(v-if="i.shared") 已分享
        aside.report-summary(aria-label="報告摘要")
          h2 報告摘要
          dl
            dt 調查範圍
            dd 本專案全部布設
            dt 調查期間
            dd {{ period(report) }}
            dt 豐度指標
            dd {{ report.metric }}
              small.muted  {{ report.metric === "OI" ? "次／1000 工作小時" : "次／100 台日" }}
            dt 獨立偵測間隔
            dd {{ report.independenceMin }} 分鐘
          .summary-part
            h3 報告內容
            .summary-line(v-for="entry in summaryCounts" :key="entry.label")
              span(aria-hidden="true") {{ entry.n ? "✓" : "–" }}
              | {{ entry.label }}
              small.muted {{ entry.n }} {{ entry.unit }}
          .summary-part
            .stamp 統計資料快照
              .muted.small {{ snapshotTime }}
            button.refresh-btn(v-if="editable" :disabled="busy || dirty" @click="regenText = false; refreshDlg?.showModal()") ↻ 更新統計
            p.small.muted(v-if="dirty") 請先儲存文字再更新統計。
            p.small.muted 報告涵蓋全專案，不套用側欄的批次篩選。
          details.summary-part(v-if="canDelete(report, isAdmin)")
            summary 更多操作
            button.link.danger(:disabled="busy" @click="removeReport(report)") {{ report.status === "DRAFT" ? "刪除這份草稿" : "刪除這份報告" }}
    dialog.report-dialog(ref="refreshDlg" aria-labelledby="refresh-title")
      h2#refresh-title 更新報告統計
      p.muted.small 使用最新標記重算，保留原調查期間、偵測間隔與精選影像。
      label.check
        input(type="radio" v-model="regenText" :value="false")
        | 只更新統計與圖表，保留目前文字
      label.check
        input(type="radio" v-model="regenText" :value="true")
        | 同時重新產生文字（會覆蓋目前文字）
      .dialog-actions
        button(@click="refreshDlg?.close()") 取消
        button.primary(:disabled="busy || dirty" @click="refreshStats") {{ regenText ? "下一步，確認覆蓋…" : "更新統計" }}
    //- publishing shares the ORIGINAL files, so the confirmation lists exactly what goes out
    dialog.report-dialog.pubdlg(
      v-if="report"
      ref="publishDlg"
      aria-labelledby="pub-title"
      @cancel="onPublishCancel"
      @close="confirming = false"
      @click.self="!busy && (confirming = false)"
    )
      h2#pub-title 確認發佈與原始檔分享
      p 會在 Notion 建立「{{ report.title }}」，頁面可見性依 Notion 分享設定而定。
      p.warning(v-if="report.needsReview") 報告文字尚未核對。
      p
        strong 即將公開分享 {{ report.items.length }} 個原始檔（共 {{ formatBytes(totalBytes) }}）
        | ： 每個檔案會建立一個 pCloud 公開連結，知道連結的人都能下載，流量算在你的 pCloud 帳號。之後可以撤銷。
      ul.small
        li(v-for="i in report.items" :key="i.id") {{ i.speciesName }} · {{ i.filename }}（{{ formatBytes(i.sizeBytes) }}）
      .dialog-actions
        button(autofocus :disabled="busy" @click="confirming = false") 取消
        button.primary(:disabled="busy || !!publishBlock" @click="publish") {{ busy ? "發佈中…（檔案多時需要幾分鐘）" : "確定發佈" }}
    VideoDialog(
      v-if="playing"
      :media="{ id: playing.mediaId, originalFilename: playing.filename, hasProxy: playing.hasProxy, proxyHeight: playing.proxyHeight, proxySizeBytes: playing.proxySizeBytes, height: playing.height, sizeBytes: playing.sizeBytes, status: playing.status }"
      @close="playing = null"
    )
</template>


<style scoped>
.report {
  max-width: 960px;
  container: report / inline-size;
}
.report, .panel, .report-content, .new-dialog form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
h1, h2, h3, h4, p, dl, dd { margin: 0; }
h2, h3, h4 { font-size: 1rem; }
.small { font-size: .85rem; }
.failure, .report .link.danger { color: var(--danger); }
.warning { color: var(--suspect); }
.banner, .review { padding: 10px 14px; border-radius: 8px; background: var(--surface); overflow-wrap: anywhere; }
.review { color: var(--suspect); background: var(--suspect-bg); font-size: .9rem; }
.report :deep(.badge.DRAFT), .report :deep(.badge.PUBLISHING) { color: var(--suspect); background: var(--suspect-bg); }
.report :deep(.badge.PUBLISHED) { color: var(--ok); background: var(--ok-bg); }
.report :deep(.badge.FAILED) { color: var(--danger); background: color-mix(in srgb, var(--danger) 12%, transparent); }
.rhead { position: sticky; top: 0; z-index: 5; background: var(--bg); }
.rhead__top, .rhead__actions, .actions, .options, .section-head, .review, .dialog-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.rhead__top { padding: 16px 0 14px; }
.list-header .rhead__top { padding-bottom: 2px; } /* 14px including the report's 12px gap */
.rhead__actions, .section-head, .review { justify-content: space-between; }
.rhead__actions { margin-bottom: 14px; }
.actions, .section-head { gap: 8px; }
.back-btn { padding-left: 0; }
.crumbs { flex: 1; display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; min-width: 0; }
.crumbs h1 { font-size: 1.25rem; }
.sep { color: var(--muted); opacity: .6; }
.crumb-project { color: var(--accent); font-weight: 700; overflow-wrap: anywhere; }
.role { padding: 1px 8px; border-radius: 999px; background: var(--corrected-bg); color: var(--corrected); font-size: .75rem; font-weight: 600; }
.menu-btn { display: none; }
@media (max-width: 900px) { .menu-btn { display: inline-block; } }
.tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--line); }
.tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border: none;
  border-bottom: 3px solid transparent;
  margin-bottom: -1px; /* the active underline covers the hairline */
  border-radius: 6px 6px 0 0;
  background: none;
  color: var(--muted);
  font-weight: 600;
  white-space: nowrap;
}
.tab:hover {
  color: var(--text);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}
.tab.on {
  color: var(--accent);
  border-bottom-color: var(--accent);
}
.tab__n {
  padding: 0 7px;
  border-radius: 999px;
  background: var(--line);
  color: var(--text);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
}
.tab__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--suspect);
}

.workspace { display: grid; grid-template-columns: minmax(0, 1fr) 216px; align-items: start; gap: 16px; }
.report-summary { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
dt { font-size: .85rem; color: var(--muted); margin: 12px 0 4px; }
dd small, .summary-line small { font-size: .8rem; }
dd small { margin-left: 4px; }
.summary-part { border-top: 1px solid var(--line); margin-top: 14px; padding-top: 14px; }
.summary-line { display: flex; gap: 6px; font-size: .9rem; align-items: center; margin: 10px 0; }
.summary-line span { color: var(--accent); }
.summary-line small { margin-left: auto; }
.stamp { font-size: .9rem; }
.stamp .small { margin-top: 4px; }
.refresh-btn { width: 100%; margin-top: 12px; }
.summary-part p, .summary-part button.link { margin-top: 12px; line-height: 1.5; }
.summary-part summary { font-size: .85rem; color: var(--muted); }
label { display: flex; flex-direction: column; gap: 4px; font-size: .9rem; min-width: 0; }
input, select { min-width: 0; max-width: 100%; }
input[type="radio"], input[type="checkbox"] { accent-color: var(--accent); }
.report__field { margin-bottom: 10px; }
textarea { background: var(--surface); border: 1px solid var(--line); border-radius: 6px; padding: 8px; resize: vertical; width: 100%; }
.check { flex-direction: row; align-items: center; gap: 8px; }
.check select { max-width: 100%; flex-shrink: 1; }
.pick { border-block: 1px solid var(--line); padding: 8px 0; }
summary { cursor: pointer; font-weight: 600; }
.pick .check { margin-top: 8px; align-items: flex-start; }
.pick .check input { flex: none; }
.fields { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 196px),1fr)); gap: 12px; }
.pick .fields { margin: 12px 0; }
.report-dialog { width: min(520px,92vw); border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--text); padding: 18px 20px; overflow-wrap: anywhere; }
.report-dialog::backdrop { background: rgb(0 0 0 / .5); }
.report-dialog > * + * { margin-top: 12px; }
.report-dialog h2 { font-size: 1.05rem; }
.report-dialog p { line-height: 1.5; }
.new-dialog, .pubdlg { width: min(580px,92vw); }
.dialog-actions { justify-content: flex-end; gap: 8px; }
.pubdlg ul { max-height: 220px; overflow: auto; padding-left: 20px; line-height: 1.6; }
.paper { background: #fff; color: #19211d; padding: 24px; border-radius: 8px; overflow-wrap: anywhere; gap: 16px; }
.paper h2 { font-size: 1.5rem; }
.paper h3 { font-size: 1.125rem; }
.paper .prose { font-size: .9rem; line-height: 1.6; white-space: pre-wrap; }
.paper .item { background: #fff; border-color: #dde3df; }
.paper .muted { color: #5d6962; }
.group h4 { margin-bottom: 12px; }
@container report (max-width: 610px) {
  .workspace { grid-template-columns: minmax(0, 1fr); }
  .report-summary dl { display: grid; grid-template-columns: auto 1fr; gap: 10px 12px; margin-top: 12px; }
  dt { margin: 0; }
  .paper { padding: 14px; }
}
@container report (max-width: 475px) {
  .rhead { position: static; }
  .tabs { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); }
  .tab { justify-content: center; padding: 7px 4px; }
  .role { display: none; }
  .check { flex-wrap: wrap; }
  .pick .check { flex-wrap: nowrap; }
  .rhead__actions .actions:last-child { width: 100%; }
  .actions .small { flex-basis: 100%; }
}
.report__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 190px), 1fr));
  gap: 10px;
}
.item {
  margin: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  background: var(--surface);
}
.item.gone {
  opacity: 0.5;
}
.open {
  position: relative;
  display: block;
  width: 100%;
  padding: 0;
  border: none;
  background: none;
  border-radius: 0;
  cursor: pointer;
}
.open[disabled] {
  cursor: default;
}
.play {
  position: absolute;
  inset: 0;
  margin: auto;
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: rgb(0 0 0 / 0.55);
  color: #fff;
  font-size: 0.9rem;
  pointer-events: none;
  transition: background 0.15s;
}
.open:hover .play {
  background: var(--accent);
}
.item img,
.nothumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  display: block;
  background: #0001;
}
.nothumb {
  display: grid;
  place-items: center;
}
figcaption {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
  padding: 6px 8px;
}
.fn {
  flex: 1 0 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.85rem;
}
.cands {
  margin-top: 10px;
}
</style>
