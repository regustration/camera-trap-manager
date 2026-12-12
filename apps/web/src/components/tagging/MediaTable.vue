<script setup lang="ts">
import { api, type MediaRow } from "@/api";
import StarRating from "@/components/shared/StarRating.vue";
import {
  STATUS_LABEL,
  formatBytes,
  formatDuration,
  formatInstant,
  describeOverlay,
  formatWall,
  isProcessing,
  parseIssues,
} from "@/lib/format";

defineProps<{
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
}>();
defineEmits<{
  play: [row: MediaRow];
  correct: [row: MediaRow, button: HTMLElement];
  dismiss: [row: MediaRow];
  restore: [row: MediaRow];
}>();
</script>

<template lang="pug">
  .wrap
    table
      thead
        tr
          th.thumbcol 縮圖／檔名
          th(v-if="batchNames") 批次
          th(:title="`校正後的真實時間，以 ${tz} 顯示；校正過的會在下方淡色列出相機原本記錄的時間`") 紀錄時間（{{ tz }}）
          th.stcol 狀態
          th 星等
          th 長度
          th 大小
          th 解析度
          th(title="相機燒錄在畫面底部資訊條上的內容，由背景程式讀取") 畫面資訊
          th
      tbody
        tr(v-for="r in rows" :key="r.id" :class="{ active: r.id === activeAnchorId }")
          td.thumbcol
            button.thumb(:aria-label="`播放 ${r.originalFilename}`" @click="$emit('play', r)")
              img(
                v-if="r.hasThumb"
                :src="api.thumbUrl(r.id)"
                :alt="r.originalFilename"
                width="112"
                height="63"
                loading="lazy"
              )
              span.ph(v-else :class="{ failed: r.status === 'FAILED' }") {{ r.status === "FAILED" ? "處理失敗" : isProcessing(r.status) ? "處理中…" : "無縮圖" }}
            .fname {{ r.originalFilename }}
            .proc.muted(v-if="isProcessing(r.status)") 瀏覽版處理中
            .proc.fail(v-else-if="r.status === 'FAILED'") 瀏覽版轉檔失敗（仍可播放原始檔）
          td.nw(v-if="batchNames") {{ (r.batchId && batchNames.get(r.batchId)) || "（未分批）" }}
          td.mono.nw
            | {{ formatInstant(r.takenAt, tz) }}
            .cam(v-if="formatWall(r.cameraTimeRaw) !== formatInstant(r.takenAt, tz)" title="相機記錄的原始時間（未校正）") {{ formatWall(r.cameraTimeRaw) }}
          td.st
            span.badge(:class="r.timeStatus") {{ STATUS_LABEL[r.timeStatus] }}
            ul.issues(v-if="parseIssues(r.timeNote).length")
              li(v-for="i in parseIssues(r.timeNote)" :key="i.code" :class="{ warning: i.warning }")
                | {{ i.label }}
                span(v-if="i.warning") （提醒）
          td.nw
            StarRating(v-if="r.rating" :model-value="r.rating" readonly)
            span.muted.small(v-else) —
          td.nw {{ formatDuration(r.durationSec) }}
          td.nw
            | {{ formatBytes(r.sizeBytes) }} 
            .muted.small(v-if="r.proxySizeBytes") 瀏覽版 {{ formatBytes(r.proxySizeBytes) }}
          td.mono.nw
            | {{ r.width }}×{{ r.height }}
            span(v-if="r.fps") @{{ Math.round(r.fps) }}
          td.ov
            template(v-if="describeOverlay(r.overlay).state === 'ok'")
              .nw(v-for="p in describeOverlay(r.overlay).parts" :key="p") {{ p }}
              template(v-if="r.overlay.nameMatches === false")
                .mismatch(v-if="!dismissed.has(r.id)")
                  | 與這台相機登錄的名稱不符 
                  button.link(@click="$emit('dismiss', r)") 是辨識錯誤
                .muted.small(v-else)
                  | 已確認為辨識錯誤 
                  button.link(@click="$emit('restore', r)") 還原
            span.muted.small(v-else :title="r.overlay.read ? '畫面資訊條讀不出文字' : '背景程式尚未讀取'") {{ r.overlay.read ? "—" : "讀取中…" }}
          td.actions
            button.link(@click="$emit('play', r)") 播放
            span.muted(v-if="canEdit && r.batchId && lockedBatchIds?.has(r.batchId)" title="此批次已歸檔，需先解鎖才能校正時間") 🔒 已歸檔
            button.link(v-else-if="canEdit" @click="$emit('correct', r, $event.currentTarget as HTMLElement)") 校正時間
        tr(v-if="rows.length === 0")
          td.empty.muted(:colspan="batchNames ? 10 : 9") 沒有符合的檔案
</template>

<style scoped>
.wrap {
  overflow-x: auto;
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
}
th {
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
.thumb {
  display: block;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 4px;
  overflow: hidden;
  background: #000;
  width: 112px;
  height: 63px;
  line-height: 0;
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
  margin-top: 4px;
  padding-left: 4px;
  max-width: 112px;
  word-break: break-all;
  line-height: 1.25;
}
.cam {
  opacity: 0.5;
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
td.st {
  width: 6.5rem;
  max-width: 7.5rem; /* narrow: issue labels wrap onto several lines */
}
.issues {
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
  font-size: 0.8rem;
  color: var(--suspect);
}
.issues .warning {
  color: var(--warn);
}
td.ov {
  min-width: 9rem;
  font-size: 0.85rem;
}
.mismatch {
  color: var(--warn);
  font-size: 0.8rem;
  margin-top: 2px;
}
.actions {
  white-space: nowrap;
}
.empty {
  text-align: center;
  padding: 28px;
}
</style>
