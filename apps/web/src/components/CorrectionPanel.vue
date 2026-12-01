<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ApiError, api, type CorrectionInput, type MediaRow, type PreviewResult, type ProjectBatch } from "../api";
import { batchTitle } from "../batches";
import { formatInstant, formatOffset, formatWall, wallFromInput } from "../format";

const props = defineProps<{
  anchor: MediaRow;
  allMedia: MediaRow[];
  tz: string;
  deploymentId: string;
  /** The deployment's batches: a correction can be limited to the one the file belongs to. */
  batches: ProjectBatch[];
}>();
const emit = defineEmits<{ close: []; applied: [] }>();

const PREVIEW_ROWS = 8;
const trueInput = ref("");
const spanDays = ref(30);
const reason = ref("");
const preview = ref<PreviewResult | null>(null);
const error = ref<string | null>(null);
const loadingPreview = ref(false);
const applying = ref(false);

// Limiting to one batch only makes sense when the file has one and the deployment has others to leave alone.
const ownBatch = computed(() => (props.anchor.batchId && props.batches.length > 1 ? (props.batches.find((b) => b.id === props.anchor.batchId) ?? null) : null));
const scope = ref<"batch" | "deployment">("batch");
const batchId = computed(() => (ownBatch.value && scope.value === "batch" ? ownBatch.value.id : undefined));
/** The files the correction can reach: the whole deployment, or just this card. */
const candidates = computed(() => (batchId.value ? props.allMedia.filter((m) => m.batchId === batchId.value) : props.allMedia));

const names = computed(() => new Map(props.allMedia.map((m) => [m.id, m])));
const trueWall = computed(() => wallFromInput(trueInput.value));
const validSpan = computed(() => Number.isFinite(spanDays.value) && spanDays.value > 0);
const input = computed<CorrectionInput | null>(() =>
  trueWall.value && validSpan.value
    ? { method: "ANCHOR", anchorId: props.anchor.id, trueWall: trueWall.value, spanDays: spanDays.value }
    : null,
);

const alreadyFine = computed(
  () => preview.value?.affected.filter((a) => names.value.get(a.id)?.timeStatus === "OK").length ?? 0,
);

let timer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;
watch(
  [input, batchId],
  ([val]) => {
    clearTimeout(timer);
    preview.value = null;
    error.value = null;
    if (!val) return;
    timer = setTimeout(async () => {
      const mine = ++seq;
      loadingPreview.value = true;
      try {
        const res = await api.preview(
          props.tz,
          candidates.value.map((m) => ({ id: m.id, rawWall: m.cameraTimeRaw })),
          val,
        );
        if (mine === seq) preview.value = res;
      } catch (e) {
        if (mine === seq) error.value = (e as Error).message;
      } finally {
        if (mine === seq) loadingPreview.value = false;
      }
    }, 300);
  },
  { immediate: true },
);
onBeforeUnmount(() => clearTimeout(timer));

async function apply() {
  if (!input.value || !preview.value) return;
  applying.value = true;
  error.value = null;
  try {
    await api.applyCorrection(props.deploymentId, input.value, reason.value.trim(), batchId.value);
    emit("applied");
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : String(e);
  } finally {
    applying.value = false;
  }
}
</script>

<template>
  <section class="panel" aria-label="校正時間">
    <header>
      <h2>校正時間</h2>
      <button class="link" @click="emit('close')">取消</button>
    </header>

    <p class="intro">
      對照這支影片，填入它<strong>實際拍攝的時間</strong>，系統會算出相機時鐘的誤差，套用到同一段錯誤時鐘的檔案。原始時間不會被改動，之後可以還原。
    </p>

    <dl>
      <dt>校正的檔案</dt>
      <dd>{{ anchor.originalFilename }}</dd>
      <dt>相機記錄的時間</dt>
      <dd class="mono">{{ formatWall(anchor.cameraTimeRaw) }}</dd>
    </dl>

    <fieldset v-if="ownBatch" class="scope">
      <legend>套用到</legend>
      <label class="radio">
        <input v-model="scope" type="radio" value="batch" />
        僅這個批次（{{ batchTitle(ownBatch) }}）
      </label>
      <label class="radio">
        <input v-model="scope" type="radio" value="deployment" />
        整個布設（所有批次，範圍內的檔案都會動）
      </label>
    </fieldset>

    <div class="fields">
      <label>
        實際拍攝時間（{{ tz }}）
        <input v-model="trueInput" type="datetime-local" step="1" />
      </label>
      <label>
        套用範圍（相機記錄時間前後各幾天）
        <input v-model.number="spanDays" type="number" min="1" step="1" />
      </label>
      <label class="wide">
        原因（選填）
        <input v-model="reason" type="text" maxlength="500" placeholder="例如：電池更換後時鐘重設" />
      </label>
    </div>

    <p v-if="!trueWall" class="muted">請先填入實際拍攝時間，會立即顯示預覽。</p>
    <p v-else-if="!validSpan" class="err">套用範圍必須大於 0。</p>
    <p v-if="loadingPreview" class="muted">計算預覽中…</p>
    <p v-if="error" class="err" role="alert">{{ error }}</p>

    <div v-if="preview" class="preview">
      <p>
        偏移量 <strong class="mono">{{ formatOffset(preview.offsetSec) }}</strong>，將影響
        <strong>{{ preview.affected.length }}</strong> 個檔案
        <span class="muted">（相機記錄時間 {{ preview.rawFrom ? formatWall(preview.rawFrom) : "—" }} ～
          {{ preview.rawTo ? formatWall(preview.rawTo) : "—" }}）</span>
      </p>
      <p v-if="alreadyFine > 0" class="warn" role="status">
        注意：其中 {{ alreadyFine }} 個檔案目前時間是「正常」，確定它們也該一起校正嗎？若不是，請縮小套用範圍。
      </p>
      <table>
        <thead>
          <tr>
            <th>檔名</th>
            <th>校正前（{{ tz }}）</th>
            <th>校正後（{{ tz }}）</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="a in preview.affected.slice(0, PREVIEW_ROWS)" :key="a.id">
            <td>{{ names.get(a.id)?.originalFilename }}</td>
            <td class="mono">{{ formatInstant(a.beforeUtc, tz) }}</td>
            <td class="mono">{{ formatInstant(a.afterUtc, tz) }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="preview.affected.length > PREVIEW_ROWS" class="muted">
        另有 {{ preview.affected.length - PREVIEW_ROWS }} 個檔案未列出。
      </p>
    </div>

    <footer>
      <button class="primary" :disabled="!preview || applying" @click="apply">
        {{ applying ? "套用中…" : "確認套用" }}
      </button>
    </footer>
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
  color: var(--muted);
  margin: 8px 0 12px;
  max-width: 70ch;
}
dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 16px;
  margin: 0 0 14px;
}
dt {
  color: var(--muted);
}
dd {
  margin: 0;
}
.scope {
  border: 0;
  padding: 0;
  margin: 0 0 12px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 20px;
}
.scope legend {
  padding: 0;
  margin-bottom: 4px;
  font-size: 0.9rem;
}
label.radio {
  flex-direction: row;
  align-items: center;
  gap: 6px;
}
.fields {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 20px;
  margin-bottom: 12px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
}
label.wide {
  flex: 1 1 280px;
}
.preview {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.preview table {
  border-collapse: collapse;
  width: 100%;
  max-width: 760px;
}
.preview th,
.preview td {
  text-align: left;
  padding: 6px 10px;
  border-bottom: 1px solid var(--line);
  font-size: 0.9rem;
}
.preview th {
  color: var(--muted);
  font-weight: 600;
}
.err {
  color: var(--danger);
}
.warn {
  color: var(--warn);
  background: var(--suspect-bg);
  padding: 8px 10px;
  border-radius: 6px;
}
footer {
  margin-top: 14px;
}
</style>
