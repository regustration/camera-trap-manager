<script setup lang="ts">
// 收件匣: files the worker found in the inbox folder. A person says which deployment each batch (one SD card) belongs to;
// after that the worker imports it. See docs/inbox-design.md.
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { ApiError, type DeploymentSummary, type InboxBatch, type InboxResponse, api } from "../api";
import { ago } from "../calendar";
import { formatBytes } from "../format";
import { INBOX_STATUS_LABEL, assignHint, defaultDeploymentId, deploymentChoices, folderLabel, scannerStale, syncNote, today } from "../inbox";

const props = defineProps<{
  projectId: string;
  projectName: string;
  deployments: DeploymentSummary[];
}>();
const emit = defineEmits<{ close: []; changed: []; review: [deploymentId: string] }>();

const POLL_MS = 5000;
const data = ref<InboxResponse | null>(null);
const error = ref<string | null>(null);
const picked = reactive<Record<string, string>>({}); // batch id -> chosen deployment id
const retrievedOn = reactive<Record<string, string>>({}); // batch id -> the day the card was collected
const busy = reactive<Record<string, boolean>>({});
const notes = reactive<Record<string, string>>({}); // per-batch message (e.g. someone else assigned it first)
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
let loading = false;

async function load() {
  if (loading) return;
  loading = true;
  try {
    const before = data.value?.batches.filter((b) => b.status === "REVIEW" || b.status === "PROCESSING").length ?? 0;
    data.value = await api.inbox(props.projectId);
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

async function assign(b: InboxBatch) {
  const dep = picked[b.id];
  if (!dep || busy[b.id]) return;
  busy[b.id] = true;
  delete notes[b.id];
  try {
    await api.assignInboxBatch(b.id, dep, retrievedOn[b.id] || undefined);
    await load();
  } catch (e) {
    notes[b.id] = e instanceof ApiError && e.status === 409 ? "這個批次剛剛已經被別人指派了，已重新整理。" : e instanceof Error ? e.message : String(e);
    await load();
  } finally {
    busy[b.id] = false;
  }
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
const pending = computed(() => data.value?.batches.filter((b) => b.status === "PENDING_ASSIGN") ?? []);
const others = computed(() => data.value?.batches.filter((b) => b.status !== "PENDING_ASSIGN") ?? []);
</script>

<template>
  <section class="panel" aria-label="收件匣">
    <header>
      <h2>收件匣 <span class="muted">· {{ projectName }}</span></h2>
      <button class="link" @click="emit('close')">關閉</button>
    </header>

    <p class="muted intro">
      把 SD 卡的內容複製到收件匣資料夾的 <code>{{ projectName }}/任意資料夾/</code> 底下（一張卡一個資料夾），
      系統偵測到新檔案後會出現在這裡，選好布設就會開始匯入。檔案處理完會從收件匣移走。
    </p>

    <p v-if="error" class="err" role="alert">無法載入：{{ error }} <button class="link" @click="load">重試</button></p>
    <p v-else-if="!data" class="muted">載入中…</p>

    <template v-else>
      <p v-if="stale" class="note warn" role="status">
        掃描器{{ data.scan ? `最後一次在 ${ago(data.scan.scannedAt, now)}執行` : "還沒有執行過" }}，
        worker 可能沒有在跑。新放進收件匣的檔案要等 worker 啟動後才會出現。
      </p>
      <p v-if="sync" class="note" :class="{ warn: sync.warn }" role="status">{{ sync.text }}</p>
      <ul v-if="data.scan?.warnings.length" class="note warnings" aria-label="掃描警告">
        <li v-for="w in data.scan.warnings" :key="w">{{ w }}</li>
      </ul>

      <p v-if="!data.batches.length" class="muted empty">
        目前沒有等待處理的檔案。已匯入完成的檔案請到「檔案與時間」查看。
      </p>

      <div v-for="b in pending" :key="b.id" class="card pending">
        <div class="head">
          <strong>{{ folderLabel(b.folder) }}</strong>
          <span class="badge">{{ INBOX_STATUS_LABEL[b.status] }}</span>
        </div>
        <div class="muted small">
          {{ b.fileCount }} 個檔案 · {{ formatBytes(b.totalBytes) }} · 檔案日期 {{ range(b) }}
        </div>
        <p v-if="b.copying" class="note warn small" role="status">
          還有 {{ b.copying }} 個檔案複製中（大小或時間還在變動），這些會等複製完才處理，不影響指派。
        </p>
        <div class="assign">
          <label>
            這批檔案屬於哪個布設？
            <select v-model="picked[b.id]">
              <option value="" disabled>選擇相機與布設</option>
              <option v-for="c in choicesFor(b)" :key="c.id" :value="c.id">{{ c.label }}{{ c.fits ? "（時間吻合）" : "" }}</option>
            </select>
          </label>
          <label>
            回收日
            <input v-model="retrievedOn[b.id]" type="date" required />
          </label>
          <button class="primary" :disabled="!picked[b.id] || !retrievedOn[b.id] || busy[b.id]" @click="assign(b)">
            {{ busy[b.id] ? "指派中…" : "指派並開始匯入" }}
          </button>
        </div>
        <template v-if="hintFor(b)">
          <p v-if="hintFor(b)!.overlap" class="note warn small" role="status">
            這張卡的檔案從 {{ hintFor(b)!.firstDay }} 開始，早於這個布設上一批（{{ hintFor(b)!.previous!.name ?? "未命名" }}）的回收日
            {{ hintFor(b)!.previous!.retrievedOn }}，日期重疊了。可能是 SD 卡放錯布設，或相機時鐘不對，請確認；確定沒問題仍可指派。
          </p>
          <p v-else class="muted small">
            檔案日期 {{ dayRange(hintFor(b)!.firstDay, hintFor(b)!.lastDay) }}。
            <template v-if="hintFor(b)!.previous">
              上一批 {{ hintFor(b)!.previous!.name ?? "（未命名）" }} 於 {{ hintFor(b)!.previous!.retrievedOn }} 回收，
              到這張卡的第一個檔案相隔 {{ hintFor(b)!.gapDays }} 天。
            </template>
            <template v-else>這個布設還沒有其他批次。</template>
          </p>
        </template>
        <p v-if="!deployments.length" class="muted small">這個專案還沒有布設，請先到「相機與布設」建立。</p>
        <p v-else-if="fitCount(b) === 0" class="muted small">沒有布設的起訖時間涵蓋這批檔案的日期，請確認選對了，或先修正布設的時間。</p>
        <p v-if="notes[b.id]" class="err small" role="alert">{{ notes[b.id] }}</p>
      </div>

      <div v-for="b in others" :key="b.id" class="card">
        <div class="head">
          <strong>{{ folderLabel(b.folder) }}</strong>
          <span class="badge" :class="b.status.toLowerCase()">{{ INBOX_STATUS_LABEL[b.status] }}</span>
          <span class="muted small">→ {{ place(b) }}</span>
        </div>
        <div v-if="b.status !== 'REVIEW'" class="progress" role="progressbar" :aria-valuenow="pct(b)" aria-valuemin="0" aria-valuemax="100">
          <div :style="{ width: pct(b) + '%' }"></div>
        </div>
        <div class="muted small">
          {{ b.progress.done }} / {{ b.progress.total }} 個檔案已處理
          <template v-if="b.progress.imported"> · 匯入 {{ b.progress.imported }}</template>
          <template v-if="b.progress.duplicate"> · 重複 {{ b.progress.duplicate }}（已移到 _quarantine/duplicate）</template>
          <template v-if="b.progress.failed"> · 失敗 {{ b.progress.failed }}（已移到 _quarantine/failed）</template>
          <template v-if="b.copying"> · 還有 {{ b.copying }} 個複製中</template>
        </div>
        <p v-if="b.status === 'REVIEW' && b.deploymentId" class="small">
          有檔案的時間可疑，請檢查。
          <button class="link" @click="emit('review', b.deploymentId)">到檔案頁看可疑的檔案</button>
        </p>
      </div>
    </template>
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
  max-width: 72ch;
}
.small {
  font-size: 0.85rem;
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
  font-size: 0.85rem;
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
  font-size: 0.75rem;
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
  font-size: 0.9rem;
}
select {
  min-width: 260px;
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
</style>
