<script setup lang="ts">
// Deployments on a map. Circle area follows independent detections; a deployment with none is drawn hollow.
// The basemap comes from a public tile server by default; that server sees which area is being viewed (never the
// camera coordinates themselves, which are drawn locally). Set VITE_MAP_TILES to another tile URL, or to "none".
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { remember, restore } from "@/lib/viewMemory";
import DateField from "@/components/shared/DateField.vue";
import { dayModel } from "@/lib/dateModel";
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { ApiError, api, type DeploymentStat, type ProjectStats } from "@/api";

const props = defineProps<{ projectId: string; canEdit?: boolean }>();
const emit = defineEmits<{ open: [deploymentId: string]; "fix-coordinates": [deploymentId: string] }>();
const canFix = computed(() => props.canEdit);

const TILES = (import.meta.env.VITE_MAP_TILES as string | undefined) ?? "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const tilesAvailable = TILES !== "none" && TILES !== "";

// Coming back from fixing a coordinate: the date range is as it was left (see lib/viewMemory).
const f = reactive({ from: "", to: "", ...restore<{ from: string; to: string }>("map:" + props.projectId) });
const fromModel = dayModel(() => f.from, (v) => (f.from = v));
const toModel = dayModel(() => f.to, (v) => (f.to = v));
function fixCoordinates(id: string) {
  remember("map:" + props.projectId, { from: f.from, to: f.to });
  emit("fix-coordinates", id);
}
const stats = ref<ProjectStats | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
const basemap = ref(tilesAvailable);

const el = ref<HTMLDivElement | null>(null);
let map: L.Map | null = null;
let tileLayer: L.TileLayer | null = null;
let layer: L.LayerGroup | null = null;
let ticket = 0;
let fitted = false; // fit the view once per data load that changes the set of points, not on every filter tweak

const located = computed(() => (stats.value?.deployments ?? []).filter((d) => d.latitude !== null && d.longitude !== null));
const missing = computed(() => (stats.value?.deployments ?? []).filter((d) => d.latitude === null || d.longitude === null));
const dateProblem = computed(() => (f.from && f.to && f.from > f.to ? "起始日期不能晚於結束日期" : null));
const maxDet = computed(() => Math.max(1, ...located.value.map((d) => d.detections)));

const name = (d: DeploymentStat) => `${d.cameraName}${d.locationName ? ` · ${d.locationName}` : ""}`;
const radius = (d: DeploymentStat) => (d.detections === 0 ? 6 : 8 + 22 * Math.sqrt(d.detections / maxDet.value)); // area ~ detections

function popupFor(d: DeploymentStat): HTMLElement {
  // Built from DOM nodes with textContent: location names are typed by users and must never be parsed as HTML.
  const box = document.createElement("div");
  const line = (text: string, strong = false) => {
    const p = document.createElement(strong ? "strong" : "div");
    p.textContent = text;
    box.appendChild(p);
  };
  line(name(d), true);
  line(`攝影日數 ${d.cameraDays}　檔案 ${d.files}`);
  line(`獨立偵測 ${d.detections}${d.rai === null ? "" : `　相對豐度 ${d.rai}`}　物種 ${d.speciesCount}`);
  if (d.top.length) line(`最常出現：${d.top.map((t) => `${t.name} ${t.detections}`).join("、")}`);
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = "查看這個布設的檔案";
  b.style.marginTop = "6px";
  b.addEventListener("click", () => emit("open", d.id));
  box.appendChild(b);
  return box;
}

function draw() {
  if (!map || !layer) return;
  layer.clearLayers();
  const pts: L.LatLngTuple[] = [];
  for (const d of located.value) {
    const at: L.LatLngTuple = [d.latitude!, d.longitude!];
    pts.push(at);
    const empty = d.detections === 0;
    const mapColor = getComputedStyle(document.documentElement).getPropertyValue("--chart").trim() || "#4fb68a";
    L.circleMarker(at, {
      radius: radius(d),
      color: mapColor,
      weight: empty ? 2 : 2,
      fillColor: mapColor,
      fillOpacity: empty ? 0 : 0.45,
    })
      .bindTooltip(`${name(d)}：${d.detections} 次獨立偵測`, { direction: "top" })
      .bindPopup(() => popupFor(d))
      .addTo(layer);
  }
  if (pts.length && !fitted) {
    map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 14 });
    fitted = true;
  }
}

async function load() {
  if (dateProblem.value) return;
  const mine = ++ticket;
  loading.value = true;
  error.value = null;
  try {
    const r = await api.stats(props.projectId, { from: f.from, to: f.to });
    if (mine !== ticket) return;
    stats.value = r;
    draw();
  } catch (e) {
    if (mine !== ticket) return;
    if (!(e instanceof ApiError && e.status === 401)) error.value = (e as Error).message;
  } finally {
    if (mine === ticket) loading.value = false;
  }
}

function applyBasemap() {
  if (!map) return;
  if (tileLayer) {
    map.removeLayer(tileLayer);
    tileLayer = null;
  }
  if (basemap.value && tilesAvailable) {
    tileLayer = L.tileLayer(TILES, { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map);
  }
}

let resizer: ResizeObserver | null = null;
onMounted(() => {
  map = L.map(el.value!, { zoomControl: true, attributionControl: true }).setView([23.7, 121], 7);
  layer = L.layerGroup().addTo(map);
  applyBasemap();
  resizer = new ResizeObserver(() => map?.invalidateSize());
  resizer.observe(el.value!);
  void load();
});
onBeforeUnmount(() => {
  ticket++;
  resizer?.disconnect();
  map?.remove(); // releases the tiles and listeners
  map = null;
});

let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => ({ ...f }),
  () => {
    clearTimeout(timer);
    timer = setTimeout(() => void load(), 250);
  },
);
watch(basemap, applyBasemap);
</script>

<template lang="pug">
  div
    form.filters(aria-label="地圖條件" @submit.prevent="load")
      .field
        span.field__label 從
        DateField(v-model="fromModel" label="從")
      .field
        span.field__label 到
        DateField(v-model="toModel" label="到")
      label.check(v-if="tilesAvailable")
        input(v-model="basemap" type="checkbox")
        |  顯示底圖
      span.muted.small 圓圈大小＝獨立偵測數；空心圓＝沒有偵測。點圓圈看細節。
    p.err(v-if="dateProblem" role="alert") {{ dateProblem }}
    p.err(v-if="error" role="alert") {{ error }}
    .map(ref="el" role="region" aria-label="布設地圖")
    p.muted.empty(v-if="stats && !located.length") 還沒有可以顯示的布設：座標要先填，到「相機與布設」編輯布設，貼上「緯度, 經度」即可。
    .map-missing(v-if="missing.length" role="status")
      p.muted.small.map-missing__lead {{ missing.length }} 個布設沒有座標，沒有畫在地圖上（這和「沒有偵測」不同：有座標但沒有偵測的布設以空心圓顯示）。
      ul.map-missing__list
        li(v-for="d in missing" :key="d.id")
          | {{ name(d) }}&#32;
          button.link(v-if="canFix" type="button" @click="fixCoordinates(d.id)") 補座標
          span.muted.small(v-else) 需要編輯權限才能補座標
    p.muted.small(v-if="basemap && tilesAvailable")
      | 底圖來自公開的 OpenStreetMap 圖磚伺服器，它會知道你正在看哪個地區，但不會收到相機的座標（座標只在你的瀏覽器裡畫）。 如果不想送出，取消「顯示底圖」；也可以用環境變數 
      code VITE_MAP_TILES
      |  改成自己的圖磚伺服器，或設成 
      code none
      | 。
    p.muted(v-if="loading && !stats") 載入中…
</template>

<style scoped>
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 14px;
  align-items: flex-end;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 12px 14px;
  margin-bottom: 12px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.85rem;
  min-width: 0;
  width: 190px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.85rem;
}
label.check {
  flex-direction: row;
  align-items: center;
  gap: 6px;
  align-self: center;
}
.small {
  font-size: 0.85rem;
}
.map {
  height: 480px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  overflow: hidden;
  margin-bottom: 10px;
}
.empty {
  text-align: center;
}
.err {
  color: var(--danger);
}
code {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 1px 5px;
}
.map-missing__lead {
  margin: 8px 0 4px;
}
.map-missing__list {
  margin: 0 0 8px;
  padding-left: 1.2em;
  font-size: 0.9rem;
}
</style>
