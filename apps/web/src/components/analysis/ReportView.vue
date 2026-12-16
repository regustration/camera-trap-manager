<script setup lang="ts">
// 製作報告: pick a period -> a draft is made (stats, text, best-rated files of each species) -> edit -> publish to Notion.
// Publishing shares the ORIGINAL files through pCloud public links, so the confirm step lists exactly what goes out.
import { computed, onMounted, reactive, ref, watch } from "vue";
import { ApiError, api, type ReportCandidate, type ReportChartOption, type ReportDetail, type ReportSummary } from "@/api";
import { formatBytes } from "@/lib/format";
import StarRating from "@/components/shared/StarRating.vue";
import { askConfirm } from "@/lib/confirm";
import { toast } from "@/lib/toast";
import VideoDialog from "@/components/tagging/VideoDialog.vue";

const props = defineProps<{ projectId: string; isAdmin: boolean }>();

const STATUS: Record<string, string> = { DRAFT: "草稿", PUBLISHING: "發佈中", PUBLISHED: "已發佈", FAILED: "發佈失敗" };

const list = ref<ReportSummary[]>([]);
const ready = reactive({ notion: false, share: false });
const report = ref<ReportDetail | null>(null);
const candidates = ref<ReportCandidate[]>([]);
const showCandidates = ref(false);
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
const canPublish = computed(() => editable.value && props.isAdmin && !!report.value?.items.length && !dirty.value);

function fail(e: unknown) {
  if (e instanceof ApiError && e.status === 404 && !report.value) localOnly.value = true;
  else if (!(e instanceof ApiError && e.status === 401)) error.value = (e as Error).message;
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
    fail(e);
  }
}

async function open(id: string) {
  loading.value = true;
  error.value = null;
  showCandidates.value = confirming.value = false;
  try {
    const r = await api.report(id);
    report.value = r;
    title.value = r.title;
    body.value = r.bodyText;
  } catch (e) {
    fail(e);
  } finally {
    loading.value = false;
  }
}

async function create() {
  busy.value = true;
  error.value = null;
  try {
    const { id } = await api.createReport(props.projectId, {
      title: form.title.trim() || undefined,
      from: form.from || undefined,
      to: form.to || undefined,
      perSpecies: form.perSpecies,
      charts: form.charts,
      metric: form.metric,
      gap: form.gap,
    });
    await open(id);
    await loadList();
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}

async function saveText() {
  if (!report.value) return;
  busy.value = true;
  error.value = null;
  try {
    await api.updateReport(report.value.id, { title: title.value.trim(), bodyText: body.value });
    report.value.title = title.value.trim();
    report.value.bodyText = body.value;
    toast("已儲存");
    await loadList();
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
    const r = await api.report(report.value.id);
    report.value.metric = r.metric;
    report.value.charts = r.charts;
    report.value.speciesTable = r.speciesTable;
    toast("圖表已改用 " + metric + "；上面的報告文字是建立時產生的，不會跟著變，必要時請自行修改。");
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
    const r = await api.report(report.value.id);
    report.value.summary = r.summary;
    report.value.charts = r.charts;
    report.value.speciesTable = r.speciesTable;
    if (withText) {
      report.value.bodyText = r.bodyText;
      body.value = r.bodyText;
    }
    toast(withText
      ? "統計已用最新資料重算，報告文字也已重新產生。"
      : "統計已用最新資料重算；報告文字沒有變，必要時請自行修改或勾選「同時重新產生文字」。");
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}

async function toggleChart(key: string) {
  if (!report.value || !editable.value) return;
  const on = report.value.chartKeys.includes(key);
  busy.value = true;
  error.value = null;
  try {
    await api.updateReport(report.value.id, { charts: on ? report.value.chartKeys.filter((k) => k !== key) : [...report.value.chartKeys, key] });
    const r = await api.report(report.value.id);
    report.value.chartKeys = r.chartKeys;
    report.value.charts = r.charts;
    report.value.speciesTable = r.speciesTable;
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
    if (showCandidates.value) candidates.value = (await api.reportCandidates(r.id)).candidates;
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
  if (showCandidates.value && report.value) {
    try {
      candidates.value = (await api.reportCandidates(report.value.id)).candidates;
    } catch (e) {
      fail(e);
    }
  }
}

async function publish() {
  if (!report.value) return;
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

// A draft can be deleted by an editor; anything that was published (or got part-way) needs an admin, because deleting
// it first takes the pCloud links and the Notion page back.
const deletable = (r: { status: string }) => r.status === "DRAFT" || (props.isAdmin && (r.status === "FAILED" || r.status === "PUBLISHED"));

async function removeReport(id: string, name: string, status: string, fromEditor = false) {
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
    if (fromEditor) await open(id);
    else await loadList();
    error.value = msg;
  } finally {
    busy.value = false;
  }
}

const back = () => {
  report.value = null;
  error.value = null;
  void loadList();
};
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

onMounted(loadList);
</script>

<template lang="pug">
  section.report
    p.banner(v-if="localOnly" role="status") 「製作報告」只在本機提供，這台伺服器沒有開啟這個功能。
    p.banner.error(v-if="error" role="alert") {{ error }}
    //- ===== list + new =====
    template(v-if="!report && !localOnly")
      .card
        h3 製作新報告
        p.muted.small 會產生統計圖表與報告文字，並自動為每個物種挑出評星最高的 {{ form.perSpecies }} 個檔案。之後可以修改，確認後才會發佈。
        form.row(@submit.prevent="create")
          label
            | 標題（可留白）
            input(v-model="form.title" maxlength="200" placeholder="預設：專案名稱 調查報告")
          label
            | 起始日 
            input(v-model="form.from" type="date")
          label
            | 結束日 
            input(v-model="form.to" type="date")
          label
            | 每物種精選數 
            input(v-model.number="form.perSpecies" type="number" min="1" max="10")
          label
            | 豐度指標 
            select(v-model="form.metric")
              option(value="RAI") RAI（次 / 100 台日）
              option(value="OI") OI 出現指數（次 / 1000 工作小時）
          label(title="同一點位、同一物種的紀錄，彼此間隔在這段時間內就算同一次偵測")
            | 獨立偵測間隔（分鐘） 
            input(v-model.number="form.gap" type="number" min="1" max="1440")
          button.primary(:disabled="busy || !form.gap || (!!form.from && !!form.to && form.from > form.to)") 產生預覽
        fieldset.picker
          legend 要放進報告的圖表
          label.check(v-for="c in catalog" :key="c.key")
            input(type="checkbox" :value="c.key" v-model="form.charts")
            span
              strong {{ c.label }}
              span.muted.small  {{ c.description }}
        p.muted.small(v-if="!ready.notion || !ready.share") 尚未設定：{{ !ready.notion ? "Notion（NOTION_TOKEN、NOTION_PARENT_PAGE_ID）" : "" }} {{ !ready.share ? "pCloud 分享（PCLOUD_ACCESS_TOKEN、PCLOUD_STORAGE_PATH）" : "" }}。可以先做草稿，設定好才能發佈。
      h3 歷史報告
      p.muted(v-if="!list.length") 還沒有報告。
      ul.reports(v-else)
        li(v-for="r in list" :key="r.id")
          button.link(@click="open(r.id)") {{ r.title }}
          span.badge(:class="r.status") {{ STATUS[r.status] }}
          span.muted.small {{ day(r.createdAt) }}
          a(v-if="r.notionUrl" :href="r.notionUrl" target="_blank" rel="noopener noreferrer") Notion
          button.link.danger(v-if="deletable(r)" :disabled="busy" @click="removeReport(r.id, r.title, r.status)") 刪除
    //- ===== editor =====
    template(v-else-if="report")
      p
        button.link(@click="back") ← 回到報告列表
        span.badge(:class="report.status") {{ STATUS[report.status] }}
      p.banner.error(v-if="report.error") {{ report.error }}
      p.muted.small(v-if="!editable") 這份報告已{{ report.status === "PUBLISHING" ? "在發佈中" : "發佈" }}，內容不能再修改；要改請先在下方「撤銷分享並刪除 Notion 頁面」退回草稿。
      .card
        label.report__field
          | 標題
          input(v-model="title" maxlength="200" :disabled="!editable")
        label.report__field
          | 報告文字（第一版由統計自動產生，請自行修改） 
          textarea(v-model="body" rows="12" maxlength="20000" :disabled="!editable")
        button.primary(:disabled="!dirty || busy || !editable" @click="saveText") 儲存文字
        span.muted.small(v-if="dirty") 有未儲存的修改
        button.danger(v-if="deletable(report) && report.status !== 'PUBLISHED'" :disabled="busy" @click="removeReport(report.id, report.title, report.status, true)") 刪除這份草稿
      h3 統計圖表
      fieldset.picker(v-if="editable")
        legend 顯示哪些圖表
        label.check(v-for="c in report.chartCatalog" :key="c.key")
          input(type="checkbox" :checked="report.chartKeys.includes(c.key)" :disabled="busy" @change="toggleChart(c.key)")
          span
            strong {{ c.label }}
            span.muted.small  {{ c.description }}
      p(v-if="editable")
        label.report__field--inline
          | 豐度指標 
          select(:value="report.metric" :disabled="busy" @change="changeMetric(($event.target as HTMLSelectElement).value as 'RAI' | 'OI')")
            option(value="RAI") RAI（次 / 100 台日）
            option(value="OI") OI 出現指數（次 / 1000 工作小時）
        span.muted.small(:title="'獨立偵測間隔在建立報告時決定'")  獨立偵測間隔 {{ report.independenceMin }} 分鐘（建立時決定）
      .refresh(v-if="editable")
        .refresh__row
          button.primary(:disabled="busy || dirty" :title="dirty ? '請先儲存文字' : ''" @click="refreshStats") ↻ 用最新資料重算統計
          label.refresh__opt
            input(v-model="regenText" type="checkbox" :disabled="busy")
            | 同時重新產生報告文字（覆蓋目前文字）
        p.muted.small.refresh__hint 圖表與統計表是建立時的快照，之後新增或修改的標記不會自動納入；精選影像不受影響。
      p.muted(v-if="!report.charts.length && !report.speciesTable.length") 沒有選取任何圖表。
      .charts
        //- the same SVG that is uploaded to Notion; built by our own code from numbers, names are escaped there
        figure(v-for="c in report.charts" :key="c.key" :aria-label="c.caption" v-html="c.svg")
        .tablecard(v-if="report.speciesTable.length")
          h4 物種統計表
          table
            thead
              tr
                th 排名
                th 物種
                th.num 獨立偵測（次）
                th.num {{ report.metric === "OI" ? "OI（次/1000小時）" : "RAI（次/100台日）" }}
                th.num 出現點位（個）
            tbody
              tr(v-for="(s, n) in report.speciesTable" :key="s.name")
                td {{ n + 1 }}
                td {{ s.name }}
                td.num {{ s.detections }}
                td.num {{ s.rai ?? "—" }}
                td.num {{ s.deployments }}
      h3 精選影像（{{ report.items.length }} 個，原始檔共 {{ formatBytes(totalBytes) }}）
      p.muted(v-if="!report.items.length") 沒有已評星的檔案。到「標記事件」為檔案評星，或從下方加入。
      .group(v-for="g in groups" :key="g.name")
        h4 {{ g.name }}
        .report__grid
          figure.item(v-for="i in g.items" :key="i.id" :class="{ gone: i.deleted }")
            //- open the file to check it is the one that goes into the report (photos: the original in a new tab)
            component.open(
              :is="i.type === 'VIDEO' ? 'button' : 'a'"
              v-bind="i.type === 'VIDEO' ? { type: 'button', onClick: () => (playing = i) } : { href: api.streamUrl(i.mediaId), target: '_blank', rel: 'noopener noreferrer' }"
              :disabled="i.deleted || undefined"
              :title="i.type === 'VIDEO' ? '播放影片' : '開啟原始照片'"
            )
              img(v-if="i.hasThumb" :src="api.thumbUrl(i.mediaId)" :alt="i.filename" loading="lazy")
              .nothumb(v-else) {{ i.type === "VIDEO" ? "影片" : "照片" }}
              span.play(v-if="i.type === 'VIDEO'" aria-hidden="true") ▶
            figcaption
              span.fn(:title="i.filename") {{ i.filename }}
              StarRating(:model-value="i.rating" readonly)
              span.muted.small {{ i.type === "VIDEO" ? "影片" : "照片" }} · {{ formatBytes(i.sizeBytes) }}
              button.link.danger(v-if="editable" :disabled="busy" @click="remove(i.mediaId)") 移除
              span.badge.OK(v-if="i.shared") 已分享
      div(v-if="editable")
        button(:disabled="busy" @click="toggleCandidates") {{ showCandidates ? "收起" : "加入其他已評星的檔案" }}
        .report__grid.cands(v-if="showCandidates")
          p.muted(v-if="!candidates.length") 沒有其他已評星的檔案。
          figure.item(v-for="c in candidates" :key="c.mediaId + (c.speciesId ?? '')")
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
              span.muted.small {{ c.speciesName }}
              StarRating(:model-value="c.rating" readonly)
              button.link(:disabled="busy" @click="add(c)") 加入
      //- ===== publish =====
      .card.publish
        template(v-if="report.status === 'PUBLISHED'")
          p
            | 已發佈：
            a(:href="report.notionUrl ?? '#'" target="_blank" rel="noopener noreferrer") 開啟 Notion 頁面
            | 。 頁面預設只有你自己看得到，要讓別人看請在 Notion 用 Share → Publish。
          button.danger(v-if="isAdmin" :disabled="busy" @click="unshare") 撤銷分享並刪除 Notion 頁面（退回草稿）
          button.danger(v-if="isAdmin" :disabled="busy" @click="removeReport(report.id, report.title, report.status, true)") 刪除這份報告
        template(v-else)
          p.muted(v-if="!isAdmin") 發佈會公開分享原始檔，只有專案管理員能執行。
          p.muted(v-else-if="!report.notionReady || !report.shareReady") 尚未設定 Notion 或 pCloud 分享，目前只能編輯草稿。
          template(v-if="!confirming")
            button.primary(
              :disabled="!canPublish || busy || !report.notionReady || !report.shareReady"
              @click="confirming = true"
            ) 確認內容並發佈…
            span.muted.small(v-if="dirty") 請先儲存文字
          .confirm(v-else role="alertdialog" aria-label="確認發佈")
            p
              strong 即將公開分享 {{ report.items.length }} 個原始檔（共 {{ formatBytes(totalBytes) }}）
              | ： 每個檔案會建立一個 pCloud 公開連結，知道連結的人都能下載，流量算在你的 pCloud 帳號。之後可以撤銷。
            ul.small
              li(v-for="i in report.items" :key="i.id") {{ i.speciesName }} · {{ i.filename }}（{{ formatBytes(i.sizeBytes) }}）
            button.primary(:disabled="busy" @click="publish") {{ busy ? "發佈中…（檔案多時需要幾分鐘）" : "確定發佈" }}
            button(:disabled="busy" @click="confirming = false") 取消
    p.muted(v-if="loading") 載入中…
    VideoDialog(
      v-if="playing"
      :media="{ id: playing.mediaId, originalFilename: playing.filename, hasProxy: playing.hasProxy, proxyHeight: playing.proxyHeight, proxySizeBytes: playing.proxySizeBytes, height: playing.height, sizeBytes: playing.sizeBytes, status: playing.status }"
      @close="playing = null"
    )
</template>

<style scoped>
.report {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-width: 960px;
}
.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 12px 16px;
  background: var(--surface);
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-end;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
}
label.report__field--inline {
  flex-direction: row;
  align-items: center;
  gap: 6px;
  display: inline-flex;
}
label.report__field {
  margin-bottom: 10px;
}
textarea {
  background: var(--surface);
  color: inherit;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 8px;
  font: inherit;
  width: 100%;
  box-sizing: border-box;
}
.reports {
  list-style: none;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.reports li {
  display: flex;
  gap: 10px;
  align-items: center;
}
.refresh {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 4px 0 8px;
}
.refresh__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}
.refresh__opt {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
}
.refresh__hint {
  margin: 0;
}
.charts {
  display: grid;
  gap: 16px;
}
.charts figure {
  margin: 0;
  overflow-x: auto;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 2px #0f172a14, 0 4px 14px #0f172a0f;
}
.charts figure :deep(svg) {
  display: block;
  width: 100%;
  height: auto;
  min-width: 560px;
}
.picker {
  border: 1px solid var(--line);
  border-radius: 8px;
  margin: 12px 0 0;
  padding: 8px 12px;
  display: grid;
  gap: 6px;
}
.check {
  flex-direction: row;
  align-items: flex-start;
  gap: 8px;
}
.tablecard {
  background: #fff;
  color: #1f2933;
  border-radius: 12px;
  padding: 14px 18px;
  box-shadow: 0 1px 2px #0f172a14, 0 4px 14px #0f172a0f;
  overflow-x: auto;
}
.tablecard h4 {
  margin: 0 0 8px;
}
.tablecard table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9rem;
}
.tablecard th {
  background: #f3f8f5;
  text-align: left;
}
.tablecard th,
.tablecard td {
  padding: 6px 10px;
  border-bottom: 1px solid #e6ebf0;
}
.tablecard .num {
  text-align: right;
}
.report__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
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
.confirm ul {
  max-height: 180px;
  overflow: auto;
}
.confirm button {
  margin-right: 8px;
}
.cands {
  margin-top: 10px;
}
</style>
