<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { ApiError, type Camera, api } from "@/api";
import PlacementFields from "./PlacementFields.vue";
import { type DayClash, dayClashOf } from "@/lib/trips";
import { formatBytes } from "@/lib/format";
import DateField from "@/components/shared/DateField.vue";
import { NSelect } from "naive-ui";
import { dayModel, dayUnfinished } from "@/lib/dateModel";
import type { DateFieldState } from "@/lib/dates";
import { today } from "@/lib/upload/inbox";
import { type Picked, byShotOrder, formatEta, pickFiles, uploadOutcome } from "@/lib/upload/upload";

const props = defineProps<{
  deploymentId: string;
  deploymentLabel: string;
  /** The inspection this card comes from (started from 回收管理): its day is the collection day and the batch is linked to it. */
  visit?: { id: string; day: string | null; label: string; /** The batch of this card that is still short of files: starting continues it. */ retryBatchId?: string | null } | null;
}>();
/** newCard: the next card is a new act. The parent drops the visit and the old batch so nothing of the finished card is carried over. */
const emit = defineEmits<{ close: []; changed: []; newCard: [] }>();

type State = "waiting" | "uploading" | "imported" | "duplicate" | "failed" | "cancelled";
interface Row extends Picked {
  id: number;
  state: State;
  sent: number;
  message: string;
  timeStatus?: string;
  replacesItemId?: string;
}

const CONCURRENCY = 2;
const rows = ref<Row[]>([]);
const skipped = ref(0);
const phase = ref<"pick" | "uploading" | "done">("pick");
const error = ref<string | null>(null);
const summary = ref<{ imported: number; suspect: number; expected: number | null; missing: number; failed: number; complete: boolean | null } | null>(null);
/** The batch this card is being brought in with once started, or the batch to continue (retry). Never reused for another card. */
const retryBatchId = ref<string | null>(props.visit?.retryBatchId ?? null);
const missing = ref<Awaited<ReturnType<typeof api.missingImportFiles>>>([]);
async function loadMissing() {
  if (!retryBatchId.value) return;
  try {
    missing.value = await api.missingImportFiles(retryBatchId.value);
  } catch (e) {
    error.value = (e as Error).message;
  }
}
onMounted(loadMissing);
onMounted(loadPlacement);
const exactItem = (row: Row) => missing.value.find((m) => m.name === row.file.name && m.size === row.file.size && m.lastModified === row.file.lastModified);
const dragging = ref(false);
// The day this card was collected: part of the batch's name (start day–collection day).
const retrievedOn = ref(props.visit?.day ?? today());
const retrievedModel = dayModel(() => retrievedOn.value, (v) => (retrievedOn.value = v));
const retrievedState = ref<DateFieldState>("valid");
// This placement: offered from the deployment's previous card, changed when something was different this time.
const cameras = ref<Camera[]>([]);
const startedOn = ref<string | null>(null);
const startState = ref<DateFieldState>("valid");
const cameraId = ref("");
async function loadPlacement() {
  try {
    const [defaults, dep] = await Promise.all([api.batchDefaults(props.deploymentId), api.deployments().then((all) => all.find((d) => d.id === props.deploymentId))]);
    startedOn.value = defaults.startedOn;
    cameraId.value = defaults.cameraId;
    if (dep) cameras.value = await api.cameras(dep.projectId);
  } catch (e) {
    error.value = (e as Error).message;
  }
}
const startTooLate = computed(() => !!startedOn.value && !!retrievedOn.value && startedOn.value > retrievedOn.value);
/** The server found the visit's day and the typed day different: asks before linking anyway. */
const clash = ref<DayClash | null>(null);
const confirmedClash = ref(false);
const startedAt = ref(0);
const now = ref(Date.now());
let nextId = 1;
let ticker: ReturnType<typeof setInterval> | undefined;
let abort: AbortController | null = null;

const totalBytes = computed(() => rows.value.reduce((s, r) => s + r.file.size, 0));
const sentBytes = computed(() => rows.value.reduce((s, r) => s + (r.state === "waiting" || r.state === "cancelled" ? 0 : r.sent), 0));
const percent = computed(() => (totalBytes.value ? Math.min(100, Math.round((sentBytes.value / totalBytes.value) * 100)) : 0));
const doneCount = computed(() => rows.value.filter((r) => !["waiting", "uploading"].includes(r.state)).length);
const counts = computed(() => ({
  imported: rows.value.filter((r) => r.state === "imported").length,
  duplicate: rows.value.filter((r) => r.state === "duplicate").length,
  failed: rows.value.filter((r) => r.state === "failed").length,
  cancelled: rows.value.filter((r) => r.state === "cancelled").length,
}));
const outcome = computed(() => uploadOutcome(rows.value.map((r) => r.state)));
/** Files kept from an earlier round of this card (not in the list any more): shown so the totals still add up. */
const keptEarlier = ref(0);
const eta = computed(() => {
  const secs = (now.value - startedAt.value) / 1000;
  if (secs < 3 || sentBytes.value === 0) return null;
  const rate = sentBytes.value / secs;
  return { rate, left: (totalBytes.value - sentBytes.value) / rate };
});

function add(files: Iterable<File>) {
  if (phase.value !== "pick") return;
  const r = pickFiles(files, rows.value);
  skipped.value += r.skipped;
  const added = r.accepted.map((p) => reactive({ ...p, id: nextId++, state: "waiting" as State, sent: 0, message: "" }));
  rows.value = [...rows.value, ...added].sort(byShotOrder);
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement;
  add(Array.from(input.files ?? []));
  input.value = ""; // allow picking the same card again
}

function onDrop(e: DragEvent) {
  dragging.value = false;
  add(Array.from(e.dataTransfer?.files ?? []));
}

/** Send again only what did not arrive. Files already uploaded are dropped from the list and are not sent twice. */
function retryMissing() {
  const stored = rows.value.filter((r) => r.state === "imported" || r.state === "duplicate").length;
  keptEarlier.value += stored;
  rows.value = rows.value
    .filter((r) => r.state === "failed" || r.state === "cancelled")
    .map((r) => reactive({ ...r, state: "waiting" as State, sent: 0, message: "" }));
  summary.value = null;
  error.value = null;
  phase.value = "pick";
  void loadMissing();
}

/** The next card: nothing of the finished one is carried over (visit, batch, day confirmation, file list). */
function newCard() {
  reset();
  retryBatchId.value = null;
  missing.value = [];
  confirmedClash.value = false;
  clash.value = null;
  retrievedOn.value = today();
  void loadPlacement();
  emit("newCard");
}

function reset() {
  keptEarlier.value = 0;
  rows.value = [];
  skipped.value = 0;
  summary.value = null;
  error.value = null;
  phase.value = "pick";
}

const removeRow = (id: number) => (rows.value = rows.value.filter((r) => r.id !== id));

function warnLeaving(e: BeforeUnloadEvent) {
  e.preventDefault();
}

async function start() {
  error.value = null;
  summary.value = null;
  phase.value = "uploading";
  abort = new AbortController();
  startedAt.value = Date.now();
  ticker = setInterval(() => (now.value = Date.now()), 1000);
  window.addEventListener("beforeunload", warnLeaving);

  let batchId = "";
  try {
    // The picked list goes first, so the server knows what this card was meant to bring (a retry never shrinks it).
    const files = rows.value.map((r) => ({ name: r.file.name, size: r.file.size, lastModified: r.file.lastModified, ...(r.replacesItemId ? { replacesItemId: r.replacesItemId } : {}) }));
    const link = {
      files,
      // a retry continues the batch as it was started
      ...(retryBatchId.value ? {} : { ...(startedOn.value ? { startedOn: startedOn.value } : {}), ...(cameraId.value ? { cameraId: cameraId.value } : {}) }),
      ...(props.visit ? { visitId: props.visit.id } : {}),
      ...(retryBatchId.value ? { retryBatchId: retryBatchId.value } : {}),
      ...(confirmedClash.value ? { confirmDateMismatch: true } : {}),
    };
    batchId = (await api.startImport(props.deploymentId, retrievedOn.value || undefined, link)).batchId;
    retryBatchId.value = batchId; // a second round for this card continues this batch, explicitly
  } catch (e) {
    const found = e instanceof ApiError ? dayClashOf(e.body) : null;
    if (found) clash.value = found;
    else error.value = (e as Error).message;
    stop();
    phase.value = "pick";
    return;
  }

  const queue = rows.value.filter((r) => r.state === "waiting");
  let fatal = false;
  const worker = async () => {
    while (!fatal && !abort!.signal.aborted) {
      const row = queue.shift();
      if (!row) return;
      row.state = "uploading";
      try {
        const res = await api.uploadFile(batchId, row.file, (sent) => (row.sent = sent), abort!.signal);
        row.sent = row.file.size;
        row.state = res.status;
        if (res.status === "imported") row.timeStatus = res.timeStatus;
        if (res.status === "failed") row.message = res.error;
      } catch (e) {
        const err = e as ApiError;
        if (abort!.signal.aborted) {
          row.state = "cancelled";
        } else {
          row.state = "failed";
          row.message = err.message;
          // Session gone or batch closed: carrying on would only repeat the same error.
          if (err.status === 401 || err.status === 409 || err.status === 404) {
            fatal = true;
            error.value = err.message;
          }
        }
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  for (const r of rows.value) if (r.state === "waiting") r.state = "cancelled";

  // Always close the batch: files already stored must still get their times checked and events grouped.
  try {
    summary.value = await api.finishImport(batchId);
  } catch (e) {
    error.value = `檔案已上傳，但最後整理失敗：${(e as Error).message}（可用 pnpm cli recompute ${props.deploymentId} 補做）`;
  }
  stop();
  emit("changed");
}

function stop() {
  clearInterval(ticker);
  window.removeEventListener("beforeunload", warnLeaving);
  abort = null;
  phase.value = "done";
}

const cancel = () => abort?.abort();

onBeforeUnmount(() => {
  clearInterval(ticker);
  window.removeEventListener("beforeunload", warnLeaving);
});

const STATE_LABEL: Record<State, string> = {
  waiting: "等待中",
  uploading: "上傳中",
  imported: "已匯入",
  duplicate: "重複，已略過",
  failed: "失敗",
  cancelled: "已取消",
};
</script>

<template lang="pug">
  section.panel(aria-label="匯入影片")
    header
      h2
        | 匯入影片 
        span.muted · {{ deploymentLabel }}
      button.link(:disabled="phase === 'uploading'" @click="emit('close')") 關閉
    //- where it goes, which collection day names the batch, and how much is picked: one block, before anything is sent
    dl.upload-panel__target(aria-label="匯入目標")
      div
        dt 目標布設
        dd {{ deploymentLabel }}
      div
        dt 回收日
        dd
          .upload-panel__day(v-if="phase === 'pick'")
            DateField(v-model="retrievedModel" label="這張卡的回收日" :invalid="dayUnfinished(retrievedState)" @state="retrievedState = $event")
          template(v-else) {{ retrievedOn || "—" }}
      div
        dt 檔案
        dd {{ rows.length ? `${rows.length} 個` : "尚未選擇" }}
      div
        dt 容量
        dd {{ rows.length ? formatBytes(totalBytes) : "—" }}
    .upload-panel__placement(v-if="phase === 'pick' && !retryBatchId")
      PlacementFields(v-model:started-on="startedOn" v-model:camera-id="cameraId" :cameras="cameras" @state="startState = $event")
      p.muted.small 開始日預設為上一批的回收日；中間停過一段時間，或這次換了相機，請在這裡改。
      p.err.small(v-if="startTooLate" role="alert") 開始日不能晚於回收日。
    p.note(v-if="visit" role="status")
      | 這張卡屬於巡檢「{{ visit.label }}」。選取的檔案全部匯入或確認重複後，回收管理的待匯入才會消失；有檔案沒傳成功時用「只重試沒傳成功的」，會接續同一個批次，不會縮小原本選的清單。
    p.note(v-if="retryBatchId && phase === 'pick'") 尚有 {{ missing.length }} 個缺件。選取原檔案，若檔案經過修復，請指定它所替換的缺件。
    p.note.warn(v-if="clash" role="alert")
      | 巡檢日期是 {{ clash.visitDay }}，你填的回收日是 {{ clash.batchDay }}，兩者不同。
      button.link(@click="confirmedClash = true; clash = null; phase = 'pick'; start()") 確定是同一張卡，仍要連結並開始
      |  或把回收日改成 {{ clash.visitDay }}。
    p.muted.intro 依回收日建立一個新批次，不會附加到側欄目前選的工作批次（回收日用來替批次命名，通常就是今天）。可選 MP4、MOV、AVI、JPG。檔名與檔案修改時間都會保留（時間檢查要用），重複的檔案會自動略過。上傳時請不要關閉這個分頁。
    .drop(
      v-if="phase === 'pick'"
      :class="{ over: dragging }"
      @dragover.prevent="dragging = true"
      @dragleave="dragging = false"
      @drop.prevent="onDrop"
    )
      p 把檔案拖曳到這裡，或：
      label.upload-panel__pick
        | 選擇檔案 
        input(
          type="file"
          multiple
          accept=".mp4,.mov,.avi,.jpg,.jpeg,video/*,image/jpeg"
          hidden
          @change="onPick"
        )
      label.upload-panel__pick
        | 選擇資料夾（整張 SD 卡） 
        input(type="file" webkitdirectory multiple hidden @change="onPick")
    p.muted.small(v-if="skipped && phase !== 'uploading'") 已略過 {{ skipped }} 個不是影片/相片的檔案或重複選取。
    template(v-if="rows.length")
      .bar(role="progressbar" :aria-valuenow="percent" aria-valuemin="0" aria-valuemax="100")
        .fill(:style="{ width: `${percent}%` }")
      p.stats
        span {{ rows.length }} 個檔案 · {{ formatBytes(totalBytes) }}
        span(v-if="phase !== 'pick'") 已處理 {{ doneCount }} / {{ rows.length }}（{{ percent }}%）
        span.muted(v-if="phase === 'uploading' && eta") {{ formatBytes(eta.rate) }}/秒 · 約剩 {{ formatEta(eta.left) }}
      .scroll
        table
          thead
            tr
              th 檔案
              th 大小
              th 狀態
              th
          tbody
            tr(v-for="r in rows" :key="r.id" :class="r.state")
              td
                | {{ r.file.name }} 
                span.muted.small(v-if="r.where") · {{ r.where }}
                NSelect(v-if="retryBatchId && phase === 'pick' && !exactItem(r)" v-model:value="r.replacesItemId" placeholder="選擇被替換的缺件" :options="missing.map(m => ({ value: m.id, label: m.name + (m.size === null ? '' : ' · ' + formatBytes(m.size)) }))" :aria-label="'替換 ' + r.file.name")
              td {{ formatBytes(r.file.size) }}
              td
                | {{ STATE_LABEL[r.state] }} 
                template(v-if="r.state === 'uploading'") {{ Math.round((r.sent / r.file.size) * 100) }}%
                span.warn(v-if="r.state === 'imported' && r.timeStatus === 'SUSPECT'") · 時間可疑
                span.err.small(v-if="r.message") · {{ r.message }}
              td.end
                button.link(v-if="phase === 'pick'" @click="removeRow(r.id)") 移除
    .actions
      button.primary(v-if="phase === 'pick'" :disabled="!rows.length || dayUnfinished(retrievedState) || (!retryBatchId && (dayUnfinished(startState) || startTooLate))" @click="start") 開始匯入 {{ rows.length ? `（${rows.length} 個）` : "" }}
      button(v-if="phase === 'pick' && rows.length" @click="reset") 清空
      button(v-if="phase === 'uploading'" @click="cancel") 取消（已傳完的會保留）
      button.primary(v-if="phase === 'done' && outcome.missing" @click="retryMissing") 只重試沒傳成功的 {{ outcome.missing }} 個
      button(:class="{ primary: phase === 'done' && !outcome.missing }" v-if="phase === 'done'" @click="newCard") 匯入下一張卡（新批次）
    p.note(v-if="keptEarlier && phase !== 'done'" role="status") 這張卡先前已有 {{ keptEarlier }} 個檔案上傳成功並保留，不會重傳；下面只列還沒傳成功的。
    p.err(v-if="error" role="alert") {{ error }}
    p.note.partial(v-if="phase === 'done' && summary && summary.complete === false" role="status")
      strong 這張卡還沒完整
      | ：伺服器核對預計 {{ summary.expected }} 個檔案，還有 {{ summary.missing }} 個沒有收到或匯入失敗（{{ summary.failed }} 個失敗）。回收管理的待匯入會保留這張卡，補齊後才解除。
    p.note.partial(v-if="phase === 'done' && outcome.missing && outcome.stored" role="status")
      strong 已上傳 {{ outcome.stored }} 個，還有 {{ outcome.missing }} 個沒傳成功
      | （{{ outcome.failed }} 個失敗、{{ outcome.cancelled }} 個未完成）。已上傳的已保留，列表中以「匯入」或「重複」標示；重試只會再送沒傳成功的，{{ visit ? "並接續同一個批次" : "並另外建立一個批次" }}。
    p.note.partial(v-if="phase === 'done' && outcome.missing && !outcome.stored" role="status")
      strong 沒有任何檔案上傳成功
      | ，伺服器那邊沒有新資料。可以直接重試。
    .result(v-if="phase === 'done'" role="status")
      strong 匯入結束
      | ：{{ counts.imported }} 個成功
      span(v-if="counts.duplicate") 、{{ counts.duplicate }} 個重複略過
      span.err(v-if="counts.failed") 、{{ counts.failed }} 個失敗
      span(v-if="counts.cancelled") 、{{ counts.cancelled }} 個已取消
      span.muted(v-if="keptEarlier") 、先前已上傳 {{ keptEarlier }} 個
      | 。 
      template(v-if="summary?.suspect")
        | 有 
        span.warn {{ summary.suspect }} 個檔案時間看起來不對
        | ，到「檔案」分頁點「可疑」篩選後校正。
      template(v-if="counts.imported")
        | 縮圖與瀏覽版會由背景程式（
        code pnpm worker
        | ）陸續產生。
</template>

<style scoped>
.upload-panel__target {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  gap: 8px 16px;
  margin: 10px 0 8px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
}
.upload-panel__target > div {
  min-width: 0;
}
.upload-panel__target dt {
  font-size: 0.9rem;
  color: var(--muted);
}
.upload-panel__target dd {
  margin: 2px 0 0;
  font-weight: 600;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.upload-panel__placement {
  margin: 0 0 8px;
}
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
  max-width: 74ch;
}
.when {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.drop {
  border: 2px dashed var(--line);
  border-radius: 8px;
  padding: 18px;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  margin-bottom: 12px;
}
.drop p {
  margin: 0;
}
.drop.over {
  border-color: var(--accent);
  background: var(--ok-bg);
}
.upload-panel__pick {
  display: inline-block;
  padding: 6px 14px;
  border: 1px solid var(--line);
  border-radius: 6px;
  cursor: pointer;
}
.upload-panel__pick:hover {
  border-color: var(--accent);
}
.small {
  font-size: 0.9rem;
}
.bar {
  height: 8px;
  border-radius: 4px;
  background: var(--line);
  overflow: hidden;
  margin-top: 12px;
}
.fill {
  height: 100%;
  background: var(--accent);
  transition: width 0.2s;
}
.stats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  margin: 8px 0;
}
.scroll {
  max-height: 320px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 6px;
  margin-bottom: 12px;
}
table {
  width: 100%;
  border-collapse: collapse;
}
th,
td {
  text-align: left;
  padding: 6px 10px;
  border-bottom: 1px solid var(--line);
}
th {
  position: sticky;
  top: 0;
  background: var(--surface);
  font-size: 0.9rem;
  color: var(--muted);
}
tr.imported td:nth-child(3) {
  color: var(--ok);
}
tr.failed td:nth-child(3) {
  color: var(--danger);
}
tr.duplicate td,
tr.cancelled td {
  color: var(--muted);
}
.end {
  text-align: right;
  white-space: nowrap;
}
.actions {
  display: flex;
  gap: 8px;
}
.warn {
  color: var(--suspect);
  font-weight: 600;
}
.err {
  color: var(--danger);
}
.result {
  margin-top: 12px;
  padding: 10px 14px;
  background: var(--ok-bg);
  border-radius: 8px;
}
code {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 1px 5px;
}
.note {
  margin: 8px 0;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  font-size: 1rem;
}
.partial {
  border-color: var(--suspect);
}
</style>
