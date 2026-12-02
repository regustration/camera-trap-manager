<script setup lang="ts">
// The strip above the event list: which batch (one SD card) is open, how far along its tagging is, and what can be done
// with it next (mark it completed, archive it, reopen it). The batch itself is chosen in the sidebar, so there is only
// one place that decides the scope.
import { computed, ref, watch } from "vue";
import type { EventRow, ProjectBatch } from "../api";
import { CURATION_LABEL, progressOf, rangeLabel } from "../batches";

export type BatchAction = "complete" | "archive" | "reopen";

const props = defineProps<{
  /** null = all batches of the deployment. */
  batch: ProjectBatch | null;
  /** The events on screen (already limited to the batch). */
  events: EventRow[];
  /** How many batches the deployment has. */
  batchCount: number;
  /** Editors may change the state; everyone else just sees it. */
  canEdit?: boolean;
  /** A change is being saved. */
  busy?: boolean;
  /** The deployment's timezone, shown beside the file count. */
  tz: string;
}>();
const emit = defineEmits<{ act: [action: BatchAction] }>();

const progress = computed(() => progressOf(props.events));
const fileCount = computed(() => props.events.reduce((n, e) => n + e.media.length, 0));
const percent = computed(() => (progress.value.total ? Math.round((progress.value.tagged / progress.value.total) * 100) : 0));
const allDone = computed(() => props.batch?.curation === "IN_PROGRESS" && progress.value.total > 0 && progress.value.untagged === 0);

// Completing with events left, and archiving, ask once more: both are easy to click by accident.
const confirming = ref<"complete" | "archive" | null>(null);
watch(
  () => [props.batch?.id, props.batch?.curation],
  () => (confirming.value = null),
);

function ask(action: "complete" | "archive") {
  if (action === "complete" && progress.value.untagged === 0) emit("act", "complete");
  else confirming.value = action;
}
function confirm() {
  const action = confirming.value;
  confirming.value = null;
  if (action) emit("act", action);
}
</script>

<template>
  <section class="bar" :class="{ locked: batch?.curation === 'ARCHIVED' }" aria-label="批次">
    <!-- the batch name and camera are already in the page header: this card says state, dates, size -->
    <div class="top">
      <template v-if="batch">
        <span class="state" :class="batch.curation">{{ CURATION_LABEL[batch.curation] }}</span>
        <span class="muted small dates">
          {{ rangeLabel(batch) }}<template v-if="batch.retrievedOn"><template v-if="rangeLabel(batch)"> · </template>{{ batch.retrievedOn }} 回收</template>
        </span>
      </template>
      <strong v-else class="name">全部批次 <span class="muted small">{{ batchCount }} 張 SD 卡</span></strong>
    </div>
    <div class="muted small">{{ fileCount }} 個檔案 · 時區 {{ tz }}</div>
    <div class="prog">
      <div
        class="track"
        role="progressbar"
        :aria-valuenow="progress.tagged"
        aria-valuemin="0"
        :aria-valuemax="progress.total"
        :aria-label="`已標記 ${progress.tagged} / ${progress.total}`"
      >
        <span class="fill" :style="{ width: `${percent}%` }" />
      </div>
      <span class="small">{{ progress.tagged }}/{{ progress.total }} 已標記</span>
    </div>

    <template v-if="batch">
      <p v-if="batch.curation === 'ARCHIVED'" class="note" role="status">
        此批次已歸檔，標記與時間校正已鎖定<template v-if="canEdit">，需解鎖才能修改</template>。
      </p>
      <p v-else-if="allDone" class="note" role="status">這批已全部標完，要標記為完成嗎？</p>
      <p v-else-if="batch.curation === 'COMPLETED'" class="note" role="status">這批已標記完成，可以歸檔；歸檔前仍可修改標記。</p>

      <div v-if="canEdit" class="actions">
        <template v-if="confirming">
          <strong class="small">
            <template v-if="confirming === 'complete'">還有 {{ progress.untagged }} 個事件沒標記，仍要標記為完成？</template>
            <template v-else>歸檔後這批的標記與時間校正會鎖住（之後可以解鎖）。要歸檔嗎？</template>
          </strong>
          <button type="button" class="primary" :disabled="busy" @click="confirm">確定</button>
          <button type="button" :disabled="busy" @click="confirming = null">取消</button>
        </template>
        <template v-else-if="batch.curation === 'IN_PROGRESS'">
          <button type="button" :class="{ primary: allDone }" :disabled="busy" @click="ask('complete')">標記完成</button>
        </template>
        <template v-else-if="batch.curation === 'COMPLETED'">
          <button type="button" class="primary" :disabled="busy" @click="ask('archive')">歸檔</button>
          <button type="button" :disabled="busy" @click="emit('act', 'reopen')">繼續標記</button>
        </template>
        <template v-else>
          <button type="button" :disabled="busy" @click="emit('act', 'reopen')">解鎖</button>
        </template>
      </div>
    </template>
  </section>
</template>

<style scoped>
.bar {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 8px;
  padding: 8px 10px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
}
.top {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.state {
  flex: none;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  background: var(--ok-bg);
  color: var(--accent);
}
.state.ARCHIVED {
  background: var(--bg);
  color: var(--muted);
}
.small {
  font-size: 0.8rem;
}
.prog {
  display: flex;
  align-items: center;
  gap: 8px;
}
.track {
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: var(--bg);
  overflow: hidden;
}
.fill {
  display: block;
  height: 100%;
  background: var(--accent);
}
.note {
  margin: 2px 0 0;
  font-size: 0.85rem;
}
.locked .note {
  color: var(--muted);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
}
</style>
