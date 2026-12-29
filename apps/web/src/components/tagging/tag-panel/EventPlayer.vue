<script setup lang="ts">
// The inline player of the tagging panel: the video (or photo), its control bar, the strip of clips of the event and
// the background fetch of the next event's first clip. The parent drives it from the keyboard through the exposed methods.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api, type EventRow } from "@/api";
import { OBS_TYPE_LABEL } from "@/lib/format";
import { chooseSource, clipLabel, estimateFps, nextClip, prevClip, snapshotName, stepRate, stepTime } from "@/lib/tagging/player";
import { QUICK_TYPES } from "@/lib/tagging/tagging";
import StarIcon from "@/components/shared/StarIcon.vue";
import PlayerControls from "./PlayerControls.vue";

const props = defineProps<{
  event: EventRow;
  /** The event the panel will move to after this one: its first clip is fetched in the background. */
  nextEvent?: EventRow | null;
  /** The parent moves between files itself (previous / next in a list): the buttons ask it through `move`. */
  external?: boolean;
  /** On a wide panel, list the clips in a column beside the player (shown even for one, so the player keeps its size). */
  sideList?: boolean;
}>();
const emit = defineEmits<{ move: [direction: -1 | 1] }>();
/** The index of the clip on screen. */
const clip = defineModel<number>("clip", { default: 0 });

const PHOTO_MS = 2500; // a photo in a multi-clip event stays this long before the next clip
const MUTE_KEY = "ctm.playerMuted";
/** Screenshot mode: the video is paused and the control bar offers frame stepping and saving instead of playback. */
const snapMode = ref(false);
/** Measured frame rate of the clip on screen (null until measured: 25 fps is assumed meanwhile). */
const fps = ref<number | null>(null);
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
    snapMode.value = false;
  },
);
watch(src, () => (fps.value = null)); // a different file may have another frame rate
watch([clip, wantOriginal], () => (playerError.value = null));
watch(clip, () => (resumeAt = null)); // another clip starts from its beginning
watch(clip, () => (snapMode.value = false)); // moving to another clip leaves screenshot mode: the new one plays

function togglePlay() {
  const v = videoEl.value;
  if (!v || snapMode.value) return; // paused on purpose while taking screenshots
  if (v.paused) void v.play().catch(() => {});
  else v.pause();
}
/** A floating tool is open over the video: pause it, and let it carry on afterwards if it was playing. */
let heldPlaying = false;
function hold() {
  const v = videoEl.value;
  heldPlaying = !!v && !v.paused && !v.ended && !snapMode.value;
  if (heldPlaying) v!.pause();
}
function release() {
  if (!heldPlaying) return;
  heldPlaying = false;
  void videoEl.value?.play().catch(() => {});
}
function stepFrame(direction: -1 | 1) {
  const v = videoEl.value;
  if (!v) return;
  v.pause();
  v.currentTime = stepTime(v.currentTime, direction, fps.value ?? 25, v.duration || Infinity);
}
/** Frame rate from the gaps between presented frames while the clip plays (needs requestVideoFrameCallback). */
function probeFps(v: HTMLVideoElement) {
  if (typeof v.requestVideoFrameCallback !== "function") return;
  const gaps: number[] = [];
  let last: number | null = null;
  const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
    if (videoEl.value !== v) return; // another clip replaced this element
    if (last !== null) gaps.push(meta.mediaTime - last);
    last = meta.mediaTime;
    if (gaps.length < 12) v.requestVideoFrameCallback(onFrame);
    else fps.value = estimateFps(gaps) ?? fps.value;
  };
  v.requestVideoFrameCallback(onFrame);
}
function onMeta() {
  applyRate();
  const v = videoEl.value;
  if (!v) return;
  if (snapMode.value) v.pause();
  else probeFps(v);
}
function onVideoClick() {
  if (!snapMode.value) togglePlay();
}
function setSnapMode(on: boolean) {
  if (on && !videoEl.value) return;
  snapMode.value = on;
  if (on) {
    videoEl.value?.pause();
  }
}
function changeRate(direction: -1 | 1) {
  rate.value = stepRate(rate.value, direction);
  applyRate();
}
function setRate(r: number) {
  rate.value = r;
  applyRate();
}
/**
 * Save the frame on screen as a PNG. The canvas stays readable because every <video> here asks for CORS
 * (crossorigin="anonymous"): the 720p copy may be redirected to R2, whose bucket has to allow this origin.
 */
function saveSnapshot() {
  const v = videoEl.value;
  const m = current.value;
  if (!v || !m || !v.videoWidth) {
    playerError.value = "這個畫面無法截圖";
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = v.videoWidth;
  canvas.height = v.videoHeight;
  canvas.getContext("2d")?.drawImage(v, 0, 0);
  canvas.toBlob((blob) => {
    if (!blob) {
      playerError.value = "截圖失敗";
      return;
    }
    const name = snapshotName(m.filename, v.currentTime);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}
const clipsEl = ref<HTMLDivElement | null>(null);
/** Keep the playing clip's thumbnail visible in the list, whether it runs sideways or down. */
watch(clip, () =>
  nextTick(() => {
    const box = clipsEl.value;
    const el = box?.children[clip.value] as HTMLElement | undefined;
    if (!box || !el) return;
    const left = el.offsetLeft - box.offsetLeft;
    const top = el.offsetTop - box.offsetTop;
    if (left < box.scrollLeft || left + el.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollTo({ left: left - 2, behavior: "smooth" });
    if (top < box.scrollTop || top + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTo({ top: top - 2, behavior: "smooth" });
  }),
);
function moveClip(direction: -1 | 1) {
  if (props.external) return emit("move", direction);
  const n = clips.value.length;
  if (n > 1) clip.value = direction === 1 ? nextClip(clip.value, n) : prevClip(clip.value, n);
}
function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void wrapEl.value?.requestFullscreen?.().catch(() => {});
}
const onFullscreenChange = () => (isFull.value = document.fullscreenElement === wrapEl.value);

onMounted(() => document.addEventListener("fullscreenchange", onFullscreenChange));
onBeforeUnmount(() => {
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  clearTimeout(photoTimer);
});

// What the keyboard shortcuts of the panel call. The `try…`/`exit…` ones say whether they did anything, so the caller
// knows whether to swallow the key.
function exitSnap() {
  if (!snapMode.value) return false;
  setSnapMode(false);
  return true;
}
function trySaveSnapshot() {
  if (!snapMode.value) return false;
  saveSnapshot();
  return true;
}
function toggleOriginal() {
  if (canToggleSource.value) setOriginal(!wantOriginal.value);
}
defineExpose({
  togglePlay,
  hold,
  release,
  stepFrame,
  changeRate,
  toggleFullscreen,
  toggleSnap: () => setSnapMode(!snapMode.value),
  exitSnap,
  trySaveSnapshot,
  toggleOriginal,
  toggleMute: () => (muted.value = !muted.value),
  moveClip,
});
</script>

<template lang="pug">
  div(:class="{ side: sideList }")
    .pin
      slot(name="head")
      .player(ref="wrapEl" :class="{ full: isFull }")
        .stage
          video(
            v-if="kind && kind !== 'image'"
            :key="`video-${src}`"
            ref="videoEl"
            :src="src"
            crossorigin="anonymous"
            :muted="muted"
            :loop="clips.length === 1"
            :autoplay="!snapMode"
            playsinline
            preload="auto"
            @click="onVideoClick"
            @dblclick="toggleFullscreen"
            @ended="onEnded"
            @error="onVideoError"
            @loadedmetadata="onMeta"
          )
          img(v-else-if="kind === 'image'" :key="`image-${src}`" :src="src" :alt="current?.filename")
          p.none(v-else) 這個事件沒有檔案可以播放。
          //- floating tools of the parent (stars, note, backup) sit on the video
          slot(name="overlay")
        PlayerControls(
          v-if="kind && kind !== 'image'"
          v-model:muted="muted"
          :video="videoEl"
          :rate="rate"
          :is-full="isFull"
          :can-toggle-source="!!canToggleSource"
          :want-original="wantOriginal"
          :source-label="sourceLabel"
          :snap-mode="snapMode"
          :can-clip="external || clips.length > 1"
          @rate="setRate"
          @original="setOriginal"
          @fullscreen="toggleFullscreen"
          @snap-mode="setSnapMode"
          @save="saveSnapshot"
          @step="stepFrame"
          @clip="moveClip"
        )
        .caption(aria-live="off")
          span(v-if="current") {{ clipLabel(clip, clips.length) }} · {{ current.filename }} · {{ sourceLabel }}
          span.warn(v-if="playerError") {{ playerError }}
        //- only visible in fullscreen, where the buttons beside the player are out of sight
        .legend(aria-hidden="true")
          span(v-for="t in QUICK_TYPES" :key="t.type")
            kbd {{ t.key }}
            | {{ OBS_TYPE_LABEL[t.type] }}
          span
            kbd Z
            | 復原
          span
            kbd K
            | {{ event.keepBackup ? "取消備份" : "標為需備份" }}
          span
            kbd N
            | 下一個
    .clips(v-if="clips.length > 1 || sideList" ref="clipsEl" :class="{ single: clips.length < 2 }" role="group" aria-label="這個事件的檔案")
      button.clipbtn(
        v-for="(m, i) in clips"
        :key="m.id"
        type="button"
        :class="{ on: i === clip }"
        :aria-pressed="i === clip"
        :aria-label="`第 ${i + 1} 支：${m.filename}`"
        @click="clip = i"
      )
        img(v-if="m.hasThumb" :src="api.thumbUrl(m.id)" :alt="m.filename" width="112" height="63")
        span.ph(v-else)
        span.num(aria-hidden="true") {{ i + 1 }}
        //- rating: a star with the number on top, bottom-right; nothing when the clip is unrated
        span.stars-badge(v-if="m.rating" :title="`${m.rating} 星`" aria-hidden="true")
          StarIcon
          span {{ m.rating }}
    //- fetched in the background for the next event; never shown
    video.preload(
      v-if="preloadSrc"
      :key="preloadSrc"
      :src="preloadSrc"
      crossorigin="anonymous"
      preload="auto"
      muted
      aria-hidden="true"
      tabindex="-1"
    )
</template>

<style scoped>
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
  font-size: 0.9rem;
  pointer-events: none;
}
.caption .warn {
  color: #ffd27a;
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
/* one file: nothing to choose in the sideways strip */
.clips.single {
  display: none;
}
/* wide panel (the same breakpoint as TagPanel): the list is a column beside the player, as tall as the player */
@container (min-width: 761px) {
  .side {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 132px;
    gap: 8px;
  }
  .side .clips {
    display: flex;
    flex-direction: column;
    height: 0;
    min-height: 100%; /* takes the player's height without adding to it, and scrolls inside */
    overflow: hidden auto;
    overscroll-behavior-y: contain;
    scroll-snap-type: y mandatory;
  }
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
  font-size: 0.9rem;
  font-weight: 600;
  line-height: 1;
  border-top-right-radius: 4px;
}
.clipbtn.on .num {
  background: var(--accent);
  color: var(--accent-text);
}
.stars-badge {
  position: absolute;
  right: -3px;
  bottom: -3px;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  line-height: 1;
}
.stars-badge .star-icon {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: var(--star);
  filter: drop-shadow(0 0 1px rgb(0 0 0 / 0.7)); /* keeps it readable on a bright thumbnail without an outline */
}
.stars-badge span {
  position: relative;
  margin-top: 2px; /* the star's visual centre sits a little below the box centre */
  color: #1a1200;
  font-size: 0.9rem;
  font-weight: 700;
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
  font-size: 1rem;
}
.preload {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
</style>
