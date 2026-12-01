<script setup lang="ts">
import { api, type MediaRow } from "../api";
import {
  STATUS_LABEL,
  formatBytes,
  formatDuration,
  formatInstant,
  describeOverlay,
  formatWall,
  isProcessing,
  parseIssues,
} from "../format";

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
  correct: [row: MediaRow];
  dismiss: [row: MediaRow];
  restore: [row: MediaRow];
}>();
</script>

<template>
  <div class="wrap">
    <table>
      <thead>
        <tr>
          <th class="thumbcol"><span class="sr">縮圖</span></th>
          <th v-if="batchNames">批次</th>
          <th>檔名</th>
          <th title="相機內建時鐘記錄的時間（尚未校正）">相機記錄時間</th>
          <th :title="`校正後的真實時間，以 ${tz} 顯示`">實際時間（{{ tz }}）</th>
          <th>狀態</th>
          <th>長度</th>
          <th>大小</th>
          <th>解析度</th>
          <th title="相機燒錄在畫面底部資訊條上的內容，由背景程式讀取">畫面資訊</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.id" :class="{ active: r.id === activeAnchorId }">
          <td class="thumbcol">
            <button class="thumb" :aria-label="`播放 ${r.originalFilename}`" @click="$emit('play', r)">
              <img v-if="r.hasThumb" :src="api.thumbUrl(r.id)" :alt="r.originalFilename" width="112" height="63" loading="lazy" />
              <span v-else class="ph" :class="{ failed: r.status === 'FAILED' }">
                {{ r.status === "FAILED" ? "處理失敗" : isProcessing(r.status) ? "處理中…" : "無縮圖" }}
              </span>
            </button>
          </td>
          <td v-if="batchNames" class="nw">{{ (r.batchId && batchNames.get(r.batchId)) || "（未分批）" }}</td>
          <td class="name">
            {{ r.originalFilename }}
            <div v-if="isProcessing(r.status)" class="proc muted">瀏覽版處理中</div>
            <div v-else-if="r.status === 'FAILED'" class="proc fail">瀏覽版轉檔失敗（仍可播放原始檔）</div>
          </td>
          <td class="mono nw">{{ formatWall(r.cameraTimeRaw) }}</td>
          <td class="mono nw">{{ formatInstant(r.takenAt, tz) }}</td>
          <td class="st">
            <span class="badge" :class="r.timeStatus">{{ STATUS_LABEL[r.timeStatus] }}</span>
            <ul v-if="parseIssues(r.timeNote).length" class="issues">
              <li v-for="i in parseIssues(r.timeNote)" :key="i.code" :class="{ warning: i.warning }">
                {{ i.label }}<span v-if="i.warning">（提醒）</span>
              </li>
            </ul>
          </td>
          <td class="nw">{{ formatDuration(r.durationSec) }}</td>
          <td class="nw">
            {{ formatBytes(r.sizeBytes) }}
            <div v-if="r.proxySizeBytes" class="muted small">瀏覽版 {{ formatBytes(r.proxySizeBytes) }}</div>
          </td>
          <td class="mono nw">{{ r.width }}×{{ r.height }}<span v-if="r.fps"> @{{ Math.round(r.fps) }}</span></td>
          <td class="ov">
            <template v-if="describeOverlay(r.overlay).state === 'ok'">
              <div v-for="p in describeOverlay(r.overlay).parts" :key="p" class="nw">{{ p }}</div>
              <template v-if="r.overlay.nameMatches === false">
                <div v-if="!dismissed.has(r.id)" class="mismatch">
                  與這台相機登錄的名稱不符
                  <button class="link" @click="$emit('dismiss', r)">是辨識錯誤</button>
                </div>
                <div v-else class="muted small">
                  已確認為辨識錯誤
                  <button class="link" @click="$emit('restore', r)">還原</button>
                </div>
              </template>
            </template>
            <span v-else class="muted small" :title="r.overlay.read ? '畫面資訊條讀不出文字' : '背景程式尚未讀取'">
              {{ r.overlay.read ? "—" : "讀取中…" }}
            </span>
          </td>
          <td class="actions">
            <button class="link" @click="$emit('play', r)">播放</button>
            <span v-if="canEdit && r.batchId && lockedBatchIds?.has(r.batchId)" class="muted" title="此批次已歸檔，需先解鎖才能校正時間">🔒 已歸檔</span>
            <button v-else-if="canEdit" class="link" @click="$emit('correct', r)">校正時間</button>
          </td>
        </tr>
        <tr v-if="rows.length === 0">
          <td :colspan="batchNames ? 11 : 10" class="empty muted">沒有符合的檔案</td>
        </tr>
      </tbody>
    </table>
  </div>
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
  min-width: 1360px;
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
.name {
  word-break: break-all;
  min-width: 11rem;
}
.proc {
  font-size: 0.8rem;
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
  min-width: 10.5rem; /* keeps the issue labels readable instead of wrapping one character per line */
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
