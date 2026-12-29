<script setup lang="ts">
import { siteName } from "@ctm/core/site";
// 開始標記 always begins here: which batch (one SD card of one camera) to tag. It never opens the newest or the last
// batch by itself. Search, "隱藏已完成", arrow keys, Enter and Esc all work from the keyboard.
import { computed, nextTick, ref, watch } from "vue";
import { NButton, NEmpty, NInput, NModal, NProgress, NSwitch, NTag, type InputInst } from "naive-ui";
import type { ProjectBatch } from "@/api";
import Glyph from "@/components/shared/Glyph.vue";
import { batchTitle } from "@/lib/batches";
import { isDark } from "@/lib/theme";
import { tagButtonColors } from "@/lib/uiTheme";
import { filterPickerBatches, flatRows, groupPickerBatches, pickerEmpty, startDay, stepIndex, taggedLine } from "@/lib/tagging/batchPicker";

const props = defineProps<{
  batches: ProjectBatch[];
  loading: boolean;
  error: string | null;
  /** Who may reopen an archived batch from here. */
  canUnlock: boolean;
  canUpload: boolean;
}>();
const show = defineModel<boolean>("show", { required: true });
const emit = defineEmits<{ select: [batch: ProjectBatch]; unlock: [batch: ProjectBatch]; retry: []; "go-upload": [] }>();

const query = ref("");
const pendingOnly = ref(true);
const cursor = ref(0);
const search = ref<InputInst>();

const rows = computed(() => filterPickerBatches(props.batches, query.value, pendingOnly.value));
const groups = computed(() => groupPickerBatches(rows.value));
const flat = computed(() => flatRows(groups.value));
const current = computed(() => flat.value[cursor.value]);
/** Whether the footer button starts tagging (amber, like every 開始標記) or only looks at a finished batch. */
const tagging = computed(() => !current.value || !(current.value.curation === "ARCHIVED" || !current.value.untaggedEventCount));
const tagColors = computed(() => tagButtonColors(isDark.value));
const empty = computed(() => pickerEmpty(props.batches, rows.value, query.value));
/** What the line above the list adds up: the search narrows it, 隱藏已完成 does not. */
const counted = computed(() => filterPickerBatches(props.batches, query.value, false));
const mediaTotal = computed(() => counted.value.reduce((n, b) => n + b.mediaCount, 0));
const total = computed(() =>
  counted.value.reduce((n, b) => ({ eventCount: n.eventCount + b.eventCount, untaggedEventCount: n.untaggedEventCount + b.untaggedEventCount }), { eventCount: 0, untaggedEventCount: 0 }),
);

watch(show, (open) => {
  if (open) {
    query.value = "";
    pendingOnly.value = true;
    cursor.value = 0;
  }
});
// With nothing pending the list starts on "all batches" so a person is never left on a blank screen.
watch(
  () => [show.value, props.loading, props.batches] as const,
  ([open, loading]) => {
    if (open && !loading && props.batches.length && !props.batches.some((b) => b.untaggedEventCount > 0)) pendingOnly.value = false;
  },
);
watch(flat, () => {
  cursor.value = Math.min(cursor.value, Math.max(0, flat.value.length - 1));
});

function pick(b?: ProjectBatch) {
  if (!b) return;
  show.value = false;
  emit("select", b);
}
const idOf = (i: number) => `pick-batch-${i}`;
function onKey(e: KeyboardEvent) {
  if (e.isComposing) return; // a Chinese input method uses Enter and the arrows itself
  const total = flat.value.length;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    if (!total) return;
    e.preventDefault();
    cursor.value = stepIndex(cursor.value, e.key === "ArrowDown" ? 1 : -1, total);
    void nextTick(() => {
      const el = document.getElementById(idOf(cursor.value));
      if (e.target instanceof HTMLButtonElement) el?.focus();
      el?.scrollIntoView({ block: "nearest" });
    });
  } else if (e.key === "Enter" && current.value) {
    const t = e.target;
    const onRow = t instanceof HTMLButtonElement && t.classList.contains("pick__option");
    if (t instanceof HTMLInputElement || onRow) {
      e.preventDefault();
      pick(current.value);
    }
  }
}
const indexOf = (b: ProjectBatch) => flat.value.findIndex((x) => x.id === b.id);
</script>

<template>
  <NModal v-model:show="show" preset="card" class="pick" title="選擇要標記的批次" :style="{ width: 'min(640px, 96vw)' }" @after-enter="search?.focus()">
    <div @keydown="onKey">
      <p v-if="error" class="pick__err" role="alert">{{ error }} <NButton text type="primary" @click="emit('retry')">重試</NButton></p>
      <p v-else-if="loading" class="muted">載入批次…</p>
      <template v-else>
        <div class="pick__tools">
          <NInput ref="search" v-model:value="query" placeholder="搜尋相機、地點、批次或回收日" clearable aria-label="搜尋批次">
            <template #prefix><Glyph name="search" /></template>
          </NInput>
          <label class="pick__switch">隱藏已完成 <NSwitch v-model:value="pendingOnly" aria-label="隱藏已完成" /></label>
        </div>
        <div class="pick__count" aria-live="polite">{{ counted.length }} 個批次 · {{ mediaTotal }} 個媒體 · {{ taggedLine(total) }}</div>
        <div class="pick__list">
          <NEmpty v-if="empty === 'no-batches'" description="這個專案還沒有批次">
            <template #extra>
              <NButton v-if="canUpload" @click="show = false; emit('go-upload')">到匯入頁面</NButton>
              <span v-else class="muted">請專案管理員匯入影片後再來標記。</span>
            </template>
          </NEmpty>
          <NEmpty v-else-if="empty === 'nothing-pending'" description="所有批次都標記完了" />
          <NEmpty v-else-if="empty === 'no-match'" description="找不到符合條件的批次">
            <template #extra><NButton @click="query = ''">清除搜尋</NButton></template>
          </NEmpty>
          <template v-for="g in groups" :key="g.deploymentId">
            <h3 class="pick__group"><Glyph name="pin" :size="16" />{{ siteName(g) }}</h3>
            <div v-for="b in g.batches" :key="b.id" class="pick__row">
              <button
                :id="idOf(indexOf(b))"
                type="button"
                class="pick__option"
                :aria-pressed="cursor === indexOf(b)"
                @click="cursor = indexOf(b)"
                @focus="cursor = indexOf(b)"
                @dblclick="pick(b)"
              >
                <span><strong>{{ batchTitle(b) }}</strong><small>相機 {{ b.cameraName }}</small><small>起始日 {{ startDay(b) ?? "未設定" }} · 回收日 {{ b.retrievedOn ?? "未設定" }}</small></span>
                <span class="pick__stats">
                  <span>{{ taggedLine(b) }} · {{ b.mediaCount }} 個媒體</span>
                  <NProgress type="line" :height="4" :percentage="b.eventCount ? (100 * (b.eventCount - b.untaggedEventCount)) / b.eventCount : 0" :show-indicator="false" />
                </span>
                <NTag class="pick__state" v-if="b.curation === 'ARCHIVED'" size="small" :bordered="false">已歸檔</NTag>
                <NTag class="pick__state" v-else-if="!b.untaggedEventCount" size="small" :bordered="false">已完成</NTag>
              </button>
              <p v-if="b.curation === 'ARCHIVED'" class="pick__lock muted">
                已歸檔，標記已鎖定，只能檢視。
                <NButton v-if="canUnlock" text type="primary" @click="emit('unlock', b)">解除歸檔</NButton>
                <template v-else>需要有權限的人解除歸檔。</template>
              </p>
            </div>
          </template>
        </div>
      </template>
    </div>
    <template #footer>
      <div class="pick__foot">
        <small>↑ ↓ 選擇 · Enter 開啟 · Esc 關閉</small>
        <NButton type="primary" v-bind="tagging ? tagColors : {}" :disabled="!current" @click="pick(current)">
          {{ tagging ? "開始標記" : "檢視批次" }}
        </NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.pick__tools {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 16px;
  align-items: center;
}
.pick__tools .n-input {
  flex: 1 1 240px;
}
.pick__switch {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 1rem;
}
.pick__count {
  margin: 10px 0 6px;
  font-size: 0.93rem;
  color: var(--ui-muted);
}
.pick__list {
  max-height: min(50vh, 480px);
  overflow-y: auto;
  padding: 2px 6px 4px 2px;
}
.pick__group {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 14px 0 8px;
  font-size: 1rem;
}
.pick__row {
  margin-bottom: 6px;
}
.pick__option {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 38%;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 11px 12px;
  text-align: left;
  color: var(--text);
  background: transparent;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
}
.pick__option[aria-pressed="true"] {
  color: var(--ui-accent);
  border-color: var(--ui-accent);
  background: var(--ui-wash);
}
/* 已完成 / 已歸檔: the card's top right corner, level with the batch name */
.pick__state {
  position: absolute;
  top: 10px;
  right: 12px;
}
.pick__option small {
  display: block;
  margin-top: 3px;
  color: var(--ui-muted);
}
.pick__stats {
  display: grid;
  gap: 6px;
  font-size: 0.93rem;
}
.pick__lock {
  margin: 4px 4px 0;
  font-size: 0.93rem;
}
.pick__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.pick__err {
  color: var(--danger);
}
@media (max-width: 560px) {
  .pick__option {
    grid-template-columns: 1fr;
    gap: 6px;
  }
  .pick__stats {
    grid-column: 1 / -1;
    grid-row: 2;
  }
}
</style>
