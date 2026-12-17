<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api, type MediaRow, type Observation } from "@/api";
import StarRating from "@/components/shared/StarRating.vue";
import WhenStamp from "@/components/shared/WhenStamp.vue";
import {
  STATUS_LABEL,
  formatBytes,
  formatDuration,
  formatInstant,
  summarizeObservations,
  describeOverlay,
  isProcessing,
  parseIssues,
} from "@/lib/format";

const props = defineProps<{
  rows: MediaRow[];
  /** Batch names by id: given when several batches are listed together, which adds a "批次" column. */
  batchNames?: ReadonlyMap<string, string> | null;
  /** Files of these (archived) batches cannot be corrected. */
  lockedBatchIds?: ReadonlySet<string>;
  tz: string;
  activeAnchorId: string | null;
  canEdit: boolean;
  /** Media ids whose camera-name mismatch the user confirmed as an OCR misread. */
  dismissed: ReadonlySet<string>;
  /** Saves a hand-corrected temperature / pressure; resolves to an error message, or null when it worked. */
  saveOverlay?: (row: MediaRow, patch: { temperatureC: number | null; pressureInHg: number | null }) => Promise<string | null>;
  /** The name registered on the camera: what a misread name can be corrected to (editors only). */
  registeredName?: string | null;
  /** The observations (species tags) of the event each file belongs to, by media id. */
  observationsByMedia: ReadonlyMap<string, Observation[]>;
  /** The file shown as selected (being played, or just closed: the parent clears it after a moment). */
  highlightId?: string | null;
  /** The video dialog is open: the selected row is kept in view as the dialog steps through the list. */
  playing?: boolean;
  /** Said when no row is left, with the reason (nothing in this batch, or the filters hid everything). */
  emptyMessage?: string;
  /** A way out of the empty list (show everything of this batch / clear the filters). */
  emptyActionLabel?: string;
  /** A narrow window: only the thumbnail and the time are columns; the rest sits under 詳細資料 in the time cell. */
  compact?: boolean;
}>();
const emit = defineEmits<{
  play: [row: MediaRow];
  correct: [row: MediaRow, button: HTMLElement];
  dismiss: [row: MediaRow];
  "correct-name": [row: MediaRow];
  restore: [row: MediaRow];
  "empty-action": [];
}>();

// Hand-correcting the temperature / pressure the strip reader got wrong (or could not read).
const editing = ref<string | null>(null);
const draftT = ref("");
const draftP = ref("");
const editErr = ref<string | null>(null);
const saving = ref(false);
function startEdit(r: MediaRow) {
  editing.value = r.id;
  draftT.value = r.overlay.temperatureC === null ? "" : String(r.overlay.temperatureC);
  draftP.value = r.overlay.pressureInHg === null ? "" : r.overlay.pressureInHg.toFixed(2);
  editErr.value = null;
}
async function saveEdit(r: MediaRow) {
  if (!props.saveOverlay || saving.value) return;
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  const patch = { temperatureC: num(draftT.value), pressureInHg: num(draftP.value) };
  if ((patch.temperatureC !== null && Number.isNaN(patch.temperatureC)) || (patch.pressureInHg !== null && Number.isNaN(patch.pressureInHg))) {
    editErr.value = "請輸入數字";
    return;
  }
  saving.value = true;
  editErr.value = await props.saveOverlay(r, patch);
  saving.value = false;
  if (!editErr.value) editing.value = null;
}

const lockedRow = (r: MediaRow) => !!(r.batchId && props.lockedBatchIds?.has(r.batchId));
/** Clicking the time opens the correction form: only for editors, and not on an archived batch. */
const canCorrect = (r: MediaRow) => props.canEdit && !lockedRow(r);
function correct(r: MediaRow, e: Event) {
  if (canCorrect(r)) emit("correct", r, e.currentTarget as HTMLElement);
}

/** Why a time is flagged, for the tooltip on the 可疑 tag (the status column that used to list this is gone). */
const issueText = (r: MediaRow) =>
  parseIssues(r.timeNote)
    .map((i) => i.label + (i.warning ? "（提醒）" : ""))
    .join("、");

// The page has the only vertical scrollbar. The box scrolls sideways (so the first column can stay pinned), which makes
// it a scroll container for CSS "position: sticky; top": the header row could not stick to the window. So it is
// slid down by hand instead: --head-y is how far the window has scrolled past the top of the table, under the
// pinned banners/filters (App.vue sets --files-sticky-h on a parent).
const wrapEl = ref<HTMLElement | null>(null);
// Stepping through the files in the dialog moves the selection: keep that row on screen (under the pinned header).
watch(
  () => props.rows.length,
  () => schedulePin(),
);
watch(
  () => props.highlightId,
  (id) => {
    if (!id || !props.playing) return;
    void nextTick(() => {
      const tr = [...(wrapEl.value?.querySelectorAll<HTMLElement>("tbody tr[data-id]") ?? [])].find((x) => x.dataset.id === id);
      tr?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  },
);
let frame = 0;
function pinHead() {
  frame = 0;
  const wrap = wrapEl.value;
  const thead = wrap?.querySelector("thead");
  if (!wrap || !thead) return;
  const stickyH = parseFloat(getComputedStyle(wrap).getPropertyValue("--files-sticky-h")) || 0;
  const rect = wrap.getBoundingClientRect();
  const headH = thead.getBoundingClientRect().height;
  // No rows: the header stays put, or it would slide over the message below it.
  if (!props.rows.length) {
    wrap.style.setProperty("--head-y", "0px");
    return;
  }
  const y = Math.min(Math.max(stickyH - rect.top, 0), Math.max(rect.height - headH, 0));
  wrap.style.setProperty("--head-y", `${y}px`);
}
const schedulePin = () => {
  if (!frame) frame = requestAnimationFrame(pinHead);
};
onMounted(() => {
  pinHead();
  window.addEventListener("scroll", schedulePin, { passive: true });
  window.addEventListener("resize", schedulePin);
});
onBeforeUnmount(() => {
  window.removeEventListener("scroll", schedulePin);
  window.removeEventListener("resize", schedulePin);
  if (frame) cancelAnimationFrame(frame);
});
</script>

<template lang="pug">
  .wrap(ref="wrapEl")
    table(:class="{ compact }")
      thead
        tr
          th.thumbcol 縮圖／檔名
          th(v-if="batchNames") 批次
          th(:title="`校正後的真實時間，以 ${tz} 顯示`") 紀錄時間（{{ tz }}）
          th(:class="{ detail: compact }") 物種
          th.detail 星等
          th.detail 長度
          th.detail 大小
          th.detail 解析度
          th.detail(title="相機燒錄在畫面底部資訊條上的內容，由背景程式讀取") 畫面資訊
      tbody
        tr(
          v-for="r in rows"
          :key="r.id"
          :data-id="r.id"
          :class="{ active: r.id === activeAnchorId, selected: r.id === highlightId }"
        )
          td.thumbcol(@click="$emit('play', r)")
            button.thumb(:aria-label="`播放 ${r.originalFilename}`")
              img(
                v-if="r.hasThumb"
                :src="api.thumbUrl(r.id)"
                :alt="r.originalFilename"
                width="112"
                height="63"
                loading="lazy"
              )
              span.ph(v-else :class="{ failed: r.status === 'FAILED' }") {{ r.status === "FAILED" ? "處理失敗" : isProcessing(r.status) ? "處理中…" : "無縮圖" }}
              span.play(aria-hidden="true")
                svg(viewBox="0 0 24 24" width="22" height="22" fill="currentColor")
                  path(d="M8 5v14l11-7z")
            .fname {{ r.originalFilename }}
            .proc.muted(v-if="isProcessing(r.status)") 瀏覽版處理中
            .proc.fail(v-else-if="r.status === 'FAILED'") 瀏覽版轉檔失敗（仍可播放原始檔）
          td.nw(v-if="batchNames") {{ (r.batchId && batchNames.get(r.batchId)) || "（未分批）" }}
          td.when.nw(
            :class="{ suspect: r.timeStatus === 'SUSPECT', clickable: canCorrect(r) }"
            :title="lockedRow(r) && canEdit ? '此批次已歸檔，需先解鎖才能校正時間' : canCorrect(r) ? '校正時間' : undefined"
            :role="canCorrect(r) ? 'button' : undefined"
            :tabindex="canCorrect(r) ? 0 : undefined"
            @click="correct(r, $event)"
            @keydown.enter.self="correct(r, $event)"
            @keydown.space.prevent.self="correct(r, $event)"
          )
            WhenStamp.-mt-3(:at="r.takenAt" :tz="tz")
              span.badge.absolute(v-if="r.timeStatus === 'SUSPECT'" :class="r.timeStatus" :title="issueText(r) || undefined") {{ STATUS_LABEL.SUSPECT }}
              span.badge.absolute(v-else-if="r.timeStatus === 'CORRECTED'" :class="r.timeStatus") {{ STATUS_LABEL.CORRECTED }}
            //- the time is a button (click, Enter or Space): say so where it is
            .fix(v-if="canCorrect(r)" :class="{ on: r.timeStatus === 'SUSPECT' }" aria-hidden="true") 校正時間 ›
            details.more(v-if="compact" @click.stop)
              summary 詳細資料
              dl
                div
                  dt 物種
                  dd {{ observationsByMedia.get(r.id)?.length ? summarizeObservations(observationsByMedia.get(r.id) ?? []).map((c) => c.label).join("、") : "—" }}
                div
                  dt 星等
                  dd {{ r.rating ? "★".repeat(r.rating) : "—" }}
                div
                  dt 長度
                  dd {{ formatDuration(r.durationSec) }}
                div
                  dt 大小
                  dd {{ formatBytes(r.sizeBytes) }}
                div
                  dt 解析度
                  dd {{ r.width }}×{{ r.height }}{{ r.fps ? ` @${Math.round(r.fps)}` : "" }}
                div(v-if="describeOverlay(r.overlay).state === 'ok'")
                  dt 畫面資訊
                  dd {{ describeOverlay(r.overlay).parts.join("　") }}
          td.sp(:class="{ detail: compact }")
            span.chips(v-if="observationsByMedia.get(r.id)?.length")
              span.chip(v-for="c in summarizeObservations(observationsByMedia.get(r.id) ?? [])" :key="c.key" :class="c.type") {{ c.label }}
            span.muted.small(v-else :title="r.eventId ? '這個事件還沒有標記' : '尚未歸入事件'") —
          td.nw.detail
            //- read-only: stars are set in the video dialog (click the thumbnail)
            StarRating(v-if="r.rating" :model-value="r.rating" readonly)
            span.muted.small(v-else) —
          td.nw.detail {{ formatDuration(r.durationSec) }}
          td.nw.detail
            | {{ formatBytes(r.sizeBytes) }}
            .muted.small(v-if="r.proxySizeBytes") 瀏覽版 {{ formatBytes(r.proxySizeBytes) }}
          td.mono.detail.nw
            | {{ r.width }}×{{ r.height }}
            span(v-if="r.fps") @{{ Math.round(r.fps) }}
          td.ov.detail
            template(v-if="describeOverlay(r.overlay).state === 'ok'")
              .nw(v-for="p in describeOverlay(r.overlay).parts" :key="p") {{ p }}
              template(v-if="r.overlay.nameMatches === false")
                .mismatch(v-if="!dismissed.has(r.id)")
                  | 與這台相機登錄的名稱不符
                  button.link(v-if="canCorrect(r) && registeredName" @click="$emit('correct-name', r)") 改成 {{ registeredName }}
                  button.link(@click="$emit('dismiss', r)") 是辨識錯誤
                .muted.small(v-else)
                  | 已確認為辨識錯誤
                  button.link(@click="$emit('restore', r)") 還原
            span.muted.small(v-else :title="r.overlay.read ? '畫面資訊條讀不出文字' : '背景程式尚未讀取'") {{ r.overlay.read ? "—" : "讀取中…" }}
            template(v-if="saveOverlay && r.overlay.read && canCorrect(r)")
              form.ov-edit(v-if="editing === r.id" @submit.prevent="saveEdit(r)" @click.stop)
                label
                  | 溫度 °C
                  input(v-model="draftT" type="number" inputmode="decimal" step="0.1" min="-40" max="60")
                label
                  | 氣壓 inHg
                  input(v-model="draftP" type="number" inputmode="decimal" step="0.01" min="24" max="32")
                p.err(v-if="editErr" role="alert") {{ editErr }}
                .ov-edit__actions
                  button(type="submit" :disabled="saving") {{ saving ? "儲存中…" : "儲存" }}
                  button.link(type="button" @click="editing = null") 取消
              button.link.small(v-else type="button" @click="startEdit(r)") 修正溫度、氣壓
        tr(v-if="rows.length === 0")
          td.empty(:colspan="batchNames ? 9 : 8")
            .empty__msg(role="status")
              p.muted {{ emptyMessage ?? "沒有符合的檔案" }}
              button.link(v-if="emptyActionLabel" type="button" @click="emit('empty-action')") {{ emptyActionLabel }}
</template>

<style scoped>
.wrap {
  /* Fills the window below the pinned banners/filters (App.vue sets --files-sticky-h), even with few rows. Scrolls
     sideways only: the page itself scrolls vertically. */
  overflow-x: auto;
  min-height: calc(100vh - var(--files-sticky-h, 0px));
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
}
table {
  width: 100%;
  border-collapse: collapse;
  min-width: 1100px;
}
th,
td {
  padding: 10px 12px;
  text-align: left;
  border-bottom: 1px solid var(--line);
  vertical-align: top;
  place-content: center;
}
th {
  position: relative;
  z-index: 2;
  transform: translateY(var(--head-y, 0px)); /* see pinHead() */
  background: var(--surface);
  box-shadow: inset 0 -1px 0 var(--line); /* collapsed borders do not travel with a moved cell */
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--muted);
  white-space: nowrap;
}
tbody tr:last-child td {
  border-bottom: none;
}
tr.active td {
  background: var(--corrected-bg);
}
tbody tr td {
  transition: background-color 0.6s ease; /* the selection fades out when it is cleared */
}
tbody tr {
  scroll-margin-top: calc(var(--files-sticky-h, 0px) + 56px); /* below the pinned filters and header */
}
tbody tr.selected td {
  background: color-mix(in srgb, var(--accent) 22%, var(--surface));
}
/* a faint version of the "being corrected" colour; mixed over the surface so the pinned (opaque) first column matches */
tbody tr:not(.active):hover td {
  background: color-mix(in srgb, var(--corrected-bg) 55%, var(--surface));
}
tbody tr td.when.clickable {
  cursor: pointer;
}
tbody tr:not(.active) td.when.clickable:hover,
tbody tr.active td.when.clickable:hover {
  background: var(--corrected-bg);
}
.thumbcol {
  width: 128px;
  padding-right: 4px;
  /* pinned to the left so the file stays identifiable while scrolling right */
  position: sticky;
  left: 0;
  z-index: 1;
  background: var(--surface);
  box-shadow: 1px 0 0 var(--line);
}
/* The header is moved by script, one frame behind the page scroll: rows would show through the gap between the pinned
   filters and the header. Each cell grows an opaque strip upwards; it hides under the pinned block, and the box's own
   overflow clips it when the header is at rest. */
th::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 100%;
  height: 48px;
  background: var(--surface);
}
th.thumbcol {
  z-index: 3; /* pinned both ways: stays above the other header cells and the body cells */
  box-shadow: 1px 0 0 var(--line), inset 0 -1px 0 var(--line);
}
td.thumbcol {
  cursor: pointer;
}
.thumb {
  position: relative;
  display: block;
  padding: 0;
  border: 0;
  border-radius: 4px 4px 0 0;
  overflow: clip;
  background: #000;
  width: 112px;
  height: 63px;
  line-height: 0;
}
.play {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #fff;
  background: rgb(0 0 0 / 0.4);
  opacity: 0;
  transition: opacity 0.12s;
  pointer-events: none;
}
td.thumbcol:hover .play,
.thumb:focus-visible .play {
  opacity: 1;
}
.thumb img {
  display: block;
  width: 112px;
  height: 63px;
  object-fit: cover;
}
.ph {
  display: grid;
  place-items: center;
  width: 112px;
  height: 63px;
  font-size: 0.75rem;
  line-height: 1.2;
  color: var(--muted);
  background: var(--surface);
}
.ph.failed {
  color: var(--danger);
}
.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}
.fname {
  font-size: 0.7em;
  padding-inline: 4px;
  max-width: 112px;
  word-break: break-all;
  line-height: 1.25;
  background-color: black;
  color: white;
  border-radius: 0 0 4px 4px;
}

.when .badge {
  margin-top: 4px;
  font-size: 0.75rem;
}
.when.suspect {
  color: var(--suspect);
}
.proc {
  font-size: 0.7rem;
  max-width: 112px;
  margin-top: 2px;
}
.proc.fail {
  color: var(--danger);
}
.small {
  font-size: 0.8rem;
}
td.nw {
  white-space: nowrap;
}
td.ov {
  min-width: 9rem;
  font-size: 0.85rem;
}
td.sp {
  min-width: 7rem;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.chip {
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.8rem;
  background: var(--ok-bg);
  color: var(--ok);
  font-weight: 600;
}
.chip.blank,
.chip.human,
.chip.vehicle,
.chip.unknown,
.chip.unclassified {
  background: var(--corrected-bg);
  color: var(--corrected);
}
.ov-edit {
  display: grid;
  gap: 4px;
  margin-top: 4px;
  font-size: 0.8rem;
}
.ov-edit label {
  display: grid;
  gap: 2px;
}
.ov-edit input {
  width: 7rem;
}
.ov-edit__actions {
  display: flex;
  gap: 8px;
  align-items: center;
}
.mismatch {
  color: var(--warn);
  font-size: 0.8rem;
  margin-top: 2px;
}
/* narrow window: thumbnail + time only, the table fits the screen */
table.compact {
  min-width: 0;
  table-layout: fixed;
}
table.compact th,
table.compact td {
  padding: 8px;
}
table.compact th.thumbcol,
table.compact td.thumbcol {
  width: 128px;
}
table.compact .detail {
  display: none;
}
.fix {
  margin-top: 2px;
  font-size: 0.75rem;
  color: var(--accent);
  opacity: 0;
}
.fix.on,
td.when:hover .fix,
td.when:focus-visible .fix {
  opacity: 1;
}
@media (hover: none) {
  .fix {
    opacity: 1;
  }
}
.more {
  margin-top: 6px;
  font-size: 0.8rem;
}
.more summary {
  cursor: pointer;
  color: var(--accent);
  padding: 6px 0;
}
.more dl {
  margin: 0;
  display: grid;
  gap: 2px;
}
.more dl div {
  display: flex;
  gap: 8px;
}
.more dt {
  color: var(--muted);
  min-width: 4.5em;
}
.more dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.empty {
  padding: 28px 12px;
}
/* the table is wider than a phone: keep the message at the left edge of the visible part, not centred off-screen */
.empty__msg {
  position: sticky;
  left: 12px;
  width: max-content;
  max-width: calc(100vw - 64px);
}
.empty__msg p {
  margin: 0 0 6px;
}
</style>
