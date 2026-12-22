<script setup lang="ts">
// 事件紀錄表: a CSV with one row per event (untagged ones included) for Excel. The filters are the media page's;
// before downloading the person sees which project, what range and how many events will be written.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { NButton, NSelect } from "naive-ui";
import { ApiError, api, type DeploymentSummary, type ProjectBatch } from "@/api";
import type { EventSheetFilter, EventSheetSummary } from "@/api/export";
import { batchTitle } from "@/lib/batches";
import DateField from "@/components/shared/DateField.vue";
import { dayModel, dayUnfinished } from "@/lib/dateModel";
import type { DateFieldState } from "@/lib/dates";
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

const ALL = { label: "全部", value: "" };
const deploymentOptions = computed(() => [{ label: "全部布設", value: "" }, ...props.deployments.map((d) => ({ label: `${d.cameraName}${d.locationName ? ` · ${d.locationName}` : ""}`, value: d.id }))]);
const batchSelectOptions = computed(() => [{ label: "全部批次", value: "" }, ...batchOptions.value.map((b) => ({ label: `${b.cameraName} · ${batchTitle(b)}`, value: b.id }))]);
const taggedOptions = [ALL, { label: "已標記", value: "tagged" }, { label: "未標記", value: "untagged" }];
const filter = computed<EventSheetFilter>(() => ({
  deployment: deployment.value || undefined,
  batch: batch.value || undefined,
  from: from.value || undefined,
  to: to.value || undefined,
  tagged: tagged.value || undefined,
  q: q.value.trim() || undefined,
}));
const fromModel = dayModel(() => from.value, (v) => (from.value = v));
const toModel = dayModel(() => to.value, (v) => (to.value = v));
const fromState = ref<DateFieldState>("empty");
const toState = ref<DateFieldState>("empty");
const dateUnfinished = computed(() => dayUnfinished(fromState.value) || dayUnfinished(toState.value));
const dateOrder = computed(() => dateUnfinished.value || (!!from.value && !!to.value && from.value > to.value));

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
  [filter, () => props.projectId, dateOrder],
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
  const snap = snapshot.value;
  if (!snap || !canDownload.value) return;
  downloading.value = true;
  failure.value = null;
  try {
    const expected = summary.value?.events;
    const { blob, filename, vanished, events } = await api.eventSheetCsv(snap.projectId, snap.filter);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    if (snapshot.value !== snap) return;
    note.value = `已下載 ${filename}（${(blob.size / 1024).toFixed(1)} KB）`;
    if (vanished || (events !== undefined && events !== expected)) {
      note.value += `。匯出期間資料已變更，實際匯出 ${events ?? "部分"} 個事件，請重新核對摘要後再匯出。`;
      const refreshed = await api.eventSheetSummary(snap.projectId, snap.filter);
      if (snapshot.value === snap) summary.value = refreshed;
    }
  } catch (e) {
    if (snapshot.value === snap) failure.value = e instanceof ApiError ? e.message : String(e);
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
      <div class="sheet__day"><span>布設</span><NSelect v-model:value="deployment" :options="deploymentOptions" aria-label="布設" /></div>
      <div class="sheet__day"><span>批次</span><NSelect v-model:value="batch" :options="batchSelectOptions" aria-label="批次" /></div>
      <div class="sheet__day"><span>從</span><DateField v-model="fromModel" label="從" :invalid="dateUnfinished" @state="fromState = $event" /></div>
      <div class="sheet__day"><span>到</span><DateField v-model="toModel" label="到" :invalid="dateUnfinished" @state="toState = $event" /></div>
      <div class="sheet__day"><span>標記狀態</span><NSelect v-model:value="tagged" :options="taggedOptions" aria-label="標記狀態" /></div>
      <label class="sheet__q">檔名或備註<input v-model="q" type="text" maxlength="100" placeholder="例如 CAM005" /></label>
    </div>
    <p v-if="dateOrder" class="sheet__err" role="alert">{{ dateUnfinished ? "日期還沒填完，或這一天不存在。" : "起始日期不能晚於結束日期。" }}</p>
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
.sheet__day {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
  width: 190px;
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
