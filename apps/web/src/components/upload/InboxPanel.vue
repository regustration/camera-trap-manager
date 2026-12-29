<script setup lang="ts">
import { siteName } from "@ctm/core/site";
// 收件匣: files the worker found in the inbox folder. A person says which deployment each batch (one SD card) belongs to;
// after that the worker imports it. See docs/inbox-design.md.
import { computed, onBeforeUnmount, onMounted, reactive, ref, defineAsyncComponent } from "vue";
import { ApiError, type Camera, type DeploymentSummary, type InboxBatch, type InboxResponse, type RecoveryItem, api } from "@/api";
import PlacementFields from "./PlacementFields.vue";
import { type DayClash, dayClashOf, waitingVisitFor } from "@/lib/trips";
import { ago } from "@/lib/project/calendar";
import { formatBytes } from "@/lib/format";
import DateField from "@/components/shared/DateField.vue";
import { dayUnfinished } from "@/lib/dateModel";
import type { DateFieldState } from "@/lib/dates";
import { INBOX_STATUS_LABEL, assignHint, defaultDeploymentId, deploymentChoices, folderLabel, inboxOverview, scannerStale, syncNote, today } from "@/lib/upload/inbox";
const UiSelect = defineAsyncComponent(() => import("@/components/shared/UiSelect.vue"));

const props = defineProps<{
  projectId: string;
  projectName: string;
  deployments: DeploymentSummary[];
  /** Why the last "check suspect files" jump was refused (stale batch); the page stays here. */
  reviewError?: string | null;
}>();
const emit = defineEmits<{ close: []; changed: []; review: [deploymentId: string, batchId: string]; "dismiss-review-error": [] }>();

const POLL_MS = 5000;
const data = ref<InboxResponse | null>(null);
const error = ref<string | null>(null);
const picked = reactive<Record<string, string>>({}); // batch id -> chosen deployment id
const retrievedOn = reactive<Record<string, string>>({}); // batch id -> the day the card was collected
const dayState = reactive<Record<string, DateFieldState>>({}); // and whether that day field is a whole day
// This placement. Only what the person changed is kept; otherwise the chosen deployment's defaults show through.
const cameras = ref<Camera[]>([]);
const startPick = reactive<Record<string, string | null>>({}); // batch id -> start day
const startState = reactive<Record<string, DateFieldState>>({});
const cameraPick = reactive<Record<string, string>>({}); // batch id -> camera id
const startOf = (b: InboxBatch) => (b.id in startPick ? startPick[b.id]! : (data.value?.defaults[picked[b.id] ?? ""]?.startedOn ?? null));
const cameraOf = (b: InboxBatch) => cameraPick[b.id] ?? data.value?.defaults[picked[b.id] ?? ""]?.cameraId ?? "";
const startTooLate = (b: InboxBatch) => {
  const start = startOf(b);
  return !!start && !!retrievedOn[b.id] && start > retrievedOn[b.id]!;
};
async function loadCameras() {
  try {
    cameras.value = await api.cameras(props.projectId);
  } catch (e) {
    error.value = (e as Error).message;
  }
}
const busy = reactive<Record<string, boolean>>({});
const notes = reactive<Record<string, string>>({}); // per-batch message (e.g. someone else assigned it first)
const now = ref(Date.now());
// Collected inspections still waiting for their card: the chosen deployment's oldest one is offered as the link.
const waiting = ref<RecoveryItem[]>([]);
const linkVisit = reactive<Record<string, boolean>>({}); // batch id -> tie it to the waiting visit (default yes)
const clashes = reactive<Record<string, DayClash | undefined>>({});
const visitFor = (b: InboxBatch) => (picked[b.id] ? waitingVisitFor(waiting.value, picked[b.id]!) : null);
async function loadWaiting() {
  try {
    waiting.value = (await api.recovery(props.projectId)).pending;
  } catch {
    waiting.value = []; // the inbox still works without the link
  }
}
let timer: ReturnType<typeof setInterval> | undefined;
let loading = false;

async function load() {
  if (loading) return;
  loading = true;
  try {
    const before = data.value?.batches.filter((b) => b.status === "REVIEW" || b.status === "PROCESSING").length ?? 0;
    const [inbox] = await Promise.all([api.inbox(props.projectId), loadWaiting()]);
    data.value = inbox;
    error.value = null;
    // An unset v-model shows a blank select; "" selects the disabled placeholder option instead.
    // Preselect only when it is unambiguous (see defaultDeploymentId); the person still presses the button.
    for (const b of data.value.batches) {
      if (!(b.id in picked)) picked[b.id] = b.status === "PENDING_ASSIGN" ? defaultDeploymentId(props.deployments, b) : "";
      if (!(b.id in retrievedOn)) retrievedOn[b.id] = today();
    }
    // Something finished while the page was open: the file list elsewhere is out of date.
    const after = data.value.batches.filter((b) => b.status === "REVIEW" || b.status === "PROCESSING").length;
    if (after !== before) emit("changed");
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading = false;
    now.value = Date.now();
  }
}

onMounted(() => {
  void loadCameras();
  void load();
  timer = setInterval(load, POLL_MS);
});
onBeforeUnmount(() => clearInterval(timer));

const choicesFor = (b: InboxBatch) => deploymentChoices(props.deployments, b);
const fitCount = (b: InboxBatch) => choicesFor(b).filter((c) => c.fits).length;

/** What to say about the chosen deployment: the card's dates, and how they sit after the deployment's previous card. */
const hintFor = (b: InboxBatch) => {
  const dep = props.deployments.find((d) => d.id === picked[b.id]);
  return dep ? assignHint(b, dep, data.value?.previous[dep.id]) : null;
};
const mmdd = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
const dayRange = (a: string, z: string) => (a === z ? mmdd(a) : `${mmdd(a)}–${mmdd(z)}`);

async function assign(b: InboxBatch, confirmed = false) {
  const dep = picked[b.id];
  if (!dep || busy[b.id]) return;
  busy[b.id] = true;
  delete notes[b.id];
  clashes[b.id] = undefined;
  const v = visitFor(b);
  const link = v && linkVisit[b.id] !== false ? { visitId: v.id, ...(confirmed ? { confirmDateMismatch: true } : {}) } : undefined;
  try {
    const placement = { startedOn: startOf(b) ?? undefined, cameraId: cameraOf(b) || undefined };
    await api.assignInboxBatch(b.id, dep, retrievedOn[b.id] || undefined, link, placement);
    await load();
  } catch (e) {
    const clash = e instanceof ApiError ? dayClashOf(e.body) : null;
    if (clash) {
      clashes[b.id] = clash;
      return;
    }
    notes[b.id] = e instanceof ApiError && e.status === 409 ? "這個批次剛剛已經被別人指派了，已重新整理。" : e instanceof Error ? e.message : String(e);
    await load();
  } finally {
    busy[b.id] = false;
  }
}
/** Choosing a deployment that has a waiting inspection: the collection day follows that inspection. */
function onPick(b: InboxBatch) {
  // another deployment has other defaults
  delete startPick[b.id];
  delete cameraPick[b.id];
  const v = visitFor(b);
  if (v?.actualOn) retrievedOn[b.id] = v.actualOn;
}

const range = (b: InboxBatch) => {
  if (!b.mtimeFrom || !b.mtimeTo) return "—";
  const f = (iso: string) => new Date(iso).toLocaleDateString();
  return f(b.mtimeFrom) === f(b.mtimeTo) ? f(b.mtimeFrom) : `${f(b.mtimeFrom)} – ${f(b.mtimeTo)}`;
};
const pct = (b: InboxBatch) => (b.progress.total ? Math.round((b.progress.done / b.progress.total) * 100) : 0);
const place = (b: InboxBatch) => `${b.camera ?? "—"}${b.locationName ? ` · ${b.locationName}` : ""}`;

const sync = computed(() => syncNote(data.value?.sync, now.value));
const stale = computed(() => scannerStale(data.value?.scan?.scannedAt, now.value));
const overview = computed(() => inboxOverview(data.value?.scan, data.value?.batches ?? [], now.value));
const pending = computed(() => data.value?.batches.filter((b) => b.status === "PENDING_ASSIGN") ?? []);
const others = computed(() => data.value?.batches.filter((b) => b.status !== "PENDING_ASSIGN") ?? []);
</script>

<template lang="pug">
  section.panel(aria-label="收件匣")
    header
      h2
        | 收件匣 
        span.muted · {{ projectName }}
      button.link(@click="emit('close')") 關閉
    p.muted.intro
      | 把 SD 卡的內容複製到收件匣資料夾的 
      code {{ projectName }}/任意資料夾/
      |  底下（一張卡一個資料夾）， 系統偵測到新檔案後會出現在這裡，選好布設就會開始匯入。檔案處理完會從收件匣移走。
    p.err(v-if="reviewError" role="alert")
      | {{ reviewError }}
      button.link(@click="emit('dismiss-review-error')") 知道了，留在收件匣
    p.err(v-if="error" role="alert")
      | 無法載入：{{ error }} 
      button.link(@click="load") 重試
    p.muted(v-else-if="!data") 載入中…
    template(v-else)
      //- three different things, kept apart: not scanned yet / waiting for a person / warned when it was imported
      ul.inbox-states(aria-label="收件匣狀態")
        li(:class="{ warn: overview.scan !== 'fresh' }")
          strong {{ overview.scan === "never" ? "尚未掃描" : overview.scan === "stale" ? "掃描太久沒更新" : "掃描正常" }}
          span.muted.small {{ overview.scan === "fresh" ? "新放進來的檔案會陸續出現" : "新放進來的檔案可能還沒出現" }}
        li(:class="{ warn: overview.waiting }")
          strong 等待指派 {{ overview.waiting }}
          span.muted.small {{ overview.waiting ? "要選布設後才會開始匯入" : "沒有等你指派的批次" }}
        li(v-if="overview.working")
          strong 匯入中 {{ overview.working }}
          span.muted.small 背景程式處理中
        li(:class="{ warn: overview.warned }")
          strong 匯入時有時間警示 {{ overview.warned }}
          span.muted.small {{ overview.warned ? "歷史紀錄，不代表現在還有可疑檔案" : "沒有" }}
      p.note.warn(v-if="stale" role="status") 掃描器{{ data.scan ? `最後一次在 ${ago(data.scan.scannedAt, now)}執行` : "還沒有執行過" }}，worker 可能沒有在跑；新放進收件匣的檔案要等 worker 啟動後才會出現。
      p.note(v-if="sync" :class="{ warn: sync.warn }" role="status") {{ sync.text }}
      ul.note.warnings(v-if="data.scan?.warnings.length" aria-label="掃描警告")
        li(v-for="w in data.scan.warnings" :key="w") {{ w }}
      p.muted.empty(v-if="!data.batches.length") 目前沒有等待處理的檔案。已匯入完成的檔案請到「檔案與時間」查看。
      .card.pending(v-for="b in pending" :key="b.id")
        .head
          strong {{ folderLabel(b.folder) }}
          span.badge {{ INBOX_STATUS_LABEL[b.status] }}
        .muted.small {{ b.fileCount }} 個檔案 · {{ formatBytes(b.totalBytes) }} · 檔案日期 {{ range(b) }}
        p.note.warn.small(v-if="b.copying" role="status") 還有 {{ b.copying }} 個檔案複製中（大小或時間還在變動），這些會等複製完才處理，不影響指派。
        .assign
          label
            | 這批檔案屬於哪個布設？ 
            UiSelect(:model-value="picked[b.id] ?? ''" label="這批檔案屬於哪個布設？" placeholder="選擇相機與布設" :options="choicesFor(b).map((c) => ({ value: c.id, label: c.label + (c.fits ? '（時間吻合）' : '') }))" @update:model-value="(v: string) => { picked[b.id] = v; onPick(b); }")
          .inbox__day
            span 回收日
            DateField(:key="b.id" :model-value="retrievedOn[b.id] || null" label="回收日" :invalid="dayUnfinished(dayState[b.id] ?? 'valid')" @update:model-value="(v: string | null) => (retrievedOn[b.id] = v ?? '')" @state="dayState[b.id] = $event")
          button.primary(:disabled="!picked[b.id] || !retrievedOn[b.id] || dayUnfinished(dayState[b.id] ?? 'valid') || dayUnfinished(startState[b.id] ?? 'valid') || startTooLate(b) || busy[b.id]" @click="assign(b)") {{ busy[b.id] ? "指派中…" : "指派並開始匯入" }}
        template(v-if="picked[b.id]")
          PlacementFields(
            :key="`${b.id}:${picked[b.id]}`"
            :started-on="startOf(b)"
            :camera-id="cameraOf(b)"
            :cameras="cameras"
            @update:started-on="(v: string | null) => (startPick[b.id] = v)"
            @update:camera-id="(v: string) => (cameraPick[b.id] = v)"
            @state="startState[b.id] = $event"
          )
          p.err.small(v-if="startTooLate(b)" role="alert") 開始日不能晚於回收日。
        label.small(v-if="visitFor(b)")
          input(type="checkbox" :checked="linkVisit[b.id] !== false" @change="linkVisit[b.id] = ($event.target as HTMLInputElement).checked")
          |  這是巡檢「{{ siteName(visitFor(b)!) }} · {{ visitFor(b)!.actualOn }} 回收」的記憶卡（匯入完成後待匯入才會消失）
        p.note.warn.small(v-if="clashes[b.id]" role="alert")
          | 巡檢日期是 {{ clashes[b.id]!.visitDay }}，回收日填了 {{ clashes[b.id]!.batchDay }}。
          button.link(@click="assign(b, true)") 確定是同一張卡，仍要連結
          |  或把回收日改成巡檢日期。
        template(v-if="hintFor(b)")
          p.note.warn.small(v-if="hintFor(b)!.overlap" role="status") 這張卡的檔案從 {{ hintFor(b)!.firstDay }} 開始，早於這個布設上一批（{{ hintFor(b)!.previous!.name ?? "未命名" }}）的回收日 {{ hintFor(b)!.previous!.retrievedOn }}，日期重疊了。可能是 SD 卡放錯布設，或相機時鐘不對，請確認；確定沒問題仍可指派。
          p.muted.small(v-else)
            | 檔案日期 {{ dayRange(hintFor(b)!.firstDay, hintFor(b)!.lastDay) }}。 
            template(v-if="hintFor(b)!.previous") 上一批 {{ hintFor(b)!.previous!.name ?? "（未命名）" }} 於 {{ hintFor(b)!.previous!.retrievedOn }} 回收， 到這張卡的第一個檔案相隔 {{ hintFor(b)!.gapDays }} 天。
            template(v-else) 這個布設還沒有其他批次。
        p.muted.small(v-if="!deployments.length") 這個專案還沒有布設，請先到「相機與布設」建立。
        p.muted.small(v-else-if="fitCount(b) === 0") 沒有布設的起訖時間涵蓋這批檔案的日期，請確認選對了，或先修正布設的時間。
        p.err.small(v-if="notes[b.id]" role="alert") {{ notes[b.id] }}
      .card(v-for="b in others" :key="b.id")
        .head
          strong {{ folderLabel(b.folder) }}
          span.badge(:class="b.status.toLowerCase()") {{ INBOX_STATUS_LABEL[b.status] }}
          span.muted.small → {{ place(b) }}
        .progress(
          v-if="b.status !== 'REVIEW'"
          role="progressbar"
          :aria-valuenow="pct(b)"
          aria-valuemin="0"
          aria-valuemax="100"
        )
          div(:style="{ width: pct(b) + '%' }")
        .muted.small
          | {{ b.progress.done }} / {{ b.progress.total }} 個檔案已處理 
          template(v-if="b.progress.imported") · 匯入 {{ b.progress.imported }}
          template(v-if="b.progress.duplicate") · 重複 {{ b.progress.duplicate }}（已移到 _quarantine/duplicate）
          template(v-if="b.progress.failed") · 失敗 {{ b.progress.failed }}（已移到 _quarantine/failed）
          template(v-if="b.copying") · 還有 {{ b.copying }} 個複製中
        p.small(v-if="b.status === 'REVIEW' && b.deploymentId")
          | 有檔案的時間可疑，請檢查。 
          button.link(@click="emit('review', b.deploymentId, b.id)") 到檔案頁看可疑的檔案
</template>

<style scoped>
.panel {
  background: var(--surface);
  border: 1px solid var(--accent);
  border-radius: 8px;
  padding: 16px 20px;
  margin-bottom: 16px;
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
h2 {
  margin: 0;
  font-size: 1.05rem;
}
.intro {
  margin: 8px 0 12px;
  max-width: 72ch;
}
.small {
  font-size: 0.93rem;
}
.note {
  padding: 8px 12px;
  border-radius: 8px;
  margin: 8px 0;
  border: 1px solid var(--line);
}
.note.warn {
  border-color: var(--warn, #c98a00);
}
.warnings {
  list-style: none;
  padding-left: 12px;
  font-size: 0.93rem;
}
.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 12px 14px;
  margin: 10px 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.card.pending {
  border-color: var(--accent);
}
.head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.badge {
  font-size: 0.9rem;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
}
.badge.review {
  border-color: var(--warn, #c98a00);
}
.assign {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
  margin-top: 4px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 1rem;
}
.progress {
  height: 6px;
  border-radius: 3px;
  background: var(--line);
  overflow: hidden;
}
.progress > div {
  height: 100%;
  background: var(--accent);
  transition: width 0.4s;
}
.empty {
  margin: 16px 0 4px;
}
.inbox-states {
  list-style: none;
  margin: 0 0 12px;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr));
  gap: 8px;
}
.inbox-states li {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  min-width: 0;
}
.inbox-states li.warn {
  border-color: var(--suspect);
}
</style>
