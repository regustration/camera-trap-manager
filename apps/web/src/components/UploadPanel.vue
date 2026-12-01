<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from "vue";
import { ApiError, api } from "../api";
import { formatBytes } from "../format";
import { today } from "../inbox";
import { type Picked, byShotOrder, formatEta, pickFiles } from "../upload";

const props = defineProps<{ deploymentId: string; deploymentLabel: string }>();
const emit = defineEmits<{ close: []; changed: [] }>();

type State = "waiting" | "uploading" | "imported" | "duplicate" | "failed" | "cancelled";
interface Row extends Picked {
  id: number;
  state: State;
  sent: number;
  message: string;
  timeStatus?: string;
}

const CONCURRENCY = 2;
const rows = ref<Row[]>([]);
const skipped = ref(0);
const phase = ref<"pick" | "uploading" | "done">("pick");
const error = ref<string | null>(null);
const summary = ref<{ imported: number; suspect: number } | null>(null);
const dragging = ref(false);
// The day this card was collected: part of the batch's name (start day–collection day).
const retrievedOn = ref(today());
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
const eta = computed(() => {
  const secs = (now.value - startedAt.value) / 1000;
  if (secs < 3 || sentBytes.value === 0) return null;
  const rate = sentBytes.value / secs;
  return { rate, left: (totalBytes.value - sentBytes.value) / rate };
});

function add(files: Iterable<File>) {
  if (phase.value === "uploading") return;
  if (phase.value === "done") reset();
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

function reset() {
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
    batchId = (await api.startImport(props.deploymentId, retrievedOn.value || undefined)).batchId;
  } catch (e) {
    error.value = (e as Error).message;
    return stop();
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

<template>
  <section class="panel" aria-label="匯入影片">
    <header>
      <h2>匯入影片 <span class="muted">· {{ deploymentLabel }}</span></h2>
      <button class="link" :disabled="phase === 'uploading'" @click="emit('close')">關閉</button>
    </header>

    <p class="muted intro">
      從 SD 卡或電腦選取 MP4、MOV、AVI、JPG 檔案，會匯入到上面這個布設。檔名與檔案修改時間都會保留（時間檢查要用），
      重複的檔案會自動略過。上傳時請不要關閉這個分頁。
    </p>

    <label v-if="phase === 'pick'" class="when">
      這張卡的回收日
      <input v-model="retrievedOn" type="date" required />
      <span class="muted small">用來替這個批次命名；通常就是今天。</span>
    </label>

    <div
      v-if="phase !== 'uploading'"
      class="drop"
      :class="{ over: dragging }"
      @dragover.prevent="dragging = true"
      @dragleave="dragging = false"
      @drop.prevent="onDrop"
    >
      <p>把檔案拖曳到這裡，或：</p>
      <label class="btn">
        選擇檔案
        <input type="file" multiple accept=".mp4,.mov,.avi,.jpg,.jpeg,video/*,image/jpeg" hidden @change="onPick" />
      </label>
      <label class="btn">
        選擇資料夾（整張 SD 卡）
        <input type="file" webkitdirectory multiple hidden @change="onPick" />
      </label>
    </div>

    <p v-if="skipped && phase !== 'uploading'" class="muted small">已略過 {{ skipped }} 個不是影片/相片的檔案或重複選取。</p>

    <template v-if="rows.length">
      <div class="bar" role="progressbar" :aria-valuenow="percent" aria-valuemin="0" aria-valuemax="100">
        <div class="fill" :style="{ width: `${percent}%` }" />
      </div>
      <p class="stats">
        <span>{{ rows.length }} 個檔案 · {{ formatBytes(totalBytes) }}</span>
        <span v-if="phase !== 'pick'">已處理 {{ doneCount }} / {{ rows.length }}（{{ percent }}%）</span>
        <span v-if="phase === 'uploading' && eta" class="muted">
          {{ formatBytes(eta.rate) }}/秒 · 約剩 {{ formatEta(eta.left) }}
        </span>
      </p>

      <div class="scroll">
        <table>
          <thead>
            <tr><th>檔案</th><th>大小</th><th>狀態</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="r in rows" :key="r.id" :class="r.state">
              <td>
                {{ r.file.name }}
                <span v-if="r.where" class="muted small"> · {{ r.where }}</span>
              </td>
              <td>{{ formatBytes(r.file.size) }}</td>
              <td>
                {{ STATE_LABEL[r.state] }}
                <template v-if="r.state === 'uploading'"> {{ Math.round((r.sent / r.file.size) * 100) }}%</template>
                <span v-if="r.state === 'imported' && r.timeStatus === 'SUSPECT'" class="warn"> · 時間可疑</span>
                <span v-if="r.message" class="err small"> · {{ r.message }}</span>
              </td>
              <td class="end">
                <button v-if="phase === 'pick'" class="link" @click="removeRow(r.id)">移除</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <div class="actions">
      <button v-if="phase === 'pick'" class="primary" :disabled="!rows.length" @click="start">
        開始匯入 {{ rows.length ? `（${rows.length} 個）` : "" }}
      </button>
      <button v-if="phase === 'pick' && rows.length" @click="reset">清空</button>
      <button v-if="phase === 'uploading'" @click="cancel">取消（已傳完的會保留）</button>
      <button v-if="phase === 'done'" class="primary" @click="reset">再匯入一批</button>
    </div>

    <p v-if="error" class="err" role="alert">{{ error }}</p>

    <div v-if="phase === 'done'" class="result" role="status">
      <strong>匯入結束</strong>：{{ counts.imported }} 個成功<span v-if="counts.duplicate">、{{ counts.duplicate }} 個重複略過</span
      ><span v-if="counts.failed" class="err">、{{ counts.failed }} 個失敗</span
      ><span v-if="counts.cancelled">、{{ counts.cancelled }} 個已取消</span>。
      <template v-if="summary?.suspect">
        有 <span class="warn">{{ summary.suspect }} 個檔案時間看起來不對</span>，到「檔案」分頁點「可疑」篩選後校正。
      </template>
      <template v-if="counts.imported">縮圖與瀏覽版會由背景程式（<code>pnpm worker</code>）陸續產生。</template>
    </div>
  </section>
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
.btn {
  display: inline-block;
  padding: 6px 14px;
  border: 1px solid var(--line);
  border-radius: 6px;
  cursor: pointer;
}
.btn:hover {
  border-color: var(--accent);
}
.small {
  font-size: 0.8rem;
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
  font-size: 0.8rem;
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
</style>
