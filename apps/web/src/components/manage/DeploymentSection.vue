<script setup lang="ts">
import { vReveal } from "@/lib/reveal";
import { computed, nextTick, reactive, ref, watch, defineAsyncComponent } from "vue";
import DateTimeField from "@/components/shared/DateTimeField.vue";
import type { DateFieldState } from "@/lib/dates";
import { dayUnfinished } from "@/lib/dateModel";
import FormDialog from "@/components/shared/FormDialog.vue";
import CardMenu, { type CardMenuItem } from "@/components/shared/CardMenu.vue";
import { api, type Camera, type DeploymentInput, type DeploymentSummary } from "@/api";
import { formatCoords, numOrNull, parseCoordinatePair, toInputValue } from "@/lib/format";
const UiSelect = defineAsyncComponent(() => import("@/components/shared/UiSelect.vue"));

const props = defineProps<{
  projectId: string;
  cameras: Camera[];
  deployments: DeploymentSummary[];
  canEdit: boolean;
  selectedId: string;
  /** Open this deployment for editing at once (sent from the map / export about its missing coordinates). */
  fixId?: string;
}>();
const emit = defineEmits<{ changed: [selectId?: string]; needCamera: []; fixed: [] }>();

const DEFAULT_TZ = "Asia/Taipei";
const zones: string[] = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("timeZone");
  } catch {
    return [DEFAULT_TZ, "UTC", "Asia/Tokyo"];
  }
})();

const blank = () => ({
  cameraId: "",
  locationName: "",
  paste: "",
  latitude: "" as string | number,
  longitude: "" as string | number,
  coordinateUncertainty: "" as string | number,
  cameraHeight: "" as string | number,
  cameraTilt: "" as string | number,
  detectionDistance: "" as string | number,
  baitUse: "" as "" | "yes" | "no",
  habitat: "",
  timezone: DEFAULT_TZ,
  startLocal: "",
  endLocal: "",
  note: "",
});
const form = reactive(blank());
const startState = ref<DateFieldState>("empty");
const endState = ref<DateFieldState>("empty");
const badTime = computed(() => dayUnfinished(startState.value) || dayUnfinished(endState.value));
const editing = ref<DeploymentSummary | null>(null);
const formOpen = ref(false); // the add / edit dialog
const confirmDelete = ref<string | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const copied = ref<string | null>(null);

const cameraOptions = computed(() => props.cameras.map((c) => ({ value: c.id, label: `${c.name}（${c.brand}）` })));
const baitOptions = [
  { value: "", label: "未記錄" },
  { value: "no", label: "無" },
  { value: "yes", label: "有" },
];
const mine = computed(() => props.deployments.filter((d) => d.projectId === props.projectId));
const pasteState = computed(() => (form.paste.trim() === "" ? "none" : parseCoordinatePair(form.paste) ? "ok" : "bad"));
const timeWillChange = computed(
  () =>
    !!editing.value &&
    (form.timezone !== editing.value.timezone ||
      form.startLocal !== toInputValue(editing.value.startLocal) ||
      form.endLocal !== toInputValue(editing.value.endLocal)),
);

watch(() => props.projectId, reset);
// Cameras arrive after the form is created: pick one by default once they are there.
watch(
  () => props.cameras,
  (list) => {
    if (!editing.value && !list.some((c) => c.id === form.cameraId)) form.cameraId = list[0]?.id ?? "";
  },
);
watch(
  () => form.paste,
  (text) => {
    const p = parseCoordinatePair(text);
    if (p) {
      form.latitude = p.lat;
      form.longitude = p.lon;
    }
  },
);

// Sent here to fix one deployment: open its form and put the cursor in the coordinate box.
const pasteEl = ref<HTMLInputElement | null>(null);
let handledFix = "";
watch(
  () => [props.fixId, props.deployments] as const,
  async ([id]) => {
    await nextTick(); // the setup-time reset() below has run by now
    const d = id ? props.deployments.find((x) => x.id === id) : undefined;
    if (!d || handledFix === d.id || !props.canEdit) return; // once per visit: after saving, the form must stay closed
    handledFix = d.id;
    startEdit(d);
    wantFocus = true;
    focusPaste();
  },
  { immediate: true },
);
// the form is drawn only once the cameras are loaded: focus when the box appears
let wantFocus = false;
function focusPaste() {
  if (!wantFocus || !pasteEl.value) return;
  wantFocus = false;
  pasteEl.value.scrollIntoView({ block: "center" });
  pasteEl.value.focus();
}
watch(pasteEl, () => nextTick(focusPaste));

function openAdd() {
  reset();
  notice.value = null;
  formOpen.value = true;
}

function reset() {
  formOpen.value = false;
  editing.value = null;
  Object.assign(form, blank());
  startState.value = endState.value = "empty";
  form.cameraId = props.cameras[0]?.id ?? "";
  error.value = null;
}

function startEdit(d: DeploymentSummary) {
  formOpen.value = true;
  editing.value = d;
  Object.assign(form, {
    cameraId: d.cameraId,
    locationName: d.locationName ?? "",
    paste: "",
    latitude: d.latitude ?? "",
    longitude: d.longitude ?? "",
    coordinateUncertainty: d.coordinateUncertainty ?? "",
    cameraHeight: d.cameraHeight ?? "",
    cameraTilt: d.cameraTilt ?? "",
    detectionDistance: d.detectionDistance ?? "",
    baitUse: d.baitUse === null ? "" : d.baitUse ? "yes" : "no",
    habitat: d.habitat ?? "",
    timezone: d.timezone,
    startLocal: toInputValue(d.startLocal),
    endLocal: toInputValue(d.endLocal),
    note: d.note ?? "",
  });
  error.value = null;
  notice.value = null;
  startState.value = form.startLocal ? "valid" : "empty";
  endState.value = form.endLocal ? "valid" : "empty";
}

function body(): DeploymentInput {
  return {
    cameraId: form.cameraId,
    locationName: form.locationName.trim() || null,
    latitude: numOrNull(form.latitude),
    longitude: numOrNull(form.longitude),
    coordinateUncertainty: numOrNull(form.coordinateUncertainty),
    cameraHeight: numOrNull(form.cameraHeight),
    cameraTilt: numOrNull(form.cameraTilt),
    detectionDistance: numOrNull(form.detectionDistance),
    baitUse: form.baitUse === "" ? null : form.baitUse === "yes",
    habitat: form.habitat.trim() || null,
    timezone: form.timezone.trim(),
    startLocal: form.startLocal || null,
    endLocal: form.endLocal || null,
    note: form.note.trim() || null,
  };
}

async function run(fn: () => Promise<void>) {
  busy.value = true;
  error.value = null;
  notice.value = null;
  try {
    await fn();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

const save = () =>
  run(async () => {
    if (badTime.value) throw new Error("請填寫有效且完整的開始與結束時間");
    if (editing.value) {
      const r = await api.updateDeployment(editing.value.id, body());
      notice.value = r.recomputed > 0 ? `已儲存，並重新計算了 ${r.recomputed} 個檔案的時間。` : "已儲存。";
      const wasFix = editing.value.id === props.fixId;
      reset();
      emit("changed");
      if (wasFix) emit("fixed");
    } else {
      const r = await api.addDeployment(props.projectId, body());
      notice.value = "已建立布設，並切換到這個布設。";
      reset();
      emit("changed", r.id);
    }
  });

const remove = (d: DeploymentSummary) =>
  run(async () => {
    confirmDelete.value = null;
    await api.deleteDeployment(d.id);
    if (editing.value?.id === d.id) reset();
    emit("changed");
  });

async function copyId(id: string) {
  try {
    await navigator.clipboard.writeText(id);
    copied.value = id;
    setTimeout(() => (copied.value = null), 2000);
  } catch {
    error.value = "無法複製，請手動選取 ID。";
  }
}

/** "2026-09-21T16:00:00" -> "2026/09/21 16:00" (the same style as the rest of the app) */
const when = (local: string | null | undefined) => toInputValue(local ?? null).replace(/-/g, "/").replace("T", " ") || "—";

function menuItems(d: DeploymentSummary): CardMenuItem[] {
  const items: CardMenuItem[] = [{ label: copied.value === d.id ? "已複製" : "複製 ID", title: `布設 ID：${d.id}`, run: () => copyId(d.id) }];
  if (props.canEdit) {
    items.push(
      { label: "編輯", run: () => startEdit(d) },
      {
        label: "刪除",
        danger: true,
        disabled: d.mediaCount > 0,
        title: d.mediaCount > 0 ? "還有檔案，無法刪除" : "",
        run: () => (confirmDelete.value = d.id),
      },
    );
  }
  return items;
}

reset();
</script>

<template lang="pug">
  div
    //- one card per deployment: the camera and place, then the coordinates, period and file count
    p.muted.hint
      | 匯入影片需要布設 ID：
      code pnpm cli import &lt;資料夾&gt; &lt;布設ID&gt; &lt;使用者ID&gt;
      | （卡片右上角「⋯」選單裡的「複製 ID」可以複製）。
    .flex.justify-end.mb-3(v-if="canEdit && cameras.length")
      button.primary(type="button" @click="openAdd") 新增布設
    ul.cards(v-if="mine.length")
      li.card(
        v-for="d in mine"
        :key="d.id"
        :class="{ editing: d.id === editing?.id, current: d.id === selectedId }"
      )
        header
          div.min-w-0
            strong {{ d.cameraName }}
            .muted.truncate(:title="d.locationName ?? undefined") {{ d.locationName ?? "—" }}
          CardMenu(:label="`${d.cameraName} 的操作`" :items="menuItems(d)")
        dl
          dt 座標
          dd.mono
            template(v-if="d.latitude !== null") {{ formatCoords(d.latitude, d.longitude) }}
            span.warn(v-else title="沒有座標就無法匯出 Camtrap DP") 缺座標
          dt 開始
          dd {{ when(d.startLocal) }}
          dt 結束
          dd {{ when(d.endLocal) }}
          dt 時區
          dd {{ d.timezone }}
          dt 檔案
          dd {{ d.mediaCount }}
        footer.flex.flex-wrap.items-center.justify-end.gap-x-3.gap-y-1.border-t.border-line.pt-2(v-if="confirmDelete === d.id && canEdit")
          span.muted.mr-auto 刪除這個布設？
          button.danger(:disabled="busy" @click="remove(d)") 確定刪除
          button.link(@click="confirmDelete = null") 取消
    p.muted.empty(v-else) 還沒有布設。
    p.ok(v-reveal v-if="notice" role="status") {{ notice }}
    template(v-if="canEdit")
      p.warnbox(v-if="!cameras.length")
        | 建立布設前要先有相機。&#32;
        button.link(@click="emit('needCamera')") 去新增相機
      FormDialog(v-else-if="formOpen" :title="editing ? '編輯布設' : '新增布設'" @close="reset")
        form(@submit.prevent="save")
          .fields
            label
              | 相機&#32;
              UiSelect(v-model="form.cameraId" label="相機" :options="cameraOptions")
            label
              | 地點名稱&#32;
              input(v-model="form.locationName" type="text" maxlength="200" placeholder="例如：核心樣區 · 溪畔")
            label
              | 時區&#32;
              input(v-model="form.timezone" type="text" list="zones" maxlength="64" required)
              datalist#zones
                option(v-for="z in zones" :key="z" :value="z")
            label
              | 開始時間（該時區當地時間）&#32;
              DateTimeField(v-model="form.startLocal" label="開始時間" @state="startState = $event")
            label
              | 結束時間（該時區當地時間）&#32;
              DateTimeField(v-model="form.endLocal" label="結束時間" @state="endState = $event")
          .fields
            label.paste
              | 貼上座標（緯度, 經度）&#32;
              input(
                ref="pasteEl"
                v-model="form.paste"
                type="text"
                placeholder="24.12345, 121.54321"
                :aria-invalid="pasteState === 'bad'"
              )
              span.err.small(v-if="pasteState === 'bad'") 看不懂這組座標，請用十進位度數「緯度, 經度」。
            label.num
              | 緯度&#32;
              input(v-model="form.latitude" type="number" step="any" min="-90" max="90")
            label.num
              | 經度&#32;
              input(v-model="form.longitude" type="number" step="any" min="-180" max="180")
            label.num
              | 座標誤差（公尺）&#32;
              input(v-model="form.coordinateUncertainty" type="number" step="1" min="1")
          .fields
            label.num
              | 架設高度（公尺）&#32;
              input(v-model="form.cameraHeight" type="number" step="any" min="0" max="100")
            label.num
              | 俯仰角（度，-90～90）&#32;
              input(v-model="form.cameraTilt" type="number" step="1" min="-90" max="90")
            label.num
              | 偵測距離（公尺）&#32;
              input(v-model="form.detectionDistance" type="number" step="any" min="0" max="1000")
            label.num
              | 誘餌&#32;
              UiSelect(v-model="form.baitUse" label="誘餌" :options="baitOptions")
            label
              | 棲地&#32;
              input(v-model="form.habitat" type="text" maxlength="300" placeholder="例如：闊葉林")
            label.wide
              | 備註&#32;
              input(v-model="form.note" type="text" maxlength="1000")
          p.warnbox(v-if="timeWillChange" role="status") 改了時區或起訖時間：儲存後會重新計算這個布設所有檔案的實際時間與「可疑」判斷（相機記錄的原始時間不會被改動）。
          p.err(v-reveal v-if="error" role="alert") {{ error }}
          .actions
            p.err(v-if="badTime" role="alert") 請填寫有效且完整的開始與結束時間。
            button.primary(type="submit" :disabled="busy || badTime || !form.cameraId || !form.timezone.trim()") {{ editing ? "儲存變更" : "新增布設" }}
            button(type="button" @click="reset") 取消
    p.muted(v-else) 你是檢視者，只能查看。
</template>

<style scoped lang="scss">
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
  gap: 12px;
  margin: 0 0 12px;
  padding: 0;
  list-style: none;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 12px 14px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;

  &.current {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  &.editing {
    background: var(--corrected-bg);
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;

    > div {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    align-items: baseline;
    gap: 6px 14px;
    font-variant-numeric: tabular-nums;
    margin: 0;
  }
  dt {
    color: var(--muted);
    font-size: 0.85rem;
  }
  dd {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }
}
.empty {
  padding: 12px 0;
}
.warn {
  color: var(--suspect);
  font-weight: 600;
}
.hint {
  font-size: 0.85rem;
  margin: 0 0 12px;
}
code {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 1px 5px;
}
.fields {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 16px;
  margin-bottom: 12px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;

  &.num input,
  &.num select {
    width: 9.5rem;
  }
  &.paste {
    min-width: 15rem;
  }
  &.wide {
    flex: 1 1 280px;
  }
}
.small {
  font-size: 0.8rem;
}
.warnbox {
  background: var(--suspect-bg);
  color: var(--warn);
  padding: 8px 12px;
  border-radius: 8px;
}
.actions {
  display: flex;
  gap: 8px;
}
.err {
  color: var(--danger);
}
.ok {
  color: var(--ok);
}
</style>
