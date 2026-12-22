<script setup lang="ts">
// The inspection form of one visit (one deployment on one trip). The server owns the data: this component edits a draft
// and sends it; a stale screen gets the current record back and chooses what to do.
import { computed, reactive, ref, watch } from "vue";
import { useLeaveCheck } from "@/lib/leaveGuard";
import { NButton, NCollapse, NCollapseItem, NFormItem, NInput, NInputNumber, NSelect, NSwitch, NTag } from "naive-ui";
import { ApiError, type TripVisit, type Visit, type VisitPhoto, api } from "@/api";
import DateField from "@/components/shared/DateField.vue";
import Glyph from "@/components/shared/Glyph.vue";
import SegmentedChoice from "@/components/shared/SegmentedChoice.vue";
import StatusDot from "@/components/shared/StatusDot.vue";
import { type DateFieldState } from "@/lib/dates";
import {
  CYCLE_OPTIONS,
  ISSUE_OPTIONS,
  RESULT_OPTIONS,
  SCHEDULE_AFTER_OPTIONS,
  type VisitDraft,
  draftFor,
  needsNext,
  resuggest,
  toInput,
  validateDraft,
} from "@/lib/trips";
import type { ScheduleStatus, VisitResult } from "@/api";

const props = defineProps<{
  visit: TripVisit;
  plannedOn: string;
  /** The deployment's cycle in months (null = none set). */
  months: number | null;
  scheduleVersion?: number;
  canEdit: boolean;
  /** Is there another station still to record after this one? Only changes the button label. */
  hasNext: boolean;
}>();
/** photos: the attachment list of one visit changed. The parent patches that visit in place: nothing is reloaded, no draft is touched. */
const emit = defineEmits<{ saved: [visit: Visit]; stale: [visit: Visit]; photos: [visitId: string, photos: VisitPhoto[]] }>();

const draft = reactive<VisitDraft>(draftFor(props.visit, props.plannedOn, props.months));
const snapshot = () => JSON.stringify(draft);
const baseline = ref(snapshot());
const scheduleAtEdit = ref(props.scheduleVersion);
/** Typed but not saved. The parent asks before leaving a dirty form (another station, another tab, closing). */
const dirty = computed(() => snapshot() !== baseline.value);
useLeaveCheck(() => ({ dirty: dirty.value, what: "巡檢內容" }));
/** The record changed elsewhere while this draft has unsaved input: the input stays, the person decides. */
const remote = ref<TripVisit | null>(null);
defineExpose({ isDirty: () => dirty.value });
const state = reactive<{ actual: DateFieldState; next: DateFieldState }>({ actual: "valid", next: "valid" });
const tried = ref(false);
const busy = ref(false);
const failure = ref<string | null>(null);
const staleVisit = ref<Visit | null>(null);
const photoBusy = ref(false);
const photoError = ref<string | null>(null);
const photoInput = ref<HTMLInputElement>();

const problem = computed(() => validateDraft(draft, state));
const shownProblem = computed(() => (tried.value ? problem.value : ""));
const reached = computed(() => draft.result !== "NOT_REACHED");
const ongoing = computed(() => reached.value && draft.scheduleAfter === "ACTIVE");
const recorded = computed(() => props.visit.status === "DONE");
const hint = computed(() => (draft.nextByHand ? "手動調整" : "依週期建議"));
const disabled = computed(() => !props.canEdit || busy.value);

function resetDraft() {
  Object.assign(draft, draftFor(props.visit, props.plannedOn, props.months));
  baseline.value = snapshot();
  scheduleAtEdit.value = props.scheduleVersion;
  tried.value = false;
  failure.value = null;
  staleVisit.value = null;
  remote.value = null;
}
// A different visit starts from its own values. The same visit at a new version (saved elsewhere) only replaces the
// draft when nothing was typed; otherwise the input stays and the conflict is shown. Same id and version (for example
// after a photo was added and the list was patched) never touches the draft. Two separate sources, so a new array
// of the same two values does not count as a change.
watch(
  () => props.visit.id,
  () => resetDraft(),
);
let forceNext = false; // "載入最新內容" was asked for: the next version replaces the draft even though it holds input
watch(
  () => props.visit.version,
  (now, was) => {
    if (now === was) return;
    if (forceNext || !dirty.value) {
      forceNext = false;
      return resetDraft();
    }
    remote.value = props.visit;
  },
);
watch(() => props.scheduleVersion, (version) => {
  if (!dirty.value) scheduleAtEdit.value = version;
});
function loadStale() {
  forceNext = true;
  emit("stale", staleVisit.value!);
}
function loadLatest() {
  resetDraft();
}

function changed() {
  resuggest(draft);
  failure.value = null;
}
function pickNext(day: string | null) {
  draft.nextRetrievalOn = day;
  draft.nextByHand = true;
  failure.value = null;
}
const resultModel = computed<string>({
  get: () => draft.result,
  set: (v) => {
    draft.result = v as VisitResult;
    changed();
  },
});
const afterModel = computed<string>({
  get: () => draft.scheduleAfter,
  set: (v) => {
    draft.scheduleAfter = v as ScheduleStatus;
    changed();
  },
});

async function save() {
  if (busy.value || !props.canEdit) return;
  tried.value = true;
  failure.value = null;
  if (problem.value) return;
  busy.value = true;
  try {
    const target = props.visit.id;
    const sent = snapshot();
    const input = toInput(draft);
    if (props.visit.status === "DONE" && draft.months === (JSON.parse(baseline.value) as VisitDraft).months) {
      delete input.retrievalMonths;
    }
    const saved = await api.saveVisit(target, { ...input, scheduleVersion: scheduleAtEdit.value });
    if (props.visit.id !== target) return;
    baseline.value = sent;
    tried.value = false;
    emit("saved", saved);
  } catch (e) {
    if (e instanceof ApiError && e.status === 409 && (e.body as { visit?: Visit })?.visit) {
      staleVisit.value = (e.body as { visit: Visit }).visit;
      failure.value = e.message;
    } else failure.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}

async function addPhotos(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  if (!files.length || photoBusy.value) return;
  const target = props.visit.id; // fixed when the upload starts: a late answer never lands on another station
  let list = [...props.visit.photos];
  photoBusy.value = true;
  photoError.value = null;
  const failed: string[] = [];
  for (const f of files) {
    try {
      list = [...list, await api.uploadVisitPhoto(target, f)];
      emit("photos", target, list);
    } catch (err) {
      failed.push(`${f.name}：${err instanceof Error ? err.message : String(err)}`);
    }
  }
  photoBusy.value = false;
  if (failed.length && props.visit.id === target) photoError.value = `${failed.length} 張沒有上傳成功（已上傳的保留）。${failed.join("；")}`;
}
async function removePhoto(id: string) {
  const target = props.visit.id;
  photoError.value = null;
  try {
    await api.removeVisitPhoto(id);
    emit("photos", target, props.visit.photos.filter((p) => p.id !== id));
  } catch (err) {
    if (props.visit.id === target) photoError.value = err instanceof Error ? err.message : String(err);
  }
}
</script>

<template>
  <article class="visit-form" :aria-label="`${visit.deployment.cameraName} 巡檢`">
    <header class="visit-form__head">
      <h2>
        <Glyph name="pin" :size="20" />{{ visit.deployment.cameraName }}<span v-if="visit.deployment.locationName">　{{ visit.deployment.locationName }}</span>
      </h2>
      <StatusDot :tone="recorded ? 'ok' : 'pending'">{{ recorded ? "已登記" : "待登記" }}</StatusDot>
    </header>
    <p v-if="visit.dueOn" class="muted small">原訂回收日 {{ visit.dueOn }}</p>

    <form novalidate @submit.prevent="save">
      <div class="visit-form__row">
        <NFormItem label="出勤日期" required :validation-status="shownProblem.includes('出勤') ? 'error' : undefined" :show-feedback="false">
          <DateField
            :key="visit.id + ':' + visit.version + ':a'"
            v-model="draft.actualOn"
            label="出勤日期"
            :disabled="disabled"
            :invalid="shownProblem.includes('出勤')"
            @state="state.actual = $event"
            @update:model-value="changed"
          />
        </NFormItem>
        <NFormItem label="回收結果" :show-feedback="false">
          <SegmentedChoice v-model="resultModel" label="回收結果" name="visit-result" :options="RESULT_OPTIONS" :disabled="disabled" />
        </NFormItem>
      </div>

      <template v-if="reached">
        <div v-if="ongoing" class="visit-form__row">
          <NFormItem label="回收週期" :show-feedback="false">
            <NSelect
              v-model:value="draft.months"
              :options="CYCLE_OPTIONS"
              :disabled="disabled"
              placeholder="未設定"
              clearable
              @update:value="changed"
            />
          </NFormItem>
          <NFormItem :show-feedback="false" :validation-status="shownProblem.includes('下次') || shownProblem.includes('晚於') ? 'error' : undefined">
            <template #label>下次回收日 <span class="visit-form__hint">{{ hint }}</span></template>
            <DateField
              :key="visit.id + ':' + visit.version + ':n'"
              :model-value="draft.nextRetrievalOn"
              label="下次回收日"
              :disabled="disabled"
              :invalid="shownProblem.includes('下次') || shownProblem.includes('晚於')"
              @state="state.next = $event"
              @update:model-value="pickNext"
            />
          </NFormItem>
        </div>
        <p v-else class="visit-form__note">{{ draft.scheduleAfter === "PAUSED" ? "此佈設暫停，停止回收提醒。" : "此佈設結束，停止回收提醒。" }}</p>

        <section class="visit-form__maintenance">
          <h3>設備維護</h3>
          <div class="visit-form__row">
            <label class="visit-form__toggle"><Glyph name="sd" />更換 SD 卡<NSwitch v-model:value="draft.sdSwapped" :disabled="disabled" aria-label="更換 SD 卡" /></label>
            <label class="visit-form__toggle"><Glyph name="battery" />更換電池<NSwitch v-model:value="draft.batterySwapped" :disabled="disabled" aria-label="更換電池" /></label>
          </div>
          <NCollapse :default-expanded-names="recorded && (draft.issues.length || draft.batteryPercent !== null || draft.clockOffsetSec !== null) ? ['more'] : []">
            <NCollapseItem title="設備異常、電量與現場照片" name="more">
              <div class="visit-form__row">
                <NFormItem label="設備異常" :show-feedback="false">
                  <NSelect v-model:value="draft.issues" multiple clearable placeholder="選擇異常狀況" :options="ISSUE_OPTIONS.map((v) => ({ value: v, label: v }))" :disabled="disabled" />
                </NFormItem>
                <NFormItem label="佈設狀態" :show-feedback="false">
                  <SegmentedChoice v-model="afterModel" label="佈設狀態" name="visit-after" :options="SCHEDULE_AFTER_OPTIONS" :disabled="disabled" />
                </NFormItem>
                <NFormItem label="剩餘電量（%）" :show-feedback="false">
                  <NInputNumber v-model:value="draft.batteryPercent" :min="0" :max="100" :disabled="disabled" clearable />
                </NFormItem>
                <NFormItem label="相機時間偏差（秒）" :show-feedback="false">
                  <NInputNumber v-model:value="draft.clockOffsetSec" :disabled="disabled" clearable />
                </NFormItem>
              </div>
              <p class="muted small">時間偏差只是記錄，供之後校時參考；套用校時仍要在「檔案與時間」預覽。</p>
              <div class="visit-form__photos">
                <NButton v-if="canEdit" dashed size="small" :loading="photoBusy" :disabled="photoBusy" @click="photoInput?.click()">選擇現場照片</NButton>
                <small class="muted">JPEG、PNG、WebP，每張 10 MB 內，最多 10 張；不會進入影像、事件或報告。</small>
                <input ref="photoInput" hidden multiple type="file" accept="image/jpeg,image/png,image/webp" @change="addPhotos" />
                <ul v-if="visit.photos.length" class="visit-form__photo-list">
                  <li v-for="p in visit.photos" :key="p.id">
                    <a :href="api.visitPhotoUrl(p.id)" target="_blank" rel="noopener">{{ p.filename }}</a>
                    <NTag v-if="canEdit" closable size="small" @close="removePhoto(p.id)">移除</NTag>
                  </li>
                </ul>
                <p v-if="photoError" class="err small" role="alert">{{ photoError }}</p>
              </div>
            </NCollapseItem>
          </NCollapse>
        </section>
      </template>
      <p v-else class="visit-form__note">未到達的佈設保留原訂回收期限，待改期或下次補收。</p>

      <NFormItem label="巡檢備註" :show-feedback="false">
        <NInput v-model:value="draft.notes" type="textarea" :rows="2" placeholder="記錄現場環境、設備狀況或其他觀察…" :disabled="disabled" maxlength="2000" />
      </NFormItem>

      <p v-if="shownProblem" class="err" role="alert">{{ shownProblem }}</p>
      <div v-if="remote" class="err" role="alert">
        這筆巡檢在別處更新了（版本 {{ remote.version }}），你輸入的內容還沒儲存，已保留在畫面上。
        <NButton text type="primary" @click="loadLatest">放棄我的輸入，載入最新內容</NButton>
      </div>
      <div v-if="failure" class="err" role="alert">
        {{ failure }}
        <NButton v-if="staleVisit" text type="primary" @click="loadStale">載入最新內容</NButton>
      </div>
      <footer v-if="canEdit" class="visit-form__foot">
        <small v-if="recorded && visit.savedAt" class="muted">上次儲存 {{ new Date(visit.savedAt).toLocaleString("zh-TW", { hour12: false }) }}</small>
        <NButton type="primary" attr-type="submit" :loading="busy" :disabled="busy" size="large">
          {{ recorded ? "更新巡檢紀錄" : hasNext ? "儲存並前往下一站" : "儲存巡檢紀錄" }}
        </NButton>
      </footer>
    </form>
  </article>
</template>

<style scoped>
.visit-form {
  padding: 4px 4px 8px;
}
.visit-form__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--ui-border);
}
h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 1.1rem;
}
h3 {
  margin: 0 0 10px;
  font-size: 0.95rem;
}
.small {
  font-size: 0.85rem;
}
.visit-form__row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px 22px;
  margin-top: 14px;
}
.visit-form__hint {
  margin-left: 7px;
  color: var(--ui-accent);
  font-size: 12px;
  font-weight: 500;
}
.visit-form__maintenance {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--ui-border);
}
.visit-form__toggle {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 13px;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  font-size: 14px;
}
.visit-form__toggle :deep(.n-switch) {
  margin-left: auto;
}
.visit-form__note {
  margin: 14px 0 0;
  padding: 12px 14px;
  border-radius: 8px;
  background: var(--ui-wash);
}
.visit-form__photos {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.visit-form__photo-list {
  flex-basis: 100%;
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 4px;
}
.visit-form__photo-list li {
  display: flex;
  align-items: center;
  gap: 8px;
}
.err {
  color: var(--danger);
  margin: 12px 0 0;
}
.visit-form__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--ui-border);
}
@media (max-width: 640px) {
  .visit-form__foot :deep(.n-button) {
    width: 100%;
  }
}
</style>
