<script setup lang="ts">
import { siteName } from "@ctm/core/site";
// 批次整理: every batch (one SD card of one camera) of the project, grouped by the day it was collected.
// Where a batch stands (整理中 → 已完成 → 已歸檔), and the moves between those states. The list itself belongs to
// App.vue, which reloads it after a change (`changed`).
import { computed, defineAsyncComponent, reactive, ref } from "vue";
import { ApiError, type Camera, type ProjectBatch, api } from "@/api";
import CameraMismatch from "./CameraMismatch.vue";
import StatusDot from "@/components/shared/StatusDot.vue";
import { type BatchEdit, planBatchEdit } from "@/lib/batchEdit";
import type { DateFieldState } from "@/lib/dates";
import { CURATION_LABEL, batchTitle, rangeLabel, retrievalGroups } from "@/lib/batches";
import type { BatchAction } from "./BatchBar.vue";

// The form pulls in Naive UI inputs and the date field: load it the first time someone edits.
const BatchEditForm = defineAsyncComponent(() => import("./BatchEditForm.vue"));

const props = defineProps<{
  projectName: string;
  batches: ProjectBatch[];
  canEdit: boolean;
  /** Shown inside 回收管理: no title and no close button of its own. */
  embedded?: boolean;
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
const editing = reactive<{ id: string | null; name: string; retrievedOn: string | null; dayState: DateFieldState; startedOn: string | null; startState: DateFieldState; cameraId: string; tried: boolean; error: { field: "name" | "retrievedOn" | "startedOn" | "save"; message: string } | null }>({
  id: null, name: "", retrievedOn: null, dayState: "empty", startedOn: null, startState: "empty", cameraId: "", tried: false, error: null,
});
const cameras = ref<Camera[]>([]);
async function loadCameras(deploymentId: string) {
  try {
    const dep = (await api.deployments()).find((d) => d.id === deploymentId);
    if (dep) cameras.value = await api.cameras(dep.projectId);
  } catch (e) {
    failed.value = message(e);
  }
}
const stateTone = (b: ProjectBatch) => (b.curation === "IN_PROGRESS" ? "pending" : b.curation === "COMPLETED" ? "ok" : "muted");

const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

async function act(b: ProjectBatch, action: BatchAction) {
  if (busy.value) return;
  busy.value = true;
  failed.value = null;
  note.value = null;
  asking.id = asking.action = null;
  try {
    await api.batchAction(b.id, action);
    note.value = `${siteName(b)} ${batchTitle(b)}：${{ complete: "已標記為完成", archive: "已歸檔", reopen: "已重新開啟，可以繼續標記" }[action]}。`;
    emit("changed");
  } catch (e) {
    failed.value = message(e);
    emit("changed"); // somebody else may have moved it already: show what it is now
  } finally {
    busy.value = false;
  }
}

function cameraChanged(b: ProjectBatch, text: string) {
  note.value = `${siteName(b)} ${batchTitle(b)}：${text}`;
  emit("changed");
}

function ask(b: ProjectBatch, action: "complete" | "archive") {
  if (action === "complete" && b.untaggedEventCount === 0) void act(b, "complete");
  else {
    asking.id = b.id;
    asking.action = action;
  }
}

function startEdit(b: ProjectBatch) {
  if (b.curation === "ARCHIVED" || !props.canEdit) return; // locked, or read-only: the server refuses it as well
  editing.id = b.id;
  editing.name = b.name ?? "";
  editing.retrievedOn = b.retrievedOn;
  editing.dayState = b.retrievedOn ? "valid" : "empty";
  editing.startedOn = b.startedOn;
  editing.startState = b.startedOn ? "valid" : "empty";
  editing.cameraId = b.cameraId;
  void loadCameras(b.deploymentId);
  editing.tried = false;
  editing.error = null;
  failed.value = null;
}
function cancelEdit() {
  editing.id = null;
  editing.error = null;
}
async function saveEdit(b: ProjectBatch) {
  if (busy.value) return;
  editing.tried = true;
  const plan: BatchEdit = planBatchEdit(b, { name: editing.name, retrievedOn: editing.retrievedOn, dayState: editing.dayState, startedOn: editing.startedOn, startState: editing.startState, cameraId: editing.cameraId });
  if (plan.kind === "none") return cancelEdit();
  if (plan.kind === "error") {
    editing.error = { field: plan.field, message: plan.message };
    return;
  }
  busy.value = true;
  editing.error = null;
  try {
    await api.updateBatch(b.id, plan.body);
    editing.id = null;
    emit("changed"); // regroup by the (possibly new) collection day
  } catch (e) {
    // Keep the draft so it can be corrected and sent again. A name clash belongs next to the name.
    editing.error = { field: e instanceof ApiError && e.status === 409 ? "name" : "save", message: message(e) };
    if (e instanceof ApiError && e.status === 409 && !/同名/.test(e.message)) emit("changed"); // it moved under us: show what it is now
  } finally {
    busy.value = false;
  }
}

const percent = (b: ProjectBatch) => (b.eventCount ? Math.round(((b.eventCount - b.untaggedEventCount) / b.eventCount) * 100) : 0);
const dayLabel = (day: string | null) => day ?? "尚未設定回收日";
</script>

<template lang="pug">
  section.panel(:class="{ embedded }" aria-label="批次整理")
    header(v-if="!embedded")
      h2
        | 批次整理 
        span.muted · {{ projectName }}
      button.link(@click="emit('close')") 關閉
    p.muted.intro 一個批次是一台相機的一張 SD 卡。每次回收會依相機產生多個批次；各批次分開標記，標完按「標記完成」，確認無誤再「歸檔」。 歸檔後標記與時間校正會鎖住，需要時可以解鎖。
    p.ok(v-if="note" role="status") {{ note }}
    p.err(v-if="failed" role="alert") {{ failed }}
    p.muted.empty(v-if="!batches.length") 這個專案還沒有批次。匯入並指派布設後，每張 SD 卡會自動成為一個批次。
    section.group(v-for="g in groups" :key="g.retrievedOn ?? 'none'" :aria-label="`${dayLabel(g.retrievedOn)}`")
      h3
        | {{ dayLabel(g.retrievedOn) }}
        template(v-if="g.retrievedOn") 回收
        span.muted.small · {{ g.cameras }} 台相機，{{ g.done }} / {{ g.batches.length }} 個批次已完成
      ul.rows
        li.row(v-for="b in g.batches" :key="b.id" :class="{ archived: b.curation === 'ARCHIVED' }")
          .main
            .line
              strong {{ siteName(b) }}
              span.name.mono {{ batchTitle(b) }}
              StatusDot(:tone="stateTone(b)") {{ b.curation === 'ARCHIVED' ? '已歸檔・已鎖定' : CURATION_LABEL[b.curation] }}
            .muted.small
              template(v-if="b.locationName") 相機 {{ b.cameraName }} ·
              template(v-if="rangeLabel(b)") {{ rangeLabel(b) }} ·
              |  {{ b.mediaCount }} 個檔案 · {{ b.eventCount }} 個事件
            .prog(:title="`已標記 ${b.eventCount - b.untaggedEventCount} / ${b.eventCount}`")
              .track(
                role="progressbar"
                :aria-valuenow="b.eventCount - b.untaggedEventCount"
                aria-valuemin="0"
                :aria-valuemax="b.eventCount"
                :aria-label="`${siteName(b)} ${batchTitle(b)} 已標記 ${b.eventCount - b.untaggedEventCount} / ${b.eventCount}`"
              )
                span.fill(:style="{ width: `${percent(b)}%` }")
              span.small
                template(v-if="b.untaggedEventCount") 待標 {{ b.untaggedEventCount }}
                template(v-else-if="b.eventCount") 全部標完
                template(v-else) 沒有事件
            CameraMismatch(:batch="b" :can-edit="canEdit" @changed="cameraChanged(b, $event)")
            BatchEditForm(
              v-if="editing.id === b.id"
              :batch="b"
              :busy="busy"
              :error="editing.error"
              v-model:name="editing.name"
              v-model:retrieved-on="editing.retrievedOn"
              v-model:started-on="editing.startedOn"
              v-model:camera-id="editing.cameraId"
              :cameras="cameras"
              @state="editing.dayState = $event"
              @start-state="editing.startState = $event"
              @touch="editing.error = null"
              @save="saveEdit(b)"
              @cancel="cancelEdit"
            )
            p.ask.small(v-if="askingAbout(b, 'complete')")
              | 還有 {{ b.untaggedEventCount }} 個事件沒標記，仍要標記為完成？ 
              button.primary(type="button" :disabled="busy" @click="act(b, 'complete')") 確定
              button(type="button" @click="asking.id = asking.action = null") 取消
            p.ask.small(v-if="askingAbout(b, 'archive')")
              | 歸檔後這批的標記與時間校正會鎖住（之後可以解鎖）。要歸檔嗎？ 
              button.primary(type="button" :disabled="busy" @click="act(b, 'archive')") 確定
              button(type="button" @click="asking.id = asking.action = null") 取消
          .actions
            button(type="button" :class="{ 'btn btn--tag': b.curation !== 'ARCHIVED' && !(b.eventCount && !b.untaggedEventCount) }" @click="emit('open', b)") {{ b.curation === "ARCHIVED" ? "查看" : b.eventCount && !b.untaggedEventCount ? "檢視標記" : "開始標記" }}
            template(v-if="canEdit")
              button(
                v-if="b.curation === 'IN_PROGRESS'"
                type="button"
                :disabled="busy"
                @click="ask(b, 'complete')"
              ) 標記完成
              template(v-else-if="b.curation === 'COMPLETED'")
                button.primary(type="button" :disabled="busy" @click="ask(b, 'archive')") 歸檔
                button(type="button" :disabled="busy" @click="act(b, 'reopen')") 繼續標記
              button(v-else type="button" :disabled="busy" @click="act(b, 'reopen')") 解鎖
              button.link(
                v-if="b.curation !== 'ARCHIVED' && editing.id !== b.id"
                type="button"
                :disabled="busy"
                @click="startEdit(b)"
              ) 改名／回收日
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
  font-size: 1rem;
}
.intro {
  margin: 8px 0 12px;
  max-width: 72ch;
}
.small {
  font-size: 0.93rem;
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
.ask {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 4px 0 0;
}
.empty {
  margin: 12px 0;
}
</style>
