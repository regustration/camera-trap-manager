<script setup lang="ts">
// 事件紀錄表: a CSV with one row per event (untagged ones included) for Excel. The filters are the media page's;
// before downloading the person sees which project, what range and how many events will be written.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { NButton } from "naive-ui";
import { ApiError, api, type DeploymentSummary, type ProjectBatch } from "@/api";
import type { EventSheetFilter, EventSheetSummary } from "@/api/export";
import { batchTitle } from "@/lib/batches";
import { sheetScopeText } from "@/lib/eventSheet";

const props = defineProps<{ projectId: string; projectName: string; deployments: DeploymentSummary[]; batches: ProjectBatch[] }>();

const deployment = ref("");
const batch = ref("");
const from = ref("");
const to = ref("");
const tagged = ref<"" | "tagged" | "untagged">("");
const q = ref("");

const batchOptions = computed(() => props.batches.filter((b) => !deployment.value || b.deploymentId === deployment.value));
watch(deployment, () => {
  if (batch.value && !batchOptions.value.some((b) => b.id === batch.value)) batch.value = "";
});

const filter = computed<EventSheetFilter>(() => ({
  deployment: deployment.value || undefined,
  batch: batch.value || undefined,
  from: from.value || undefined,
  to: to.value || undefined,
  tagged: tagged.value || undefined,
  q: q.value.trim() || undefined,
}));
const dateOrder = computed(() => !!from.value && !!to.value && from.value > to.value);

const summary = ref<EventSheetSummary | null>(null);
// The summary on screen and the download are one pair: the project and the conditions the summary was worked out for.
// The download sends exactly this snapshot, never whatever the boxes say a moment later.
const snapshot = ref<{ projectId: string; filter: EventSheetFilter } | null>(null);
const loading = ref(false);
const failure = ref<string | null>(null);
const downloading = ref(false);
const note = ref<string | null>(null);

const scopeText = computed(() =>
  sheetScopeText({
    deployment: props.deployments.find((d) => d.id === deployment.value),
    batch: props.batches.find((b) => b.id === batch.value),
    batchLabel: batch.value ? batchTitle(props.batches.find((b) => b.id === batch.value)!) : "",
    from: from.value,
    to: to.value,
    tagged: tagged.value,
    q: q.value.trim(),
  }),
);

let timer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;
// A change of conditions (or of project) takes the old summary away at once: the request number moves on, so an answer
// still on its way is ignored, the numbers go, and the button is off during the wait as well as during the query.
watch(
  [filter, () => props.projectId],
  ([f, projectId]) => {
    clearTimeout(timer);
    const mine = ++seq;
    note.value = null;
    summary.value = null;
    snapshot.value = null;
    failure.value = null;
    if (dateOrder.value) {
      loading.value = false;
      return;
    }
    loading.value = true; // "waiting for the new numbers" starts now, not 300 ms later
    const asked = { ...f };
    timer = setTimeout(async () => {
      try {
        const s = await api.eventSheetSummary(projectId, asked);
        if (mine !== seq) return;
        summary.value = s;
        snapshot.value = { projectId, filter: asked };
      } catch (e) {
        if (mine === seq) failure.value = (e as Error).message;
      } finally {
        if (mine === seq) loading.value = false;
      }
    }, 300);
  },
  { immediate: true, deep: true },
);
onBeforeUnmount(() => {
  clearTimeout(timer);
  seq++;
});

const canDownload = computed(() => !!summary.value && !!snapshot.value && summary.value.events > 0 && !loading.value && !dateOrder.value && !downloading.value);

async function download() {
  downloading.value = true;
  failure.value = null;
  try {
    const snap = snapshot.value;
    if (!snap) return;
    const { blob, filename } = await api.eventSheetCsv(snap.projectId, snap.filter);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    note.value = `已下載 ${filename}（${(blob.size / 1024).toFixed(1)} KB）`;
  } catch (e) {
    failure.value = e instanceof ApiError ? e.message : String(e);
  } finally {
    downloading.value = false;
  }
}
</script>

<template>
  <section class="sheet" aria-label="事件紀錄表">
    <h2>事件紀錄表</h2>
    <p class="muted intro">每個事件一列（含還沒標記的），可用 Excel 開啟。欄位有事件編號、相機與地點、批次、開始與結束時間（含時區）、標記、備註，以及「包含檔案」：事件裡每一個真實檔名。</p>
    <div class="sheet__fields">
      <label>布設
        <select v-model="deployment">
          <option value="">全部布設</option>
          <option v-for="d in deployments" :key="d.id" :value="d.id">{{ d.cameraName }}{{ d.locationName ? ` · ${d.locationName}` : "" }}</option>
        </select>
      </label>
      <label>批次
        <select v-model="batch">
          <option value="">全部批次</option>
          <option v-for="b in batchOptions" :key="b.id" :value="b.id">{{ b.cameraName }} · {{ batchTitle(b) }}</option>
        </select>
      </label>
      <label>從<input v-model="from" type="date" /></label>
      <label>到<input v-model="to" type="date" /></label>
      <label>標記狀態
        <select v-model="tagged">
          <option value="">全部</option>
          <option value="tagged">已標記</option>
          <option value="untagged">未標記</option>
        </select>
      </label>
      <label class="sheet__q">檔名或備註<input v-model="q" type="text" maxlength="100" placeholder="例如 CAM005" /></label>
    </div>
    <p v-if="dateOrder" class="sheet__err" role="alert">起始日期不能晚於結束日期。</p>
    <div class="sheet__result" aria-live="polite">
      <p v-if="loading" class="muted">計算中…</p>
      <p v-else-if="summary">
        專案「{{ summary.project }}」，{{ scopeText }}：將匯出 <strong>{{ summary.events }}</strong> 個事件（{{ summary.tagged }} 已標記、{{ summary.untagged }} 未標記），共 {{ summary.files }} 個檔案。
        <span v-if="!summary.events" class="muted">沒有符合的事件。</span>
      </p>
    </div>
    <p v-if="failure" class="sheet__err" role="alert">{{ failure }}</p>
    <p v-if="note" class="sheet__ok" role="status">{{ note }}</p>
    <NButton type="primary" :disabled="!canDownload" :loading="downloading" @click="download">下載 CSV</NButton>
  </section>
</template>

<style scoped>
.sheet {
  margin-bottom: 24px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--line);
}
.intro {
  margin: 6px 0 12px;
  max-width: 72ch;
}
.sheet__fields {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 16px;
  margin-bottom: 12px;
}
.sheet__fields label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
}
.sheet__q {
  flex: 1 1 200px;
}
.sheet__result {
  margin: 8px 0 12px;
}
.sheet__err {
  color: var(--danger);
}
.sheet__ok {
  color: var(--ok);
}
</style>
