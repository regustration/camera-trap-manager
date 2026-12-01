<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { api, type EventRow, type Observation, type ObservationType, type Species } from "../api";
import SpeciesCombobox from "./SpeciesCombobox.vue";
import StarRating from "./StarRating.vue";
import PlayerControls from "./PlayerControls.vue";
import { LIFE_STAGE_LABEL, OBS_TYPE_LABEL, SEX_LABEL, describeObservation, formatDuration, formatInstant } from "../format";
import { chooseSource, clipLabel, frameSeconds, nextClip, prevClip, snapshotName, stepRate } from "../player";
import { isTagged, keyCommand, quickSpecies, rareSpeciesOn } from "../tagging";

const props = defineProps<{
  event: EventRow;
  species: Species[];
  projectId: string;
  tz: string;
  /** The event the panel will move to after this one: its first clip is fetched in the background. */
  nextEvent?: EventRow | null;
  /** A viewer can watch and move between events but not tag. */
  readonly?: boolean;
  /** Why it is read-only: the event's batch is archived (not the person's role). */
  locked?: boolean;
}>();
/**
 * changed: something was saved, reload. With `advance` the event just got its first tag, so move on to the next
 * untagged one; with `goto` show that event again (after an undo).
 */
const emit = defineEmits<{
  close: [];
  changed: [opts?: { advance?: boolean; goto?: string }];
  go: [direction: "next" | "prev"];
}>();

const TYPES: ObservationType[] = ["animal", "blank", "human", "vehicle", "unknown", "unclassified"];
const NEW = "__new";
const PHOTO_MS = 2500; // a photo in a multi-clip event stays this long before the next clip

const editingId = ref<string | null>(null); // null = adding
const busy = ref(false);
const error = ref<string | null>(null);
const confirmDelete = ref<string | null>(null);

const blankForm = () => ({
  type: "animal" as ObservationType,
  speciesId: "",
  newCommonName: "",
  newScientificName: "",
  count: 1 as number | null,
  lifeStage: "",
  sex: "",
  behavior: "",
  comments: "",
});
const form = reactive(blankForm());

const isAnimal = computed(() => form.type === "animal");
const canSave = computed(() => {
  if (!isAnimal.value) return true;
  return form.speciesId === NEW ? form.newCommonName.trim() !== "" : form.speciesId !== "";
});

const saveBtn = ref<HTMLButtonElement | null>(null);
const formEl = ref<HTMLFormElement | null>(null);
/** After a species is chosen, Enter or Space on the focused button adds the tag. */
const focusSave = () => nextTick(() => saveBtn.value?.focus());

function startAdd() {
  editingId.value = null;
  Object.assign(form, blankForm());
  error.value = null;
}
function startEdit(o: Observation) {
  editingId.value = o.id;
  Object.assign(form, {
    type: o.type,
    speciesId: o.speciesId ?? "",
    newCommonName: "",
    newScientificName: "",
    count: o.count ?? 1,
    lifeStage: o.lifeStage ?? "",
    sex: o.sex ?? "",
    behavior: o.behavior ?? "",
    comments: o.comments ?? "",
  });
  error.value = null;
  void nextTick(() => formEl.value?.scrollIntoView({ block: "nearest", behavior: "smooth" })); // the list is below the form
}

async function run(fn: () => Promise<void>) {
  busy.value = true;
  error.value = null;
  try {
    await fn();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

// ---------------------------------------------------------------- inline player
const MUTE_KEY = "ctm.playerMuted";
const clip = ref(0);
const wantOriginal = ref(false);
const muted = ref(localStorage.getItem(MUTE_KEY) !== "false"); // silent unless the person turned sound on
const rate = ref(1);
const playerError = ref<string | null>(null);
const isFull = ref(false);
const videoEl = ref<HTMLVideoElement | null>(null);
const wrapEl = ref<HTMLDivElement | null>(null);
let photoTimer: ReturnType<typeof setTimeout> | undefined;

watch(muted, (v) => {
  localStorage.setItem(MUTE_KEY, String(v));
  if (videoEl.value) videoEl.value.muted = v;
});

const clips = computed(() => props.event.media);
const current = computed(() => clips.value[clip.value] ?? null);
const kind = computed(() => (current.value ? chooseSource(current.value, wantOriginal.value) : null));
const urlFor = (m: { id: string }, k: "image" | "proxy" | "original") => (k === "proxy" ? api.proxyUrl(m.id) : api.streamUrl(m.id));
const src = computed(() => (current.value && kind.value ? urlFor(current.value, kind.value) : ""));
const canToggleSource = computed(() => current.value?.type === "VIDEO" && current.value.hasProxy);
const sourceLabel = computed(() =>
  kind.value === "image" ? "相片" : kind.value === "proxy" ? "瀏覽版 720p" : current.value?.hasProxy === false ? "原始檔（瀏覽版還在處理）" : "原始檔",
);

// ---- stars and a note on the clip being watched (several clips = each its own)
const rating = computed(() => current.value?.rating ?? null);
const note = ref("");
watch(() => current.value?.id, () => (note.value = current.value?.note ?? ""), { immediate: true });

/** Not through run(): a note saved on blur must not set busy and swallow the click that caused the blur. */
async function annotate(patch: { rating?: number | null; note?: string | null }, done: string) {
  const m = current.value;
  if (!m || props.readonly) return;
  error.value = null;
  try {
    await api.annotateMedia(m.id, patch);
    flash.value = done;
    emit("changed");
  } catch (e) {
    error.value = (e as Error).message;
  }
}
const setRating = (n: number | null) => annotate({ rating: n }, n ? `已評 ${n} 星` : "已取消星等");
function saveNote() {
  const text = note.value.trim();
  note.value = text;
  if (text === (current.value?.note ?? "")) return;
  void annotate({ note: text || null }, "已儲存備註");
}

// The next event's first clip, fetched in the background so that moving on starts playing at once. The server
// marks the 720p copy cacheable for exactly this; the original is too big to prefetch.
const preloadSrc = computed(() => {
  const m = props.nextEvent?.media[0];
  return m && m.type === "VIDEO" && m.hasProxy ? api.proxyUrl(m.id) : "";
});

// Switching between the small copy and the original keeps the moment you are looking at.
let resumeAt: number | null = null;
function setOriginal(on: boolean) {
  resumeAt = videoEl.value && !videoEl.value.ended ? videoEl.value.currentTime : null;
  wantOriginal.value = on;
}

/** The new <video> knows its length: apply the chosen speed and go back to where the previous source was. */
function applyRate() {
  const v = videoEl.value;
  if (!v) return;
  v.playbackRate = rate.value;
  if (resumeAt !== null) {
    v.currentTime = Math.min(resumeAt, Math.max(0, (v.duration || resumeAt) - 0.05));
    resumeAt = null;
  }
}

function onEnded() {
  // single-clip events loop by themselves (the loop attribute); several clips play one after another, then round again
  if (clips.value.length > 1) clip.value = nextClip(clip.value, clips.value.length);
}

function onVideoError() {
  if (kind.value === "proxy") {
    setOriginal(true); // the small copy would not load: try the original before giving up
    playerError.value = "瀏覽版載入失敗，改播原始檔。";
  } else playerError.value = "這支影片無法播放（可能還在上傳或檔案損毀）。可以按 > 換下一支。";
}

watch([clip, kind], () => {
  clearTimeout(photoTimer);
  if (kind.value === "image" && clips.value.length > 1) {
    photoTimer = setTimeout(() => (clip.value = nextClip(clip.value, clips.value.length)), PHOTO_MS);
  }
});

// A new event starts from its first clip with the small copy; speed and sound stay as the person set them.
watch(
  () => props.event.id,
  () => {
    clip.value = 0;
    wantOriginal.value = false;
    resumeAt = null;
    playerError.value = null;
  },
);
watch([clip, wantOriginal], () => (playerError.value = null));
watch(clip, () => (resumeAt = null)); // another clip starts from its beginning

function togglePlay() {
  const v = videoEl.value;
  if (!v) return;
  if (v.paused) void v.play().catch(() => {});
  else v.pause();
}
function stepFrame(direction: -1 | 1) {
  const v = videoEl.value;
  if (!v) return;
  v.pause();
  v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + direction * frameSeconds()));
}
function changeRate(direction: -1 | 1) {
  rate.value = stepRate(rate.value, direction);
  applyRate();
}
function setRate(r: number) {
  rate.value = r;
  applyRate();
}
/** Save the frame on screen as a PNG (the video is same-origin, so the canvas stays readable). */
function snapshot() {
  const v = videoEl.value;
  const m = current.value;
  if (!v || !m || !v.videoWidth) {
    flash.value = "這個畫面無法截圖";
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = v.videoWidth;
  canvas.height = v.videoHeight;
  canvas.getContext("2d")?.drawImage(v, 0, 0);
  canvas.toBlob((blob) => {
    if (!blob) {
      flash.value = "截圖失敗";
      return;
    }
    const name = snapshotName(m.filename, v.currentTime);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    flash.value = `已截圖：${name}`;
  }, "image/png");
}
/** A clicked button keeps focus, and then Space would press it again instead of pausing the video. */
const release = () => (document.activeElement as HTMLElement | null)?.blur?.();
function stepKey(direction: -1 | 1) {
  stepFrame(direction);
  release();
}
function clipKey(direction: -1 | 1) {
  moveClip(direction);
  release();
}
const clipsEl = ref<HTMLDivElement | null>(null);
/** Keep the playing clip's thumbnail visible in the sideways strip. */
watch(clip, () =>
  nextTick(() => {
    const box = clipsEl.value;
    const el = box?.children[clip.value] as HTMLElement | undefined;
    if (!box || !el) return;
    const left = el.offsetLeft - box.offsetLeft;
    if (left < box.scrollLeft || left + el.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollTo({ left: left - 2, behavior: "smooth" });
  }),
);
function moveClip(direction: -1 | 1) {
  const n = clips.value.length;
  if (n > 1) clip.value = direction === 1 ? nextClip(clip.value, n) : prevClip(clip.value, n);
}
function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void wrapEl.value?.requestFullscreen?.().catch(() => {});
}
const onFullscreenChange = () => (isFull.value = document.fullscreenElement === wrapEl.value);

// ---------------------------------------------------------------- fast path: one key or click per event
const AUTO_KEY = "ctm.autoAdvance";
const autoAdvance = ref(localStorage.getItem(AUTO_KEY) !== "false"); // on unless the person turned it off
watch(autoAdvance, (v) => localStorage.setItem(AUTO_KEY, String(v)));

// The key order is fixed when the panel opens. Ranking by live usage would reshuffle after every tag, and "2"
// would silently start meaning a different species mid-session. A species created meanwhile joins at the end.
const keyOrder = quickSpecies(props.species).map((s) => s.id);
const quick = computed(() => {
  const byId = new Map(props.species.map((s) => [s.id, s]));
  const ordered = keyOrder.map((id) => byId.get(id)).filter((s): s is Species => s !== undefined);
  const extra = props.species.filter((s) => !keyOrder.includes(s.id));
  return [...ordered, ...extra].slice(0, 9);
});
const tagged = computed(() => isTagged(props.event));
const hasBlank = computed(() => props.event.observations.some((o) => o.type === "blank"));
const flash = ref<string | null>(null);
let lastQuick: { observationId: string; eventId: string; label: string } | null = null;

const QUICK_TYPES = [
  { type: "blank", key: "B" },
  { type: "human", key: "H" },
  { type: "vehicle", key: "V" },
  { type: "unknown", key: "X" },
] as const;

/** A blank shot next to a recorded animal (or the reverse) contradicts itself, so the shortcut refuses. */
const quickBlocked = (type: ObservationType) => (type === "blank" ? tagged.value : type === "animal" ? hasBlank.value : false);

function quickTag(type: ObservationType, speciesId: string | null, label: string): Promise<void> {
  if (busy.value || quickBlocked(type)) return Promise.resolve();
  // A clicked button keeps the keyboard focus, and then Space would press it again instead of pausing the video.
  (document.activeElement as HTMLElement | null)?.blur?.();
  const advance = !tagged.value && autoAdvance.value; // only the FIRST tag of an event moves on; a second species stays
  const eventId = props.event.id;
  return run(async () => {
    const o = await api.addObservation(eventId, type === "animal" ? { type, speciesId, count: 1 } : { type });
    lastQuick = { observationId: o.id, eventId, label };
    flash.value = `已標記：${label}（按 Z 復原）`;
    emit("changed", { advance });
  });
}
const quickSpeciesTag = (s: Species) => quickTag("animal", s.id, s.commonName);
const quickTypeTag = (type: ObservationType) => quickTag(type, null, OBS_TYPE_LABEL[type] ?? type);

// ---- key video: a person decides whether the originals get a second copy; a rare species only suggests it
const rareHere = computed(() => rareSpeciesOn(props.event, props.species));
const backedUpCount = computed(() => props.event.media.filter((m) => m.backedUp).length);
const suggestBackup = computed(() => rareHere.value.length > 0 && !props.event.keepBackup);
function toggleKeep(): Promise<void> {
  if (busy.value || props.readonly) return Promise.resolve();
  (document.activeElement as HTMLElement | null)?.blur?.();
  const eventId = props.event.id;
  const keep = !props.event.keepBackup;
  return run(async () => {
    await api.setKeepBackup(eventId, keep);
    flash.value = keep ? "已標記為需備份" : "已取消備份標記";
    emit("changed");
  });
}

function undo(): Promise<void> {
  const last = lastQuick;
  if (!last || busy.value) return Promise.resolve();
  lastQuick = null;
  return run(async () => {
    await api.deleteObservation(last.observationId);
    flash.value = `已復原：${last.label}`;
    emit("changed", { goto: last.eventId });
  });
}

function onKey(e: KeyboardEvent) {
  if (document.querySelector("dialog[open]")) return; // the video dialog has its own keys
  const t = e.target as HTMLElement | null;
  const cmd = keyCommand({
    key: e.key,
    code: e.code,
    shiftKey: e.shiftKey,
    ctrlKey: e.ctrlKey,
    altKey: e.altKey,
    metaKey: e.metaKey,
    targetTag: t?.tagName,
    editable: t?.isContentEditable,
  });
  if (!cmd) return;
  if (props.readonly && (cmd.kind === "species" || cmd.kind === "type" || cmd.kind === "undo" || cmd.kind === "keep" || cmd.kind === "stars")) return;
  switch (cmd.kind) {
    case "species": {
      const s = quick.value[cmd.index];
      if (!s) return;
      e.preventDefault();
      void quickSpeciesTag(s);
      return;
    }
    case "type":
      e.preventDefault();
      void quickTypeTag(cmd.type);
      return;
    case "next":
    case "prev":
      e.preventDefault();
      emit("go", cmd.kind);
      return;
    case "undo":
      e.preventDefault();
      void undo();
      return;
    case "stars":
      e.preventDefault();
      void setRating(rating.value === cmd.stars ? null : cmd.stars);
      return;
    case "keep":
      e.preventDefault();
      void toggleKeep();
      return;
    case "close":
      if (!document.fullscreenElement) emit("close"); // Esc leaves fullscreen first
      return;
    case "play":
      e.preventDefault(); // otherwise Space scrolls the page
      togglePlay();
      return;
    case "step":
      e.preventDefault();
      stepFrame(cmd.direction);
      return;
    case "rate":
      e.preventDefault();
      changeRate(cmd.direction);
      return;
    case "fullscreen":
      e.preventDefault();
      toggleFullscreen();
      return;
    case "original":
      if (canToggleSource.value) setOriginal(!wantOriginal.value);
      return;
    case "mute":
      muted.value = !muted.value;
      return;
    case "snapshot":
      e.preventDefault();
      snapshot();
      return;
    case "clip":
      moveClip(cmd.direction);
      return;
  }
}
onMounted(() => {
  window.addEventListener("keydown", onKey);
  document.addEventListener("fullscreenchange", onFullscreenChange);
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  clearTimeout(photoTimer);
});
// One panel instance serves every event (no :key in the parent), so the last quick tag can still be undone after
// moving on and its confirmation stays visible. Only what belongs to the previous event resets.
watch(
  () => props.event.id,
  () => {
    startAdd();
    confirmDelete.value = null;
  },
);

// ---------------------------------------------------------------- full form (several species, age, sex, notes…)
function save() {
  return run(async () => {
    const advance = !tagged.value && autoAdvance.value && !editingId.value;
    let speciesId: string | null = null;
    if (isAnimal.value) {
      if (form.speciesId === NEW) {
        speciesId = (await api.addSpecies(props.projectId, form.newCommonName.trim(), form.newScientificName.trim())).id;
      } else speciesId = form.speciesId;
    }
    const body = {
      type: form.type,
      speciesId,
      count: isAnimal.value ? (form.count ?? 1) : null,
      lifeStage: (isAnimal.value && form.lifeStage ? form.lifeStage : null) as Observation["lifeStage"],
      sex: (isAnimal.value && form.sex ? form.sex : null) as Observation["sex"],
      behavior: isAnimal.value ? form.behavior.trim() || null : null,
      comments: form.comments.trim() || null,
    };
    if (editingId.value) await api.updateObservation(editingId.value, body);
    else await api.addObservation(props.event.id, body);
    flash.value = null;
    startAdd();
    emit("changed", { advance });
  });
}

const remove = (o: Observation) =>
  run(async () => {
    confirmDelete.value = null;
    await api.deleteObservation(o.id);
    if (editingId.value === o.id) startAdd();
    emit("changed");
  });
</script>

<template>
  <section class="panel" aria-label="標記事件">
    <header>
      <div class="nav">
        <button type="button" @click="emit('go', 'prev')">← 上一個</button>
        <button type="button" title="略過這個，到下一個還沒標記的事件" @click="emit('go', 'next')">下一個未標記 →</button>
        <label v-if="!readonly" class="auto" title="標完第一個標記後，自動跳到下一個未標記的事件">
          <input v-model="autoAdvance" type="checkbox" />
          標完自動跳下一個
        </label>
      </div>
      <button class="link" @click="emit('close')">關閉</button>
    </header>
    <p class="muted when">
      {{ formatInstant(event.startAt, tz) }} ～ {{ formatInstant(event.endAt, tz) }}（{{ tz }}）· {{ event.media.length }} 個檔案
      <span v-if="event.media[0]?.durationSec"> · 首支 {{ formatDuration(event.media[0].durationSec) }}</span>
    </p>

    <div class="layout">
      <!-- ============================================== left: watch -->
      <div class="watch">
        <div ref="wrapEl" class="player" :class="{ full: isFull }">
          <div class="stage">
            <video
              v-if="kind && kind !== 'image'"
              :key="src"
              ref="videoEl"
              :src="src"
              :muted="muted"
              :loop="clips.length === 1"
              autoplay
              playsinline
              preload="auto"
              @click="togglePlay"
              @dblclick="toggleFullscreen"
              @ended="onEnded"
              @error="onVideoError"
              @loadedmetadata="applyRate"
            />
            <img v-else-if="kind === 'image'" :key="src" :src="src" :alt="current?.filename" />
            <p v-else class="none">這個事件沒有檔案可以播放。</p>
          </div>
          <PlayerControls
            v-if="kind && kind !== 'image'"
            v-model:muted="muted"
            :video="videoEl"
            :rate="rate"
            :is-full="isFull"
            :can-toggle-source="!!canToggleSource"
            :want-original="wantOriginal"
            :source-label="sourceLabel"
            @rate="setRate"
            @original="setOriginal"
            @fullscreen="toggleFullscreen"
            @snapshot="snapshot"
          />

          <div class="caption" aria-live="off">
            <span v-if="current">{{ clipLabel(clip, clips.length) }} · {{ current.filename }} · {{ sourceLabel }}</span>
            <span v-if="playerError" class="warn">{{ playerError }}</span>
            <span v-else-if="flash" class="done">{{ flash }}</span>
          </div>
          <!-- only visible in fullscreen, where the buttons beside the player are out of sight -->
          <div class="legend" aria-hidden="true">
            <span v-for="(s, i) in quick" :key="s.id"><kbd>{{ i + 1 }}</kbd>{{ s.commonName }}</span>
            <span v-for="t in QUICK_TYPES" :key="t.type"><kbd>{{ t.key }}</kbd>{{ OBS_TYPE_LABEL[t.type] }}</span>
            <span><kbd>Z</kbd>復原</span>
            <span><kbd>K</kbd>{{ event.keepBackup ? "取消備份" : "標為需備份" }}</span>
            <span><kbd>N</kbd>下一個</span>
          </div>
        </div>
        <div v-if="kind && kind !== 'image'" class="framehint muted small">
          <div>
            <button type="button" class="keycap punct" title="上一格（,）" @click="stepKey(-1)"><span>,</span></button>
            <span>上一格</span>
          </div>
          <div>
            <button type="button" class="keycap punct" title="下一格（.）" @click="stepKey(1)"><span>.</span></button>
            <span>下一格</span>
          </div>
          <span class="grow" />
          <template v-if="clips.length > 1">
            <div>
              <button type="button" class="keycap" title="上一支影片（<）" @click="clipKey(-1)">&lt;</button>
              <span>上一支</span>
            </div>
            <div>
              <button type="button" class="keycap" title="下一支影片（>、C）" @click="clipKey(1)">&gt;</button>
              <span>下一支</span>
            </div>
          </template>
        </div>


        <div v-if="clips.length > 1" ref="clipsEl" class="clips" role="group" aria-label="這個事件的檔案">
          <button
            v-for="(m, i) in clips"
            :key="m.id"
            type="button"
            class="clipbtn"
            :class="{ on: i === clip }"
            :aria-pressed="i === clip"
            :aria-label="`第 ${i + 1} 支：${m.filename}`"
            @click="clip = i"
          >
            <img v-if="m.hasThumb" :src="api.thumbUrl(m.id)" :alt="m.filename" width="112" height="63" />
            <span v-else class="ph" />
            <span class="num" aria-hidden="true">{{ i + 1 }}</span>
          </button>
        </div>

        <section class="done" aria-label="已有的標記">
          <h3>已標記 <span class="muted small">{{ event.observations.length }} 筆</span></h3>
          <ul v-if="event.observations.length" class="list">
            <li v-for="o in event.observations" :key="o.id" :class="{ editing: o.id === editingId }">
              <div>
                <strong>{{ describeObservation(o) }}</strong>
                <span v-if="o.scientificName" class="muted"> · <i>{{ o.scientificName }}</i></span>
                <div v-if="o.behavior || o.comments" class="muted small">{{ [o.behavior, o.comments].filter(Boolean).join(" · ") }}</div>
                <div v-if="o.taggedBy" class="muted small">標記者：{{ o.taggedBy }}</div>
              </div>
              <div v-if="!readonly" class="end">
                <template v-if="confirmDelete === o.id">
                  <button class="danger" :disabled="busy" @click="remove(o)">確定刪除</button>
                  <button class="link" @click="confirmDelete = null">取消</button>
                </template>
                <template v-else>
                  <button class="link" :disabled="busy" @click="startEdit(o)">編輯</button>
                  <button class="link" :disabled="busy" @click="confirmDelete = o.id">刪除</button>
                </template>
              </div>
            </li>
          </ul>
          <p v-else class="muted small">還沒有標記。</p>
          <p v-if="readonly" class="muted small">{{ locked ? "這個批次已歸檔，只能查看；要修改請先解鎖。" : "你是檢視者，只能查看，不能標記。" }}</p>
        </section>
      </div>

      <!-- ============================================== right: tag -->
      <!-- Order matters: the form sits right under the nav and nothing above it changes height, so the tag input
           never moves. Whatever grows (quick buttons, the list of tags) is below it. -->
      <div class="tagging">
        <form v-if="!readonly" ref="formEl" class="card" aria-label="新增標記" @submit.prevent="save">
          <h3>{{ editingId ? "編輯標記" : "標記" }}</h3>
          <div class="top">
            <label class="type">
              類型
              <select v-model="form.type">
                <option v-for="t in TYPES" :key="t" :value="t">{{ OBS_TYPE_LABEL[t] }}</option>
              </select>
            </label>
            <div v-if="isAnimal" class="species-field">
              <label for="species-pick">物種</label>
              <SpeciesCombobox
                id="species-pick"
                v-model="form.speciesId"
                :species="species"
                :project-id="projectId"
                :manual-value="NEW"
                @created="emit('changed')"
                @manual="(text) => (form.newCommonName = text)"
                @picked="focusSave"
              />
            </div>
          </div>

          <div v-if="isAnimal && form.speciesId === NEW" class="top">
            <label class="grow">
              中文名稱
              <input v-model="form.newCommonName" type="text" maxlength="100" required placeholder="例如：山羌" />
            </label>
            <label class="grow">
              學名
              <input v-model="form.newScientificName" type="text" maxlength="200" placeholder="匯出時需要" />
            </label>
          </div>

          <div v-if="isAnimal" class="three">
            <label>
              數量
              <input v-model.number="form.count" type="number" min="1" max="9999" step="1" />
            </label>
            <label>
              年齡階段
              <select v-model="form.lifeStage">
                <option value="">未記錄</option>
                <option v-for="(label, k) in LIFE_STAGE_LABEL" :key="k" :value="k">{{ label }}</option>
              </select>
            </label>
            <label>
              性別
              <select v-model="form.sex">
                <option value="">未記錄</option>
                <option v-for="(label, k) in SEX_LABEL" :key="k" :value="k">{{ label }}</option>
              </select>
            </label>
          </div>

          <details class="more" :open="!!(form.behavior || form.comments)">
            <summary>行為、這筆標記的備註</summary>
            <div class="top">
              <label v-if="isAnimal" class="grow">
                行為
                <input v-model="form.behavior" type="text" maxlength="200" placeholder="例如：覓食、行走" />
              </label>
              <label class="grow">
                備註
                <input v-model="form.comments" type="text" maxlength="1000" />
              </label>
            </div>
          </details>

          <p v-if="error" class="err" role="alert">{{ error }}</p>
          <div class="actions">
            <button ref="saveBtn" class="primary" type="submit" :disabled="busy || !canSave">{{ editingId ? "儲存變更" : "加入標記" }}</button>
            <button v-if="editingId" type="button" @click="startAdd">取消編輯</button>
          </div>
        </form>

        <section v-if="!readonly" class="card quick" aria-label="快速標記">
          <h3 title="按一下，或按鍵盤上的鍵。數量記 1；要改年齡、性別、數量請用上方表單。">快速標記</h3>
          <div class="grid">
            <button
              v-for="(s, i) in quick"
              :key="s.id"
              type="button"
              :disabled="busy || hasBlank"
              :title="hasBlank ? '這個事件已標為空拍' : s.commonName"
              @click="quickSpeciesTag(s)"
            >
              <kbd>{{ i + 1 }}</kbd><span class="lbl">{{ s.commonName }}</span>
            </button>
          </div>
          <p v-if="!quick.length" class="muted small">還沒有物種，用上方表單新增第一個後這裡就會出現按鈕。</p>
          <div class="grid types">
            <button
              v-for="t in QUICK_TYPES"
              :key="t.type"
              type="button"
              :disabled="busy || quickBlocked(t.type)"
              :title="t.type === 'blank' && tagged ? '這個事件已有標記' : ''"
              @click="quickTypeTag(t.type)"
            >
              <kbd>{{ t.key }}</kbd><span class="lbl">{{ OBS_TYPE_LABEL[t.type] }}</span>
            </button>
            <button type="button" :disabled="busy" title="復原剛剛的快速標記" @click="undo()"><kbd>Z</kbd><span class="lbl">復原</span></button>
          </div>
        </section>

        <section class="card annotate" aria-label="影片星等與備註">
          <h3>
            這支影片
            <span v-if="clips.length > 1" class="muted small">（{{ clipLabel(clip, clips.length) }}）</span>
          </h3>
          <div class="stars-row">
            <StarRating :model-value="rating" :readonly="readonly" :disabled="!current" @update:model-value="setRating" />
            <span class="muted small">{{ rating ? `${rating} 星` : "未評星" }}<template v-if="!readonly"> · Shift+1～5</template></span>
          </div>
          <label v-if="!readonly" class="note">
            <span class="sr">影片備註</span>
            <input
              v-model="note"
              type="text"
              maxlength="1000"
              :disabled="!current"
              placeholder="備註（可在搜尋頁用文字查詢）"
              @change="saveNote"
            />
          </label>
          <p v-else-if="current?.note" class="small">{{ current.note }}</p>
        </section>

        <section class="keep" :class="{ on: event.keepBackup, hint: suggestBackup }" aria-label="影片備份">
          <div class="keep-row">
            <button
              v-if="!readonly"
              type="button"
              :class="{ primary: suggestBackup }"
              :aria-pressed="event.keepBackup"
              :disabled="busy"
              title="標記後，用 backup-videos 指令把原始檔複製到備份資料夾（K）"
              @click="toggleKeep"
            >
              <kbd>K</kbd> {{ event.keepBackup ? "已標為需備份" : "標為需備份" }}
            </button>
            <span v-else-if="event.keepBackup" class="muted small">已標為需備份</span>
            <span v-if="suggestBackup" class="hint-text" role="status">有稀有物種（{{ rareHere.join("、") }}），建議備份</span>
            <span v-else-if="event.keepBackup" class="muted small">
              {{ backedUpCount === event.media.length ? "原始檔已全部備份" : `已備份 ${backedUpCount} / ${event.media.length}（執行 backup-videos 後複製）` }}
            </span>
          </div>
        </section>

        <details class="keys-help">
          <summary>快捷鍵</summary>
          <ul class="keylist">
            <li class="group">標記</li>
            <li><span class="caps"><kbd class="wide">1~9</kbd></span><span>物種（依按鈕順序）</span></li>
            <li><span class="caps"><kbd>B</kbd><kbd>H</kbd><kbd>V</kbd><kbd>X</kbd></span><span>空拍／人／車／不明</span></li>
            <li><span class="caps"><kbd class="wide">Shift+1~5</kbd></span><span>影片星等</span></li>
            <li><span class="caps"><kbd>Z</kbd></span><span>復原剛剛的快速標記</span></li>
            <li><span class="caps"><kbd>K</kbd></span><span>標為需備份</span></li>
            <li class="group">事件</li>
            <li><span class="caps"><kbd>←</kbd><kbd>→</kbd><kbd>P</kbd><kbd>N</kbd></span><span>上一個／下一個未標記</span></li>
            <li><span class="caps"><kbd class="wide">Esc</kbd></span><span>關閉</span></li>
            <li class="group">影片</li>
            <li><span class="caps"><kbd class="wide">Space</kbd></span><span>播放／暫停</span></li>
            <li><span class="caps"><kbd>,</kbd><kbd>.</kbd></span><span>上一格／下一格（截圖前對準畫面）</span></li>
            <li><span class="caps"><kbd>[</kbd><kbd>]</kbd></span><span>播放速度</span></li>
            <li><span class="caps"><kbd><</kbd><kbd>></kbd><kbd>C</kbd></span><span>上一支／下一支影片</span></li>
            <li><span class="caps"><kbd>M</kbd></span><span>靜音</span></li>
            <li><span class="caps"><kbd>O</kbd></span><span>瀏覽版／原始檔</span></li>
            <li><span class="caps"><kbd>F</kbd></span><span>全螢幕</span></li>
            <li><span class="caps"><kbd>S</kbd></span><span>截圖（存成 PNG）</span></li>
          </ul>
          <p class="muted small">在輸入框打字時快捷鍵不會作用。</p>
        </details>
      </div>
    </div>

    <!-- fetched in the background for the next event; never shown -->
    <video v-if="preloadSrc" :key="preloadSrc" :src="preloadSrc" preload="auto" muted class="preload" aria-hidden="true" tabindex="-1" />
  </section>
</template>

<style scoped>
/* No frame: the opened event is the page itself, not a box on it. */
.panel {
  container-type: inline-size; /* the layout follows the panel's own width, not the window's */
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
h2,
h3 {
  margin: 0;
  font-size: 1.05rem;
}
h3 {
  font-size: 0.95rem;
  margin-bottom: 10px;
}
.when {
  margin: 6px 0 12px;
}
.layout {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}
@container (max-width: 760px) {
  .layout {
    grid-template-columns: 1fr;
  }
}
.watch {
  position: sticky;
  top: 8px; /* the player stays in view while the form on the right scrolls */
}
@container (max-width: 760px) {
  .watch {
    position: static;
  }
}
.player {
  position: relative;
  background: #000;
  border-radius: 6px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.player video,
.player img {
  flex: 1;
  min-height: 0;
  width: 100%;
  object-fit: contain;
  background: #000;
}
.none {
  margin: auto;
  color: #bbb;
}
.caption {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  padding: 4px 10px;
  background: linear-gradient(rgb(0 0 0 / 0.65), transparent);
  color: #eee;
  font-size: 0.8rem;
  pointer-events: none;
}
.caption .warn {
  color: #ffd27a;
}
.caption .done {
  color: #9be3b4;
}
.legend {
  display: none;
}
.player.full {
  aspect-ratio: auto;
}
.player.full .legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  padding: 8px 14px;
  background: rgb(0 0 0 / 0.75);
  color: #eee;
  font-size: 1rem;
}
.player.full .legend kbd {
  color: #ccc;
  border-color: #666;
}
.framehint {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin: 6px 0 8px;

  > div {
    display: flex;
    align-items: center;
    gap: 4px;
  }
}
/* "," and "." are tiny glyphs: give them a bigger, bolder key cap so they can be told apart */
.framehint .keycap {
  font-size: 0.8rem;
  font-weight: 700;
}
.framehint .grow {
  flex: 1;
}
/* , and . sit on the baseline: lift the glyph so it looks centred in the cap */
.framehint .keycap.punct span {
  display: block;
  font-size: 1.3em;
  transform: translateY(-0.28em);
}
.stage {
  position: relative;
  flex: 1;
  min-height: 0;
  aspect-ratio: 16 / 9;
  display: flex;
}
.player.full .stage {
  aspect-ratio: auto;
}
.stage video {
  cursor: pointer;
}
/* one row of thumbnails that scrolls sideways and snaps to each thumbnail */
.clips {
  display: flex;
  flex-wrap: nowrap;
  gap: 8px;
  align-items: center;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x mandatory;
  scroll-padding-inline: 2px;
  padding: 2px 2px 6px;
}
.clipbtn {
  position: relative;
  flex: none;
  scroll-snap-align: start;
  padding: 0;
  border: 2px solid var(--line);
  border-radius: 4px;
  overflow: hidden;
  background: #000;
  width: 112px;
  height: 63px;
  line-height: 0;
}
.clipbtn.on {
  border-color: var(--accent);
}
/* the clip number: a small dark square with light text in the bottom-left corner */
.clipbtn .num {
  position: absolute;
  left: 0;
  bottom: 0;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  display: grid;
  place-items: center;
  background: rgb(0 0 0 / 0.78);
  color: #eee;
  font-size: 0.7rem;
  font-weight: 600;
  line-height: 1;
  border-top-right-radius: 4px;
}
.clipbtn.on .num {
  background: var(--accent);
  color: var(--accent-text);
}
.clipbtn img {
  width: 112px;
  height: 63px;
  object-fit: cover;
  display: block;
}
.ph {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  color: var(--muted);
  font-size: 0.9rem;
}
.preload {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
.nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.auto {
  flex-direction: row;
  align-items: center;
  gap: 6px;
  margin-left: 8px;
  white-space: nowrap;
}
.card {
  border-top: 1px solid var(--line);
  padding: 10px 0 12px;
}
.card h3 {
  margin-bottom: 8px;
}
.top {
  display: flex;
  gap: 10px;
  margin-bottom: 10px;
  align-items: flex-start;
}
.top .type {
  flex: 0 0 7.5rem;
}
.top .grow {
  flex: 1 1 0;
  min-width: 0;
}
.three {
  display: grid;
  grid-template-columns: 5.5rem 1fr 1fr;
  gap: 10px;
  margin-bottom: 10px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.85rem;
  min-width: 0;
}
label input,
label select {
  width: 100%;
}
.species-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1 1 0;
  min-width: 0;
  font-size: 0.85rem;
}
.more {
  margin-bottom: 10px;
}
.more summary,
.keys-help summary {
  cursor: pointer;
  font-size: 0.85rem;
  color: var(--muted);
  margin-bottom: 8px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.err {
  color: var(--danger);
  margin: 0 0 8px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr));
  gap: 6px;
  margin-bottom: 6px;
}
.grid.types {
  grid-template-columns: repeat(5, minmax(0, 1fr));
}
.grid button {
  display: flex;
  align-items: center;
  min-width: 0;
  padding-left: 6px;
  padding-right: 6px;
}
.grid .lbl {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.stars-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 6px;
}
.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.keep {
  border-top: 1px solid var(--line);
  padding: 10px 0;
}
.keep.hint .hint-text {
  font-weight: 600;
  color: var(--suspect);
}
.keep-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  align-items: center;
}
.keep.on .keep-row button {
  border-color: var(--accent);
}
.done {
  border-top: 1px solid var(--line);
  margin-top: 16px; /* breathing room under the player / thumbnail strip */
  padding: 14px 0 10px;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
}
.list li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--line);
}
.list li:last-child {
  border-bottom: none;
}
.list li.editing {
  background: var(--corrected-bg);
}
.small {
  font-size: 0.8rem;
}
.end {
  white-space: nowrap;
}
.keys-help {
  border-top: 1px solid var(--line);
  padding-top: 8px;
}
/* shortcut list (the collapsed help at the bottom) */
.keylist {
  list-style: none;
  margin: 0 0 8px;
  padding: 0;
  font-size: 0.85rem;
  color: var(--muted);
}
.keylist li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 2px 0;
}
.keylist .group {
  margin-top: 8px;
  font-weight: 600;
  color: var(--text);
}
.keylist .caps {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  width: 9.5em;
}
kbd.wide {
  width: auto;
  padding: 0 0.6em;
}
/* Key caps after helplogger.blogspot.com: a 1px border plus two stacked shadow rings that read as the thickness of a
   key (the original greys are mixed from the theme colours so it also works in dark mode). Kept square, glyph centred. */
kbd,
.keycap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.7em;
  height: 1.7em;
  padding: 0;
  margin: 1px 5px 4px 2px;
  vertical-align: middle;
  font: inherit;
  font-size: 0.8em;
  line-height: 1;
  color: var(--text);
  background: transparent;
  border: 1px solid gray;
  border-radius: 3px;
  box-shadow:
    1px 0 1px 0 color-mix(in srgb, var(--text) 35%, transparent),
    0 2px 0 2px color-mix(in srgb, var(--text) 22%, var(--surface)),
    0 2px 0 3px color-mix(in srgb, var(--text) 50%, var(--surface));
}
/* the clickable key caps (buttons) look like kbd and sink a little when pressed */
button.keycap {
  cursor: pointer;
  font-family: inherit;
}
button.keycap:hover:not(:disabled) {
  border-color: var(--accent);
}
button.keycap:active:not(:disabled) {
  transform: translateY(1px);
  box-shadow: 0 1px 0 2px color-mix(in srgb, var(--text) 22%, var(--surface)), 0 1px 0 3px color-mix(in srgb, var(--text) 50%, var(--surface));
}
</style>
