<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { api, type Camera, type DeploymentInput, type DeploymentSummary } from "../api";
import { formatCoords, numOrNull, parseCoordinatePair, toInputValue } from "../format";

const props = defineProps<{
  projectId: string;
  cameras: Camera[];
  deployments: DeploymentSummary[];
  canEdit: boolean;
  selectedId: string;
}>();
const emit = defineEmits<{ changed: [selectId?: string]; needCamera: [] }>();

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
const editing = ref<DeploymentSummary | null>(null);
const confirmDelete = ref<string | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const copied = ref<string | null>(null);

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

function reset() {
  editing.value = null;
  Object.assign(form, blank());
  form.cameraId = props.cameras[0]?.id ?? "";
  error.value = null;
}

function startEdit(d: DeploymentSummary) {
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
    if (editing.value) {
      const r = await api.updateDeployment(editing.value.id, body());
      notice.value = r.recomputed > 0 ? `已儲存，並重新計算了 ${r.recomputed} 個檔案的時間。` : "已儲存。";
      reset();
      emit("changed");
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

const period = (d: DeploymentSummary) =>
  d.startLocal || d.endLocal ? `${toInputValue(d.startLocal) || "…"} ～ ${toInputValue(d.endLocal) || "…"}` : "—";

reset();
</script>

<template>
  <div>
    <table>
      <thead>
        <tr>
          <th>相機</th>
          <th>地點</th>
          <th title="Camtrap DP 匯出需要座標">座標</th>
          <th>期間（當地時間）</th>
          <th>檔案</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="d in mine" :key="d.id" :class="{ editing: d.id === editing?.id, current: d.id === selectedId }">
          <td>{{ d.cameraName }}</td>
          <td>{{ d.locationName ?? "—" }}</td>
          <td class="mono">
            <template v-if="d.latitude !== null">{{ formatCoords(d.latitude, d.longitude) }}</template>
            <span v-else class="warn" title="沒有座標就無法匯出 Camtrap DP">缺座標</span>
          </td>
          <td class="mono nw">{{ period(d) }}<div class="muted tz">{{ d.timezone }}</div></td>
          <td>{{ d.mediaCount }}</td>
          <td class="end">
            <button class="link" :title="`布設 ID：${d.id}`" @click="copyId(d.id)">
              {{ copied === d.id ? "已複製" : "複製 ID" }}
            </button>
            <template v-if="canEdit">
              <template v-if="confirmDelete === d.id">
                <button class="danger" :disabled="busy" @click="remove(d)">確定刪除</button>
                <button class="link" @click="confirmDelete = null">取消</button>
              </template>
              <template v-else>
                <button class="link" @click="startEdit(d)">編輯</button>
                <button
                  class="link"
                  :disabled="d.mediaCount > 0"
                  :title="d.mediaCount > 0 ? '還有檔案，無法刪除' : ''"
                  @click="confirmDelete = d.id"
                >
                  刪除
                </button>
              </template>
            </template>
          </td>
        </tr>
        <tr v-if="!mine.length">
          <td colspan="6" class="muted empty">還沒有布設。</td>
        </tr>
      </tbody>
    </table>
    <p class="muted hint">
      匯入影片需要布設 ID：<code>pnpm cli import &lt;資料夾&gt; &lt;布設ID&gt; &lt;使用者ID&gt;</code>（「複製 ID」可以複製）。
    </p>

    <template v-if="canEdit">
      <p v-if="!cameras.length" class="warnbox">
        建立布設前要先有相機。
        <button class="link" @click="emit('needCamera')">去新增相機</button>
      </p>
      <form v-else @submit.prevent="save">
        <h3>{{ editing ? "編輯布設" : "新增布設" }}</h3>
        <div class="fields">
          <label>
            相機
            <select v-model="form.cameraId" required>
              <option v-for="c in cameras" :key="c.id" :value="c.id">{{ c.name }}（{{ c.brand }}）</option>
            </select>
          </label>
          <label>
            地點名稱
            <input v-model="form.locationName" type="text" maxlength="200" placeholder="例如：核心樣區 · 溪畔" />
          </label>
          <label>
            時區
            <input v-model="form.timezone" type="text" list="zones" maxlength="64" required />
            <datalist id="zones"><option v-for="z in zones" :key="z" :value="z" /></datalist>
          </label>
          <label>
            開始時間（該時區當地時間）
            <input v-model="form.startLocal" type="datetime-local" />
          </label>
          <label>
            結束時間（該時區當地時間）
            <input v-model="form.endLocal" type="datetime-local" />
          </label>
        </div>

        <div class="fields">
          <label class="paste">
            貼上座標（緯度, 經度）
            <input v-model="form.paste" type="text" placeholder="24.12345, 121.54321" :aria-invalid="pasteState === 'bad'" />
            <span v-if="pasteState === 'bad'" class="err small">看不懂這組座標，請用十進位度數「緯度, 經度」。</span>
          </label>
          <label class="num">
            緯度
            <input v-model="form.latitude" type="number" step="any" min="-90" max="90" />
          </label>
          <label class="num">
            經度
            <input v-model="form.longitude" type="number" step="any" min="-180" max="180" />
          </label>
          <label class="num">
            座標誤差（公尺）
            <input v-model="form.coordinateUncertainty" type="number" step="1" min="1" />
          </label>
        </div>

        <div class="fields">
          <label class="num">
            架設高度（公尺）
            <input v-model="form.cameraHeight" type="number" step="any" min="0" max="100" />
          </label>
          <label class="num">
            俯仰角（度，-90～90）
            <input v-model="form.cameraTilt" type="number" step="1" min="-90" max="90" />
          </label>
          <label class="num">
            偵測距離（公尺）
            <input v-model="form.detectionDistance" type="number" step="any" min="0" max="1000" />
          </label>
          <label class="num">
            誘餌
            <select v-model="form.baitUse">
              <option value="">未記錄</option>
              <option value="no">無</option>
              <option value="yes">有</option>
            </select>
          </label>
          <label>
            棲地
            <input v-model="form.habitat" type="text" maxlength="300" placeholder="例如：闊葉林" />
          </label>
          <label class="wide">
            備註
            <input v-model="form.note" type="text" maxlength="1000" />
          </label>
        </div>

        <p v-if="timeWillChange" class="warnbox" role="status">
          改了時區或起訖時間：儲存後會重新計算這個布設所有檔案的實際時間與「可疑」判斷（相機記錄的原始時間不會被改動）。
        </p>
        <p v-if="error" class="err" role="alert">{{ error }}</p>
        <p v-if="notice" class="ok" role="status">{{ notice }}</p>
        <div class="actions">
          <button class="primary" type="submit" :disabled="busy || !form.cameraId || !form.timezone.trim()">
            {{ editing ? "儲存變更" : "新增布設" }}
          </button>
          <button v-if="editing" type="button" @click="reset">取消編輯</button>
        </div>
      </form>
    </template>
    <p v-else class="muted">你是檢視者，只能查看。</p>
  </div>
</template>

<style scoped>
table {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 8px;
}
th,
td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  vertical-align: top;
}
th {
  font-size: 0.8rem;
  color: var(--muted);
  font-weight: 600;
}
tr.editing td {
  background: var(--corrected-bg);
}
tr.current td:first-child {
  box-shadow: inset 3px 0 0 var(--accent);
}
.nw {
  white-space: nowrap;
}
.tz {
  font-family: inherit;
  font-size: 0.8rem;
}
.end {
  white-space: nowrap;
  text-align: right;
}
.empty {
  text-align: center;
  padding: 20px;
}
.warn {
  color: var(--suspect);
  font-weight: 600;
}
.hint {
  font-size: 0.85rem;
  margin: 0 0 16px;
}
code {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 1px 5px;
}
h3 {
  margin: 0 0 10px;
  font-size: 0.95rem;
}
form {
  border-top: 1px solid var(--line);
  padding-top: 14px;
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
}
label.num input,
label.num select {
  width: 9.5rem;
}
label.paste {
  min-width: 15rem;
}
label.wide {
  flex: 1 1 280px;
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
