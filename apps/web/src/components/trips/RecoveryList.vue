<script setup lang="ts">
// 待匯入: collected cards that are not imported yet. One row per inspection, with the ways to bring the card in
// (upload, inbox) or to tie it to a batch that already exists. A card is done only when its batch holds files:
// the state comes from the server, never from this page.
import { onMounted, ref, watch } from "vue";
import { NButton } from "naive-ui";
import { ApiError, type BatchBrief, type Recovery, type RecoveryItem, api } from "@/api";
import StatusDot from "@/components/shared/StatusDot.vue";
import { askConfirm } from "@/lib/confirm";
import { IMPORT_LABEL, batchLine, dayClashOf, importTone } from "@/lib/trips";
import { toast } from "@/lib/toast";

const props = defineProps<{ projectId: string; canManage: boolean; canUpload: boolean; canInbox: boolean }>();
const emit = defineEmits<{ upload: [item: RecoveryItem]; inbox: []; changed: [] }>();

const data = ref<Recovery | null>(null);
const error = ref<string | null>(null);
const picking = ref<string | null>(null); // visit id whose batch list is open
const candidates = ref<BatchBrief[]>([]);
const busy = ref(false);

async function load() {
  error.value = null;
  try {
    data.value = await api.recovery(props.projectId);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }
}
onMounted(load);
watch(() => props.projectId, load);
defineExpose({ reload: load });

const CAND_PAGE = 30;
const candidatesMore = ref(false);
/** The 31st candidate and the ones after it: another page of the same list. */
async function moreCandidates(i: RecoveryItem) {
  try {
    const page = await api.candidateBatches(i.id, candidates.value.length, CAND_PAGE);
    candidates.value = [...candidates.value, ...page];
    candidatesMore.value = page.length === CAND_PAGE;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }
}
async function openPick(i: RecoveryItem) {
  if (picking.value === i.id) return void (picking.value = null);
  picking.value = i.id;
  candidates.value = [];
  candidatesMore.value = false;
  try {
    const page = await api.candidateBatches(i.id, 0, CAND_PAGE);
    candidates.value = page;
    candidatesMore.value = page.length === CAND_PAGE;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }
}

async function link(i: RecoveryItem, b: BatchBrief, confirmed = false) {
  if (busy.value) return;
  busy.value = true;
  try {
    await api.linkBatch(i.id, b.id, confirmed);
    picking.value = null;
    toast(`${i.cameraName} 已連結批次`);
    await load();
    emit("changed");
  } catch (e) {
    const clash = e instanceof ApiError ? dayClashOf(e.body) : null;
    if (clash && !confirmed) {
      busy.value = false;
      const yes = await askConfirm({
        title: "兩個日期不同",
        message: [`巡檢日期是 ${clash.visitDay}，這個批次的回收日是 ${clash.batchDay}。確定是同一張卡嗎？`],
        confirmLabel: "確定連結",
      });
      if (yes) await link(i, b, true);
      return;
    }
    toast(e instanceof Error ? e.message : String(e), "error");
  } finally {
    busy.value = false;
  }
}

async function unlink(i: RecoveryItem) {
  if (busy.value) return;
  const yes = await askConfirm({ title: "解除連結", message: ["解除後這張卡會回到「待匯入」。批次和檔案不會被刪除。"], confirmLabel: "解除連結", danger: true });
  if (!yes) return;
  busy.value = true;
  try {
    await api.unlinkBatch(i.id);
    await load();
    emit("changed");
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), "error");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="rec" aria-label="待匯入">
    <p class="muted rec__intro">
      巡檢結果為「已回收」的記憶卡，選取的檔案全部匯入或確認重複後才會從這裡消失；缺任何一個檔案都會留在清單。無資料與未到達的佈設不需要匯入。
    </p>
    <p v-if="error" class="err" role="alert">{{ error }} <NButton text type="primary" @click="load">重試</NButton></p>
    <p v-else-if="!data" class="muted">載入中…</p>
    <template v-else>
      <p v-if="!data.pending.length" class="muted">沒有等待匯入的記憶卡。<template v-if="data.imported">（已匯入 {{ data.imported }} 張）</template></p>
      <ul v-else class="rec__list">
        <li v-for="i in data.pending" :key="i.id" class="rec__row" :data-state="i.importState">
          <div class="rec__main">
            <strong>{{ i.cameraName }}</strong><span v-if="i.locationName" class="muted">　{{ i.locationName }}</span>
            <StatusDot :tone="importTone(i.importState)">{{ IMPORT_LABEL[i.importState] }}</StatusDot>
          </div>
          <div class="muted small">回收日 {{ i.actualOn ?? "—" }} · {{ batchLine(i.importBatch) }}</div>
          <div v-if="canManage" class="rec__actions">
            <NButton v-if="canUpload" size="small" type="primary" @click="emit('upload', i)">{{ i.importState === "none" ? "上傳匯入" : i.importState === "partial" ? "補傳缺件" : "重新上傳" }}</NButton>
            <NButton v-if="canInbox" size="small" @click="emit('inbox')">到收件匣指派</NButton>
            <NButton size="small" :aria-expanded="picking === i.id" @click="openPick(i)">連結既有批次</NButton>
            <NButton v-if="i.importBatch" size="small" :disabled="busy" @click="unlink(i)">解除連結</NButton>
          </div>
          <ul v-if="picking === i.id" class="rec__pick" aria-label="可連結的批次">
            <li v-if="!candidates.length" class="muted small">這個佈設沒有可連結的批次。</li>
            <li v-for="b in candidates" :key="b.id">
              <span>{{ batchLine(b) }}<span class="muted small">　回收日 {{ b.retrievedOn ?? "—" }}</span></span>
              <NButton size="tiny" :disabled="busy" @click="link(i, b)">連結</NButton>
            </li>
            <li v-if="candidatesMore"><NButton size="tiny" @click="moreCandidates(i)">載入更多批次</NButton></li>
          </ul>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.rec__intro {
  margin: 0 0 10px;
  max-width: 74ch;
}
.rec__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}
.rec__row {
  display: grid;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
}
.rec__main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.rec__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
}
.rec__pick {
  list-style: none;
  margin: 6px 0 0;
  padding: 8px 0 0;
  border-top: 1px solid var(--ui-border);
  display: grid;
  gap: 6px;
}
.rec__pick li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.small {
  font-size: 0.85rem;
}
.err {
  color: var(--danger);
}
</style>
