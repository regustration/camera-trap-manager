<script setup lang="ts">
// 批次整理: every batch (one SD card of one camera) of the project, grouped by the day it was collected.
// Where a batch stands (整理中 → 已完成 → 已歸檔), and the moves between those states. The list itself belongs to
// App.vue, which reloads it after a change (`changed`).
import { computed, reactive, ref } from "vue";
import { ApiError, type ProjectBatch, api } from "../api";
import { CURATION_LABEL, batchTitle, rangeLabel, retrievalGroups } from "../batches";
import type { BatchAction } from "./BatchBar.vue";

const props = defineProps<{
  projectName: string;
  batches: ProjectBatch[];
  canEdit: boolean;
}>();
const emit = defineEmits<{ close: []; changed: []; open: [batch: ProjectBatch] }>();

const groups = computed(() => retrievalGroups(props.batches));
const busy = ref(false);
const note = ref<string | null>(null);
const failed = ref<string | null>(null);

// One inline question at a time: which batch, and what is being asked.
const asking = reactive<{ id: string | null; action: "complete" | "archive" | null }>({ id: null, action: null });
const askingAbout = (b: ProjectBatch, action: "complete" | "archive") => asking.id === b.id && asking.action === action;

// One batch being renamed.
const editing = reactive<{ id: string | null; name: string; retrievedOn: string }>({ id: null, name: "", retrievedOn: "" });

const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

async function act(b: ProjectBatch, action: BatchAction) {
  if (busy.value) return;
  busy.value = true;
  failed.value = null;
  note.value = null;
  asking.id = asking.action = null;
  try {
    await api.batchAction(b.id, action);
    note.value = `${b.cameraName} ${batchTitle(b)}：${{ complete: "已標記為完成", archive: "已歸檔", reopen: "已重新開啟，可以繼續標記" }[action]}。`;
    emit("changed");
  } catch (e) {
    failed.value = message(e);
    emit("changed"); // somebody else may have moved it already: show what it is now
  } finally {
    busy.value = false;
  }
}

function ask(b: ProjectBatch, action: "complete" | "archive") {
  if (action === "complete" && b.untaggedEventCount === 0) void act(b, "complete");
  else {
    asking.id = b.id;
    asking.action = action;
  }
}

function startEdit(b: ProjectBatch) {
  editing.id = b.id;
  editing.name = b.name ?? "";
  editing.retrievedOn = b.retrievedOn ?? "";
  failed.value = null;
}
async function saveEdit(b: ProjectBatch) {
  if (busy.value) return;
  const name = editing.name.trim();
  const body: { name?: string; retrievedOn?: string } = {};
  if (name && name !== b.name) body.name = name;
  if (editing.retrievedOn && editing.retrievedOn !== b.retrievedOn) body.retrievedOn = editing.retrievedOn;
  if (!Object.keys(body).length) {
    editing.id = null;
    return;
  }
  busy.value = true;
  failed.value = null;
  try {
    await api.updateBatch(b.id, body);
    editing.id = null;
    emit("changed");
  } catch (e) {
    failed.value = message(e);
  } finally {
    busy.value = false;
  }
}

const percent = (b: ProjectBatch) => (b.eventCount ? Math.round(((b.eventCount - b.untaggedEventCount) / b.eventCount) * 100) : 0);
const dayLabel = (day: string | null) => day ?? "尚未設定回收日";
</script>

<template>
  <section class="panel" aria-label="批次整理">
    <header>
      <h2>批次整理 <span class="muted">· {{ projectName }}</span></h2>
      <button class="link" @click="emit('close')">關閉</button>
    </header>
    <p class="muted intro">
      一個批次是一台相機的一張 SD 卡。每次回收會依相機產生多個批次；各批次分開標記，標完按「標記完成」，確認無誤再「歸檔」。
      歸檔後標記與時間校正會鎖住，需要時可以解鎖。
    </p>

    <p v-if="note" class="ok" role="status">{{ note }}</p>
    <p v-if="failed" class="err" role="alert">{{ failed }}</p>
    <p v-if="!batches.length" class="muted empty">這個專案還沒有批次。匯入並指派布設後，每張 SD 卡會自動成為一個批次。</p>

    <section v-for="g in groups" :key="g.retrievedOn ?? 'none'" class="group" :aria-label="`${dayLabel(g.retrievedOn)}`">
      <h3>
        {{ dayLabel(g.retrievedOn) }}<template v-if="g.retrievedOn"> 回收</template>
        <span class="muted small">· {{ g.cameras }} 台相機，{{ g.done }} 張已完成</span>
      </h3>

      <ul class="rows">
        <li v-for="b in g.batches" :key="b.id" class="row" :class="{ archived: b.curation === 'ARCHIVED' }">
          <div class="main">
            <div class="line">
              <strong>{{ b.cameraName }}</strong>
              <span class="name mono">{{ batchTitle(b) }}</span>
              <span class="state" :class="b.curation">{{ CURATION_LABEL[b.curation] }}</span>
            </div>
            <div class="muted small">
              <template v-if="b.locationName">{{ b.locationName }} · </template>
              <template v-if="rangeLabel(b)">{{ rangeLabel(b) }} · </template>
              {{ b.mediaCount }} 個檔案 · {{ b.eventCount }} 個事件
            </div>
            <div class="prog" :title="`已標記 ${b.eventCount - b.untaggedEventCount} / ${b.eventCount}`">
              <div
                class="track"
                role="progressbar"
                :aria-valuenow="b.eventCount - b.untaggedEventCount"
                aria-valuemin="0"
                :aria-valuemax="b.eventCount"
                :aria-label="`${b.cameraName} ${batchTitle(b)} 已標記 ${b.eventCount - b.untaggedEventCount} / ${b.eventCount}`"
              >
                <span class="fill" :style="{ width: `${percent(b)}%` }" />
              </div>
              <span class="small">
                <template v-if="b.untaggedEventCount">待標 {{ b.untaggedEventCount }}</template>
                <template v-else-if="b.eventCount">全部標完</template>
                <template v-else>沒有事件</template>
              </span>
            </div>

            <form v-if="editing.id === b.id" class="edit" @submit.prevent="saveEdit(b)">
              <label>名稱 <input v-model="editing.name" maxlength="60" required /></label>
              <label>回收日 <input v-model="editing.retrievedOn" type="date" required /></label>
              <button type="submit" class="primary" :disabled="busy">儲存</button>
              <button type="button" :disabled="busy" @click="editing.id = null">取消</button>
            </form>

            <p v-if="askingAbout(b, 'complete')" class="ask small">
              還有 {{ b.untaggedEventCount }} 個事件沒標記，仍要標記為完成？
              <button type="button" class="primary" :disabled="busy" @click="act(b, 'complete')">確定</button>
              <button type="button" @click="asking.id = asking.action = null">取消</button>
            </p>
            <p v-if="askingAbout(b, 'archive')" class="ask small">
              歸檔後這批的標記與時間校正會鎖住（之後可以解鎖）。要歸檔嗎？
              <button type="button" class="primary" :disabled="busy" @click="act(b, 'archive')">確定</button>
              <button type="button" @click="asking.id = asking.action = null">取消</button>
            </p>
          </div>

          <div class="actions">
            <button type="button" @click="emit('open', b)">{{ b.curation === "ARCHIVED" ? "查看" : "開始標記" }}</button>
            <template v-if="canEdit">
              <button v-if="b.curation === 'IN_PROGRESS'" type="button" :disabled="busy" @click="ask(b, 'complete')">標記完成</button>
              <template v-else-if="b.curation === 'COMPLETED'">
                <button type="button" class="primary" :disabled="busy" @click="ask(b, 'archive')">歸檔</button>
                <button type="button" :disabled="busy" @click="act(b, 'reopen')">繼續標記</button>
              </template>
              <button v-else type="button" :disabled="busy" @click="act(b, 'reopen')">解鎖</button>
              <button
                v-if="b.curation !== 'ARCHIVED' && editing.id !== b.id"
                type="button"
                class="link"
                :disabled="busy"
                @click="startEdit(b)"
              >
                改名／回收日
              </button>
            </template>
          </div>
        </li>
      </ul>
    </section>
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
h3 {
  margin: 16px 0 6px;
  font-size: 0.95rem;
}
.intro {
  margin: 8px 0 12px;
  max-width: 72ch;
}
.small {
  font-size: 0.85rem;
}
.rows {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
}
.row.archived {
  background: var(--bg);
}
.main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1 1 320px;
}
.line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.state {
  padding: 0 8px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  background: var(--ok-bg);
  color: var(--accent);
}
.state.ARCHIVED {
  background: var(--surface);
  color: var(--muted);
}
.prog {
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 360px;
}
.track {
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: var(--bg);
  overflow: hidden;
}
.row.archived .track {
  background: var(--surface);
}
.fill {
  display: block;
  height: 100%;
  background: var(--accent);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 6px;
}
.edit,
.ask {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 4px 0 0;
}
.edit label {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 0.85rem;
}
.empty {
  margin: 12px 0;
}
</style>
