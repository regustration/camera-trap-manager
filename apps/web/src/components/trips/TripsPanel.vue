<script setup lang="ts">
// 回收管理: when each deployment is due, the outings planned, and the inspection of every station on an outing.
// Everyone in the project can read it; only project administrators change it (the server checks again).
import { computed, defineAsyncComponent, onMounted, ref, watch } from "vue";
import { NButton, NCheckbox, NCheckboxGroup, NModal, NProgress, NSelect } from "naive-ui";
import { ApiError, type ProjectBatch, type ProjectSchedule, type RecoveryItem, type ScheduleItem, type ScheduleStatus, type Trip, type Visit, type VisitPhoto, api } from "@/api";
import DateField from "@/components/shared/DateField.vue";
import Glyph from "@/components/shared/Glyph.vue";
import IconLabel from "@/components/shared/IconLabel.vue";
import SegmentedChoice from "@/components/shared/SegmentedChoice.vue";
import StatusDot from "@/components/shared/StatusDot.vue";
import { type DateFieldState, isoDate } from "@/lib/dates";
import { dayUnfinished } from "@/lib/dateModel";
import { askConfirm } from "@/lib/confirm";
import { toast } from "@/lib/toast";
import { TRIPS_OPEN, restore } from "@/lib/viewMemory";
import { todayIn } from "@ctm/core/schedule";
import { CYCLE_OPTIONS, DUE_LABEL, IMPORT_LABEL, SCHEDULE_AFTER_OPTIONS, shortDay } from "@/lib/trips";
import RecoveryList from "./RecoveryList.vue";
import VisitForm from "./VisitForm.vue";

// 歷史批次 is the old 批次整理 page; it opens inside this page now and loads only when asked for.
const BatchesPanel = defineAsyncComponent(() => import("@/components/upload/BatchesPanel.vue"));

export type TripsTab = "plan" | "import" | "history";
const props = defineProps<{
  projectId: string;
  projectName: string;
  canManage: boolean;
  tab: TripsTab;
  canUpload: boolean;
  canInbox: boolean;
  batches: ProjectBatch[];
  canEdit: boolean;
}>();
const emit = defineEmits<{
  close: [];
  changed: [];
  tab: [tab: TripsTab];
  upload: [item: RecoveryItem];
  inbox: [];
  "batches-changed": [];
  "open-batch": [batch: ProjectBatch];
}>();

const recoveryList = ref<InstanceType<typeof RecoveryList> | null>(null);
const pendingImports = ref(0);
const TABS = computed(() => [
  { key: "plan" as const, label: "排程與出勤" },
  { key: "import" as const, label: pendingImports.value ? `待匯入 ${pendingImports.value}` : "待匯入" },
  { key: "history" as const, label: "歷史批次" },
]);
async function loadPending() {
  try {
    const r = await api.recovery(props.projectId);
    pendingImports.value = r.pending.length;
  } catch {
    pendingImports.value = 0;
  }
}

const schedule = ref<ProjectSchedule | null>(null);
const trips = ref<Trip[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);
const tripId = ref<string | null>(null);
const visitId = ref<string | null>(null);

const visitForm = ref<InstanceType<typeof VisitForm> | null>(null);
/** Anything typed in the inspection form and not saved yet: every way of leaving it asks once. */
async function leaveOk(): Promise<boolean> {
  if (!visitForm.value?.isDirty()) return true;
  return askConfirm({ title: "放棄未儲存的巡檢內容？", message: ["這筆巡檢有輸入的內容還沒儲存，離開後會消失。"], confirmLabel: "放棄並離開", cancelLabel: "繼續編輯", danger: true });
}
async function pickVisit(id: string) {
  if (id !== visitId.value && !(await leaveOk())) return;
  visitId.value = id;
}
async function pickTrip(id: string) {
  if (id !== tripId.value && !(await leaveOk())) return;
  tripId.value = id;
}
async function leaveTo(action: () => void) {
  if (await leaveOk()) action();
}
/** The photo list of one visit changed: patch that visit where it is. The form's draft is not touched. */
function onPhotos(id: string, photos: VisitPhoto[]) {
  for (const t of trips.value) {
    const v = t.visits.find((x) => x.id === id);
    if (v) v.photos = photos;
  }
}

const trip = computed(() => trips.value.find((t) => t.id === tripId.value) ?? null);
const itemOf = (id: string) => schedule.value?.items.find((i) => i.id === id) ?? null;
const visit = computed(() => trip.value?.visits.find((v) => v.id === visitId.value) ?? null);
const doneCount = computed(() => trip.value?.visits.filter((v) => v.status === "DONE").length ?? 0);

const tone = (s: ScheduleItem) => (s.state === "overdue" || s.state === "today" || s.state === "unscheduled" ? "pending" : s.state === "stopped" ? "muted" : "ok");

// History is read a page at a time (50 outings). A reload after an edit re-reads as many pages as are on screen, so an old
// outing that was opened from page two stays selected.
const TRIP_PAGE = 50;
const historyFrom = ref<string | null>(null);
const historyTo = ref<string | null>(null);
const historyFromState = ref<DateFieldState>("empty");
const historyToState = ref<DateFieldState>("empty");
const historyDates = ref<{ from?: string; to?: string }>({});
const historyInvalid = computed(() => dayUnfinished(historyFromState.value) || dayUnfinished(historyToState.value) || (!!historyFrom.value && !!historyTo.value && historyFrom.value > historyTo.value));
async function filterHistory() {
  if (historyInvalid.value || !(await leaveOk())) return;
  historyDates.value = { from: historyFrom.value ?? undefined, to: historyTo.value ?? undefined };
  await load(false);
}
const tripsMore = ref(false);
const tripOffset = ref(0);
const moreBusy = ref(false);
async function fetchTrips(upTo: number) {
  let all: Trip[] = [];
  for (;;) {
    const page = await api.trips(props.projectId, all.length, TRIP_PAGE, historyDates.value);
    all = [...all, ...page];
    tripOffset.value = all.length;
    tripsMore.value = page.length === TRIP_PAGE;
    if (!tripsMore.value || all.length >= upTo) return all;
  }
}
async function loadMoreTrips() {
  if (moreBusy.value) return;
  moreBusy.value = true;
  try {
    const page = await api.trips(props.projectId, tripOffset.value, TRIP_PAGE, historyDates.value);
    tripOffset.value += page.length;
    const ids = new Set(page.map((t) => t.id));
    trips.value = [...trips.value.filter((t) => !ids.has(t.id)), ...page];
    tripsMore.value = page.length === TRIP_PAGE;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    moreBusy.value = false;
  }
}
/** An explicitly requested outing may be outside the current history pages or date filter. */
async function openRequested(list: Trip[], selectedId?: string) {
  const want = selectedId ?? restore<string>(TRIPS_OPEN);
  if (!want) return false;
  let t = list.find((x) => x.id === want);
  if (!t) {
    try {
      t = await api.trip(want);
      if (t.projectId !== props.projectId) throw new Error("出勤不屬於目前專案");
      list.push(t);
    } catch {
      tripId.value = null;
      error.value = "找不到指定的出勤，請重新選擇。";
      return true;
    }
  }
  tripId.value = want;
  return true;
}
async function load(keepSelection = true, selectedId?: string) {
  error.value = null;
  try {
    const previous = keepSelection ? tripId.value : null;
    const [s, t] = await Promise.all([api.schedule(props.projectId), fetchTrips(keepSelection ? tripOffset.value : 0), loadPending()]);
    schedule.value = s;
    void recoveryList.value?.reload();
    trips.value = t;
    const requested = await openRequested(t, selectedId);
    if (!requested && previous && !t.some((x) => x.id === previous)) {
      try {
        const old = await api.trip(previous);
        if (old.projectId === props.projectId) t.push(old);
      } catch { /* the previous trip may have been removed */ }
    }
    trips.value = [...t];
    if (!requested && (!keepSelection || !t.some((x) => x.id === tripId.value))) tripId.value = t[0]?.id ?? null;
    if (!trip.value?.visits.some((v) => v.id === visitId.value)) visitId.value = firstOpen(trip.value)?.id ?? trip.value?.visits[0]?.id ?? null;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}
const firstOpen = (t: Trip | null) => t?.visits.find((v) => v.status === "PENDING") ?? null;
onMounted(() => load(false));
watch(() => props.projectId, () => load(false));
watch(tripId, () => {
  visitId.value = firstOpen(trip.value)?.id ?? trip.value?.visits[0]?.id ?? null;
});

// ---- schedule editing (one deployment at a time)
const editing = ref<string | null>(null);
const edit = ref<{ months: number | null; next: string | null; status: ScheduleStatus; note: string }>({ months: null, next: null, status: "ACTIVE", note: "" });
const editState = ref<DateFieldState>("empty");
const editBusy = ref(false);
const editError = ref<string | null>(null);
function startEdit(s: ScheduleItem) {
  editing.value = s.id;
  edit.value = { months: s.retrievalMonths, next: s.nextRetrievalOn, status: s.scheduleStatus, note: "" };
  editState.value = s.nextRetrievalOn ? "valid" : "empty";
  editError.value = null;
}
async function saveEdit(s: ScheduleItem, confirmCurrent = false) {
  if (editBusy.value) return;
  const e = edit.value;
  if (e.status === "ACTIVE" && (editState.value === "partial" || editState.value === "invalid")) {
    editError.value = "請填寫有效的回收日";
    return;
  }
  const body: Parameters<typeof api.setSchedule>[1] = {};
  if (confirmCurrent) {
    if (!(await askConfirm({ title: "確認此佈設的目前排程？", message: ["確認後會新增一筆人工排程決定，先前巡檢的更正不會覆寫它。"], confirmLabel: "確認排程" }))) return;
    body.confirmCurrent = true;
  }
  if (e.months !== s.retrievalMonths) body.retrievalMonths = e.months;
  if (e.status !== s.scheduleStatus) body.scheduleStatus = e.status;
  if (e.status === "ACTIVE" && e.next !== s.nextRetrievalOn) body.nextRetrievalOn = e.next;
  if (body.nextRetrievalOn !== undefined && e.note.trim()) body.note = e.note.trim();
  if (!Object.keys(body).length) {
    editing.value = null;
    return;
  }
  editBusy.value = true;
  editError.value = null;
  try {
    await api.setSchedule(s.id, { ...body, version: s.version });
    editing.value = null;
    toast(`${s.cameraName} 的排程已更新`);
    await load();
    emit("changed");
  } catch (err) {
    editError.value = err instanceof Error ? err.message : String(err);
  } finally {
    editBusy.value = false;
  }
}
const statusModel = computed<string>({ get: () => edit.value.status, set: (v) => (edit.value.status = v as ScheduleStatus) });

// ---- planning an outing
const planning = ref(false);
const plannedOn = ref<string | null>(null);
const picked = ref<string[]>([]);
const planBusy = ref(false);
const planError = ref<string | null>(null);
const planState = ref<DateFieldState>("empty");
const addingTo = ref<string | null>(null); // a trip id: adding stations to it

/** The outing's default day is today where the cameras are (their IANA zone), not today in UTC. */
const planBasis = computed(() => {
  const zones = [...new Set((schedule.value?.items ?? []).filter((i) => i.scheduleStatus === "ACTIVE").map((i) => i.timezone))];
  const tz = zones[0] ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return { tz, mixed: zones.length > 1 };
});
function openPlan() {
  plannedOn.value = isoDate(...(todayIn(planBasis.value.tz).split("-") as [string, string, string]));
  planState.value = "valid";
  picked.value = (schedule.value?.items ?? []).filter((i) => ["overdue", "today", "upcoming"].includes(i.state)).map((i) => i.id);
  planError.value = null;
  addingTo.value = null;
  planning.value = true;
}
function openAdd(t: Trip) {
  addingTo.value = t.id;
  picked.value = [];
  planError.value = null;
  planning.value = true;
}
const candidates = computed(() => {
  const taken = new Set(addingTo.value ? (trips.value.find((t) => t.id === addingTo.value)?.visits.map((v) => v.deploymentId) ?? []) : []);
  return (schedule.value?.items ?? []).filter((i) => i.scheduleStatus === "ACTIVE" && !taken.has(i.id));
});
async function confirmPlan() {
  if (planBusy.value) return;
  if (!picked.value.length) return void (planError.value = "請至少選一個佈設");
  planBusy.value = true;
  planError.value = null;
  try {
    let id: string;
    if (addingTo.value) {
      id = (await api.addTripVisits(addingTo.value, picked.value)).id;
    } else {
      if (!plannedOn.value || planState.value !== "valid") return void (planError.value = "請填寫有效的出勤日期");
      id = (await api.createTrip(props.projectId, { plannedOn: plannedOn.value, deploymentIds: picked.value })).id;
    }
    planning.value = false;
    await load(true, id);
  } catch (e) {
    planError.value = e instanceof Error ? e.message : String(e);
  } finally {
    planBusy.value = false;
  }
}

async function onSaved(v: Visit) {
  toast(`${itemOf(v.deploymentId)?.cameraName ?? "巡檢"} 已儲存${v.nextRetrievalOn && v.scheduleApplied ? ` · 下次回收 ${v.nextRetrievalOn}` : ""}`);
  await load();
  const next = firstOpen(trip.value);
  if (next) visitId.value = next.id;
  else visitId.value = v.id;
  emit("changed");
}
async function onStale() {
  await load();
}
async function removeVisit(v: { id: string; version: number; photos: VisitPhoto[]; deployment: { cameraName: string } }) {
  const photos = v.photos.length;
  const yes = await askConfirm({
    title: `從這趟移除 ${v.deployment.cameraName}？`,
    message: [photos ? `這個佈設已附 ${photos} 張現場照片，移除後照片會一併刪除，無法復原。` : "這個佈設還沒登記巡檢，移除後可以再加回來。"],
    confirmLabel: "移除",
    danger: photos > 0,
  });
  if (!yes) return;
  try {
    await api.removeVisit(v.id, v.version);
    await load();
  } catch (e) {
    error.value = e instanceof ApiError || e instanceof Error ? e.message : String(e);
    await load(); // the visit may have changed since this screen was loaded: show what it is now
  }
}
const hasNext = (v: { id: string }) => !!trip.value?.visits.some((x) => x.status === "PENDING" && x.id !== v.id);
</script>

<template>
  <section class="trips" aria-label="回收管理">
    <header class="trips__head">
      <h2>回收管理 <span class="muted">· {{ projectName }}</span></h2>
      <NButton text type="primary" @click="leaveTo(() => emit('close'))">關閉</NButton>
    </header>
    <div class="trips__tabs" role="tablist" aria-label="回收管理分頁">
      <button
        v-for="t in TABS"
        :key="t.key"
        type="button"
        role="tab"
        class="trips__tab"
        :aria-selected="tab === t.key"
        :tabindex="tab === t.key ? 0 : -1"
        @click="leaveTo(() => emit('tab', t.key))"
        @keydown.right.prevent="leaveTo(() => emit('tab', TABS[(TABS.findIndex((x) => x.key === tab) + 1) % TABS.length]!.key))"
        @keydown.left.prevent="leaveTo(() => emit('tab', TABS[(TABS.findIndex((x) => x.key === tab) + TABS.length - 1) % TABS.length]!.key))"
      >{{ t.label }}</button>
    </div>
    <p v-if="tab === 'plan'" class="muted trips__intro">
      一個佈設對應一台相機，排程跟著佈設保存。一趟出勤可以收好幾個佈設，各自登記結果；下次回收日以「實際出勤日加回收週期」建議，儲存前可以改。
    </p>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <RecoveryList
      v-show="tab === 'import'"
      ref="recoveryList"
      :project-id="projectId"
      :can-manage="canManage"
      :can-upload="canUpload"
      :can-inbox="canInbox"
      @upload="emit('upload', $event)"
      @inbox="emit('inbox')"
      @changed="loadPending(); emit('changed')"
    />
    <BatchesPanel
      v-if="tab === 'history'"
      embedded
      :project-name="projectName"
      :batches="batches"
      :can-edit="canEdit"
      @close="emit('close')"
      @changed="emit('batches-changed')"
      @open="emit('open-batch', $event)"
    />
    <p v-if="loading && tab === 'plan'" class="muted">載入中…</p>

    <template v-else-if="schedule && tab === 'plan'">
      <section class="trips__block" aria-label="回收排程">
        <div class="trips__block-head">
          <h3>回收排程</h3>
          <span class="muted small">提前 {{ schedule.leadDays }} 天列入「即將到期」</span>
        </div>
        <p v-if="!schedule.items.length" class="muted">這個專案還沒有布設。先到「相機與布設」建立。</p>
        <ul class="trips__schedule">
          <li v-for="s in schedule.items" :key="s.id" :class="{ 'trips__schedule-row--stopped': s.state === 'stopped' }">
            <div class="trips__schedule-main">
              <strong>{{ s.cameraName }}</strong><span v-if="s.locationName" class="muted">　{{ s.locationName }}</span>
              <StatusDot :tone="tone(s)">{{ DUE_LABEL[s.state] }}</StatusDot>
            </div>
            <div class="muted small">
              下次回收 {{ s.nextRetrievalOn ?? "—" }} · 週期 {{ s.retrievalMonths ? `${s.retrievalMonths} 個月` : "未設定" }}
              <template v-if="s.lastVisitOn"> · 上次 {{ s.lastVisitOn }}</template>
            </div>
            <NButton v-if="canManage && editing !== s.id" text type="primary" :aria-label="`調整 ${s.cameraName} 的排程`" @click="startEdit(s)">調整排程</NButton>
            <form v-if="editing === s.id" class="trips__edit" novalidate @submit.prevent="saveEdit(s)" @keydown.esc.stop="editing = null">
              <div class="trips__edit-field">
                <span class="trips__label">佈設狀態</span>
                <SegmentedChoice v-model="statusModel" label="佈設狀態" name="schedule-status" :options="SCHEDULE_AFTER_OPTIONS" :disabled="editBusy" />
              </div>
              <template v-if="edit.status === 'ACTIVE'">
                <div class="trips__edit-field">
                  <span class="trips__label">回收週期</span>
                  <NSelect v-model:value="edit.months" :options="CYCLE_OPTIONS" clearable placeholder="未設定" :disabled="editBusy" />
                </div>
                <div class="trips__edit-field">
                  <span class="trips__label">下次回收日</span>
                  <DateField v-model="edit.next" label="下次回收日" :disabled="editBusy" :invalid="!!editError" @state="editState = $event" @update:model-value="editError = null" />
                </div>
              </template>
              <p v-else class="muted small">暫停或結束會停止提醒；之後恢復使用時要重新排程。</p>
              <p v-if="editError" class="err small" role="alert">{{ editError }}</p>
              <div class="trips__edit-actions">
                <NButton type="primary" attr-type="submit" :loading="editBusy" :disabled="editBusy">儲存</NButton>
                <NButton :disabled="editBusy" @click="saveEdit(s, true)">確認目前排程</NButton>
                <NButton :disabled="editBusy" @click="editing = null">取消</NButton>
              </div>
            </form>
          </li>
        </ul>
      </section>

      <section class="trips__block" aria-label="出勤">
        <div class="trips__block-head">
          <h3>出勤</h3>
          <NButton v-if="canManage" type="primary" size="small" @click="openPlan"><IconLabel><Glyph name="calendar" :size="15" />安排出勤</IconLabel></NButton>
        </div>
        <form class="trips__edit" @submit.prevent="filterHistory">
          <DateField v-model="historyFrom" label="出勤起始日" @state="historyFromState = $event" />
          <DateField v-model="historyTo" label="出勤結束日" @state="historyToState = $event" />
          <NButton attr-type="submit" :disabled="historyInvalid || loading">篩選出勤</NButton>
          <p v-if="historyInvalid" class="err" role="alert">請確認日期完整且起始日不晚於結束日。</p>
        </form>
        <p v-if="!trips.length" class="muted">還沒有安排過出勤。</p>
        <div v-else class="trips__layout">
          <aside class="trips__trips" aria-label="出勤清單">
            <button v-for="t in trips" :key="t.id" type="button" class="trips__trip" :aria-pressed="t.id === tripId" @click="pickTrip(t.id)">
              <strong>{{ t.plannedOn }}</strong>
              <small>{{ t.visits.filter((v) => v.status === "DONE").length }} / {{ t.visits.length }} 站已登記</small>
            </button>
            <NButton v-if="tripsMore" size="small" :disabled="moreBusy" @click="loadMoreTrips">載入更早的出勤</NButton>
          </aside>
          <div v-if="trip" class="trips__trip-body">
            <div class="trips__progress">
              <span>巡檢紀錄</span><b>{{ doneCount }} / {{ trip.visits.length }}</b>
            </div>
            <NProgress type="line" :height="6" :percentage="trip.visits.length ? (100 * doneCount) / trip.visits.length : 0" :show-indicator="false" />
            <nav class="trips__stations" aria-label="巡檢佈設">
              <button v-for="v in trip.visits" :key="v.id" type="button" class="trips__station" :aria-pressed="v.id === visitId" @click="pickVisit(v.id)">
                <Glyph :name="v.status === 'DONE' ? 'check' : 'camera'" :size="18" />
                <span>
                  <strong>{{ v.deployment.cameraName }}</strong>
                  <small>
                    <template v-if="v.status === 'DONE'">{{ ({ COLLECTED: "已回收", NO_DATA: "無資料", NOT_REACHED: "未到達" } as const)[v.result!] }}<template v-if="v.nextRetrievalOn && v.scheduleApplied"> · 下次 {{ shortDay(v.nextRetrievalOn) }}</template></template>
                    <template v-else>待登記<template v-if="v.dueOn"> · 原訂 {{ shortDay(v.dueOn) }}</template></template>
                    <template v-if="v.importState && v.importState !== 'imported'"> · {{ IMPORT_LABEL[v.importState] }}</template>
                    <template v-else-if="v.importState === 'imported'"> · 已匯入</template>
                  </small>
                </span>
              </button>
            </nav>
            <div v-if="canManage" class="trips__trip-actions">
              <NButton size="small" @click="openAdd(trip)"><IconLabel><Glyph name="edit" :size="15" />調整佈設</IconLabel></NButton>
              <NButton v-if="visit && visit.status === 'PENDING'" size="small" @click="removeVisit(visit)">從這趟移除 {{ visit.deployment.cameraName }}</NButton>
            </div>
            <VisitForm
              v-if="visit"
              ref="visitForm"
              :key="visit.id"
              :visit="visit"
              :planned-on="trip.plannedOn"
              :months="itemOf(visit.deploymentId)?.retrievalMonths ?? null"
              :schedule-version="itemOf(visit.deploymentId)?.version"
              :can-edit="canManage"
              :has-next="hasNext(visit)"
              @saved="onSaved"
              @stale="onStale"
              @photos="onPhotos"
            />
          </div>
        </div>
      </section>
    </template>

    <NModal v-model:show="planning" preset="card" :title="addingTo ? '調整出勤佈設' : '安排出勤'" :style="{ width: 'min(460px, 94vw)' }">
      <div v-if="!addingTo" class="trips__plan-date">
        <span class="trips__label">出勤日期</span>
        <DateField v-model="plannedOn" label="出勤日期" :invalid="!!planError && planState !== 'valid'" @state="planState = $event" />
        <p class="muted small" role="note">預填日期是 {{ planBasis.tz }} 的今天{{ planBasis.mixed ? "；這個專案的佈設分屬不同時區，請確認日期" : "" }}，可以修改。</p>
      </div>
      <span class="trips__label">佈設（可多選）</span>
      <NCheckboxGroup v-model:value="picked">
        <div v-for="c in candidates" :key="c.id" class="trips__plan-row">
          <NCheckbox :value="c.id">{{ c.cameraName }}{{ c.locationName ? `　${c.locationName}` : "" }} · {{ DUE_LABEL[c.state] }}<template v-if="c.nextRetrievalOn">（{{ c.nextRetrievalOn }}）</template></NCheckbox>
        </div>
      </NCheckboxGroup>
      <p v-if="!candidates.length" class="muted">沒有可加入的佈設（暫停或結束的佈設要先恢復）。</p>
      <p v-if="planError" class="err" role="alert">{{ planError }}</p>
      <template #footer>
        <div class="trips__plan-foot">
          <NButton :disabled="planBusy" @click="planning = false">取消</NButton>
          <NButton type="primary" :loading="planBusy" :disabled="planBusy || !picked.length" @click="confirmPlan">{{ addingTo ? "加入" : "建立" }} {{ picked.length }} 個佈設</NButton>
        </div>
      </template>
    </NModal>
  </section>
</template>

<style scoped>
.trips {
  margin-bottom: 16px;
}
.trips__head,
.trips__block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
h2 {
  margin: 0;
  font-size: 1.05rem;
}
h3 {
  margin: 0;
  font-size: 1rem;
}
.small {
  font-size: 0.93rem;
}
.trips__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 10px 0 12px;
  border-bottom: 1px solid var(--ui-border);
}
.trips__tab {
  padding: 8px 14px;
  color: var(--ui-muted);
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
}
.trips__tab[aria-selected="true"] {
  color: var(--ui-accent);
  border-bottom-color: var(--ui-accent);
  font-weight: 600;
}
.trips__intro {
  margin: 8px 0 14px;
  max-width: 74ch;
}
.trips__block {
  margin-bottom: 22px;
  padding: 16px 18px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-card-radius);
  background: var(--ui-paper);
}
.trips__schedule {
  list-style: none;
  margin: 10px 0 0;
  padding: 0;
  display: grid;
  gap: 8px;
}
.trips__schedule li {
  display: grid;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
}
.trips__schedule-row--stopped {
  opacity: 0.75;
}
.trips__schedule-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.trips__edit {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px 18px;
  margin-top: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--ui-border);
}
.trips__edit-field {
  display: grid;
  gap: 6px;
}
.trips__edit-actions {
  display: flex;
  gap: 8px;
  align-items: flex-end;
}
.trips__label {
  display: block;
  margin: 10px 0 6px;
  font-size: 0.93rem;
  font-weight: 600;
}
.trips__edit-field .trips__label {
  margin: 0;
}
.trips__layout {
  display: grid;
  grid-template-columns: minmax(150px, 22%) minmax(0, 1fr);
  gap: 18px;
  margin-top: 12px;
}
.trips__trips {
  display: grid;
  gap: 6px;
  align-content: start;
}
.trips__trip,
.trips__station {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  text-align: left;
  color: var(--text);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 10px;
}
.trips__trip {
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  border-color: var(--ui-border);
}
.trips__trip[aria-pressed="true"],
.trips__station[aria-pressed="true"] {
  color: var(--ui-accent);
  border-color: var(--ui-accent);
  background: var(--ui-wash);
}
.trips__station small,
.trips__trip small {
  display: block;
  margin-top: 2px;
  color: var(--ui-muted);
}
.trips__stations {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 6px;
  margin: 10px 0;
}
.trips__progress {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 0.93rem;
  color: var(--ui-muted);
}
.trips__trip-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}
.trips__plan-date {
  margin-bottom: 4px;
}
.trips__plan-row {
  padding: 6px 0;
}
.trips__plan-foot {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.err {
  color: var(--danger);
}
@media (max-width: 820px) {
  .trips__layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .trips__trips {
    grid-auto-flow: column;
    grid-auto-columns: minmax(140px, 1fr);
    overflow-x: auto;
  }
}
</style>
