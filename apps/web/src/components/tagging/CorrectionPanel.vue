<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ApiError, api, type CorrectionInput, type CorrectionRow, type MediaRow, type PreviewResult, type ProjectBatch } from "@/api";
import { batchTitle } from "@/lib/batches";
import { STATUS_LABEL, formatInstant, formatOffset, formatWall, parseIssues, wallFromInput } from "@/lib/format";

const props = defineProps<{
  anchor: MediaRow;
  allMedia: MediaRow[];
  tz: string;
  deploymentId: string;
  /** The deployment's corrections: the reason behind a 已校正 time is read from them. */
  corrections: CorrectionRow[];
  /** The deployment's batches: a correction can be limited to the one the file belongs to. */
  batches: ProjectBatch[];
  /** The button that opened the popover: it is placed next to it. */
  anchorEl: HTMLElement | null;
}>();
const emit = defineEmits<{ close: []; applied: [] }>();

// ---- popover placement: fixed next to the button, flipped above it when there is more room there
const panelEl = ref<HTMLElement | null>(null);
const pos = ref<Record<string, string>>({});
function place() {
  const a = props.anchorEl;
  if (!a || !a.isConnected) return;
  const r = a.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const gap = 6;
  const margin = 12;
  const width = Math.min(640, vw - 2 * margin);
  const below = vh - r.bottom - gap - margin;
  const above = r.top - gap - margin;
  const s: Record<string, string> = {
    width: `${width}px`,
    left: `${Math.min(Math.max(r.right - width, margin), vw - width - margin)}px`,
  };
  if (below >= 360 || below >= above) {
    s.top = `${r.bottom + gap}px`;
    s.maxHeight = `${Math.max(below, 160)}px`;
  } else {
    s.bottom = `${vh - r.top + gap}px`;
    s.maxHeight = `${Math.max(above, 160)}px`;
  }
  pos.value = s;
}
function onPointerDown(e: PointerEvent) {
  const t = e.target as Node;
  if (panelEl.value?.contains(t) || props.anchorEl?.contains(t)) return;
  emit("close");
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") emit("close");
}
onMounted(() => {
  place();
  window.addEventListener("resize", place);
  window.addEventListener("scroll", place, true); // capture: the table scrolls inside its own box
  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  window.removeEventListener("resize", place);
  window.removeEventListener("scroll", place, true);
  document.removeEventListener("pointerdown", onPointerDown);
  document.removeEventListener("keydown", onKey);
});

// ---- why the time is flagged: shown first, so a person knows what they are fixing (or what was fixed, and why)
const issues = computed(() => parseIssues(props.anchor.timeNote));
/** The detail text the API stored with each issue ("CODE: message; CODE: message"). */
const issueDetails = computed(() =>
  (props.anchor.timeNote ?? "")
    .split("; ")
    .map((x) => x.replace(/^[A-Z_]+: /, "").trim())
    .filter(Boolean),
);
/** Live corrections that reach this file: its batch, and its camera time inside the range. */
const appliedCorrections = computed(() => {
  const raw = Date.parse(props.anchor.cameraTimeRaw);
  return props.corrections.filter((c) => {
    if (c.revertedAt) return false;
    if (c.scope.batchId && c.scope.batchId !== props.anchor.batchId) return false;
    const from = c.scope.rawFrom ? Date.parse(c.scope.rawFrom) : -Infinity;
    const to = c.scope.rawTo ? Date.parse(c.scope.rawTo) : Infinity;
    return raw >= from && raw <= to;
  });
});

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

<template lang="pug">
  Teleport(to="body")
    section.panel(ref="panelEl" :style="pos" role="dialog" aria-label="校正時間")
      header
        h2 校正時間
        button.link(@click="emit('close')") 取消
      p.intro
        | 對照這支影片，填入它
        strong 實際拍攝的時間
        | ，系統會算出相機時鐘的誤差，套用到同一段錯誤時鐘的檔案。原始時間不會被改動，之後可以還原。
      .why(v-if="anchor.timeStatus !== 'OK'" :class="anchor.timeStatus" role="note")
        strong 時間狀態：{{ STATUS_LABEL[anchor.timeStatus] }}
        template(v-if="anchor.timeStatus === 'SUSPECT'")
          ul(v-if="issues.length")
            li(v-for="(i, n) in issues" :key="i.code")
              | {{ i.label }}{{ i.warning ? "（提醒）" : "" }}
              span.muted(v-if="issueDetails[n]") 　{{ issueDetails[n] }}
          p(v-else) 系統判斷這個時間看起來不對（沒有留下詳細說明）。
        template(v-else)
          p(v-if="!appliedCorrections.length") 這個檔案的時間已經校正過（找不到對應的校正紀錄）。
          ul(v-else)
            li(v-for="c in appliedCorrections" :key="c.id")
              span.mono {{ formatOffset(c.offsetSec) }}
              | 　{{ c.reason ? `事由：${c.reason}` : "（當時沒有填寫事由）" }}
              span.muted 　{{ new Date(c.createdAt).toLocaleString() }}
      dl
        dt 校正的檔案
        dd {{ anchor.originalFilename }}
        dt 相機記錄的時間
        dd.mono {{ formatWall(anchor.cameraTimeRaw) }}
      fieldset.scope(v-if="ownBatch")
        legend 套用到
        label.radio
          input(v-model="scope" type="radio" value="batch")
          |  僅這個批次（{{ batchTitle(ownBatch) }}）
        label.radio
          input(v-model="scope" type="radio" value="deployment")
          |  整個布設（所有批次，範圍內的檔案都會動）
      .fields
        label
          | 實際拍攝時間（{{ tz }}） 
          input(v-model="trueInput" type="datetime-local" step="1")
        label
          | 套用範圍（相機記錄時間前後各幾天） 
          input(v-model.number="spanDays" type="number" min="1" step="1")
        label.wide
          | 原因（選填） 
          input(v-model="reason" type="text" maxlength="500" placeholder="例如：電池更換後時鐘重設")
      p.muted(v-if="!trueWall") 請先填入實際拍攝時間，會立即顯示預覽。
      p.err(v-else-if="!validSpan") 套用範圍必須大於 0。
      p.muted(v-if="loadingPreview") 計算預覽中…
      p.err(v-if="error" role="alert") {{ error }}
      .preview(v-if="preview")
        p
          | 偏移量 
          strong.mono {{ formatOffset(preview.offsetSec) }}
          | ，將影響 
          strong {{ preview.affected.length }}
          |  個檔案 
          span.muted （相機記錄時間 {{ preview.rawFrom ? formatWall(preview.rawFrom) : "—" }} ～ {{ preview.rawTo ? formatWall(preview.rawTo) : "—" }}）
        p.warn(v-if="alreadyFine > 0" role="status") 注意：其中 {{ alreadyFine }} 個檔案目前時間是「正常」，確定它們也該一起校正嗎？若不是，請縮小套用範圍。
        table
          thead
            tr
              th 檔名
              th 校正前（{{ tz }}）
              th 校正後（{{ tz }}）
          tbody
            tr(v-for="a in preview.affected.slice(0, PREVIEW_ROWS)" :key="a.id")
              td {{ names.get(a.id)?.originalFilename }}
              td.mono {{ formatInstant(a.beforeUtc, tz) }}
              td.mono {{ formatInstant(a.afterUtc, tz) }}
        p.muted(v-if="preview.affected.length > PREVIEW_ROWS") 另有 {{ preview.affected.length - PREVIEW_ROWS }} 個檔案未列出。
      footer
        button.primary(:disabled="!preview || applying" @click="apply") {{ applying ? "套用中…" : "確認套用" }}
</template>

<style scoped>
.panel {
  position: fixed;
  z-index: 60;
  overflow-y: auto;
  background: var(--surface);
  border: 1px solid var(--accent);
  border-radius: 8px;
  padding: 16px 20px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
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
.why {
  margin: 0 0 12px;
  padding: 8px 12px;
  border-radius: 6px;
  background: var(--suspect-bg);
  color: var(--suspect);
}
.why.CORRECTED {
  background: var(--corrected-bg);
  color: var(--corrected);
}
.why ul {
  margin: 4px 0 0;
  padding-left: 1.2em;
}
.why p {
  margin: 4px 0 0;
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
