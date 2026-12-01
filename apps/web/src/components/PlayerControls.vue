<script setup lang="ts">
// A YouTube-style control bar under the video: progress bar, play/pause, volume, clock, previous/next file, a "⋯" menu
// (speed and which copy to play), fullscreen, and a screenshot mode (frame stepping + save). It only drives the <video>
// it is given; the keyboard shortcuts stay in the panel.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { RATES, formatClock, formatClockMs } from "../player";

const props = defineProps<{
  video: HTMLVideoElement | null;
  muted: boolean;
  rate: number;
  isFull: boolean;
  /** Both the 720p copy and the original exist, so the person may pick. */
  canToggleSource: boolean;
  wantOriginal: boolean;
  sourceLabel: string;
  /** Screenshot mode: playback is off, the bar offers frame stepping and saving. */
  snapMode: boolean;
  /** The event has more than one file. */
  canClip: boolean;
}>();
const emit = defineEmits<{
  "update:muted": [value: boolean];
  rate: [value: number];
  original: [value: boolean];
  fullscreen: [];
  snapMode: [on: boolean];
  save: [];
  step: [direction: -1 | 1];
  clip: [direction: -1 | 1];
}>();

const VOL_KEY = "ctm.playerVolume";
const volume = ref(Math.min(1, Math.max(0, Number(localStorage.getItem(VOL_KEY) ?? "1") || 0)));
const time = ref(0);
const duration = ref(0);
const buffered = ref(0);
const paused = ref(true);
const scrubbing = ref(false);
const hoverAt = ref<number | null>(null); // 0..1 over the progress bar
const menu = ref<"closed" | "main" | "rate" | "source">("closed");

const frac = computed(() => (duration.value > 0 ? Math.min(1, time.value / duration.value) : 0));
const bufFrac = computed(() => (duration.value > 0 ? Math.min(1, buffered.value / duration.value) : 0));

// ---- follow the video (a new <video> element appears whenever the source changes)
let raf = 0;
let bound: HTMLVideoElement | null = null;
const sync = () => {
  const v = bound;
  if (!v) return;
  if (!scrubbing.value) time.value = v.currentTime;
  duration.value = Number.isFinite(v.duration) ? v.duration : 0;
  paused.value = v.paused;
  const b = v.buffered;
  buffered.value = b.length ? b.end(b.length - 1) : 0;
};
const tick = () => {
  sync();
  raf = requestAnimationFrame(tick);
};
const EVENTS = ["loadedmetadata", "durationchange", "progress", "play", "pause", "seeked", "ended"] as const;
function unbind() {
  cancelAnimationFrame(raf);
  if (bound) for (const e of EVENTS) bound.removeEventListener(e, sync);
  bound = null;
}
watch(
  () => props.video,
  (v) => {
    unbind();
    time.value = 0;
    duration.value = 0;
    buffered.value = 0;
    paused.value = true;
    if (!v) return;
    bound = v;
    v.volume = volume.value;
    for (const e of EVENTS) v.addEventListener(e, sync);
    tick();
  },
  { immediate: true },
);
onBeforeUnmount(unbind);

watch(volume, (n) => {
  localStorage.setItem(VOL_KEY, String(n));
  if (props.video) props.video.volume = n;
});

// ---- buttons. A clicked button keeps focus and Space would press it again, so give the focus back.
const release = () => (document.activeElement as HTMLElement | null)?.blur?.();
function togglePlay() {
  const v = props.video;
  if (!v) return;
  if (v.paused) void v.play().catch(() => {});
  else v.pause();
  release();
}
function toggleMute() {
  emit("update:muted", !props.muted);
  release();
}
function setVolume(e: Event) {
  const n = Number((e.target as HTMLInputElement).value);
  volume.value = n;
  emit("update:muted", n === 0);
}
const volumeShown = computed(() => (props.muted ? 0 : volume.value));

// ---- progress bar: click or drag to seek
const barEl = ref<HTMLDivElement | null>(null);
const at = (e: PointerEvent) => {
  const r = barEl.value!.getBoundingClientRect();
  return r.width > 0 ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0;
};
function seekTo(f: number) {
  const v = props.video;
  if (!v || !duration.value) return;
  time.value = f * duration.value;
  v.currentTime = time.value;
}
function onDown(e: PointerEvent) {
  if (!duration.value) return;
  scrubbing.value = true;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  seekTo(at(e));
}
function onMove(e: PointerEvent) {
  hoverAt.value = at(e);
  if (scrubbing.value) seekTo(hoverAt.value);
}
function onUp() {
  scrubbing.value = false;
  release();
}

// ---- the "⋯" menu
const toggleMenu = () => {
  menu.value = menu.value === "closed" ? "main" : "closed";
  release();
};
const rateText = (r: number) => (r === 1 ? "正常" : `${r}×`);
function pickRate(r: number) {
  emit("rate", r);
  menu.value = "closed";
}
function pickSource(original: boolean) {
  emit("original", original);
  menu.value = "closed";
}
const rootEl = ref<HTMLDivElement | null>(null);
function onDocDown(e: PointerEvent) {
  if (menu.value !== "closed" && !rootEl.value?.querySelector(".menuwrap")?.contains(e.target as Node)) menu.value = "closed";
}
function onKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && menu.value !== "closed") {
    e.stopPropagation(); // closes the menu, not the whole panel
    menu.value = "closed";
  }
}
watch(
  menu,
  (m) => {
    if (m === "closed") {
      document.removeEventListener("pointerdown", onDocDown, true);
      window.removeEventListener("keydown", onKeydown, true);
    } else {
      document.addEventListener("pointerdown", onDocDown, true);
      window.addEventListener("keydown", onKeydown, true);
    }
  },
  { flush: "post" },
);
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocDown, true);
  window.removeEventListener("keydown", onKeydown, true);
});
</script>

<template>
  <div ref="rootEl" class="controls" @click.stop @dblclick.stop>
    <div
      ref="barEl"
      class="bar"
      role="slider"
      aria-label="播放進度"
      :aria-valuemin="0"
      :aria-valuemax="Math.floor(duration)"
      :aria-valuenow="Math.floor(time)"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
      @pointerleave="hoverAt = null"
    >
      <div class="track">
        <div class="buf" :style="{ width: bufFrac * 100 + '%' }" />
        <div class="done" :style="{ width: frac * 100 + '%' }" />
        <div class="knob" :style="{ left: frac * 100 + '%' }" />
      </div>
      <span v-if="hoverAt !== null && duration" class="tip" :style="{ left: hoverAt * 100 + '%' }">{{ formatClock(hoverAt * duration) }}</span>
    </div>

    <div class="row">
      <!-- play + volume: fade out and fold away in screenshot mode (the clock slides to the left), fade back in after it slides back -->
      <div class="lead" :class="{ hide: snapMode }" :inert="snapMode" :aria-hidden="snapMode">
        <div class="lead-inner">
          <button type="button" class="ic" :disabled="snapMode" :aria-label="paused ? '播放' : '暫停'" :title="paused ? '播放（空白鍵）' : '暫停（空白鍵）'" @click="togglePlay">
            <svg v-if="paused" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
            <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z" /></svg>
          </button>

          <div class="vol">
            <button type="button" class="ic" :disabled="snapMode" :aria-label="muted ? '取消靜音' : '靜音'" :title="muted ? '取消靜音（M）' : '靜音（M）'" @click="toggleMute">
              <svg v-if="muted || volume === 0" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm16.6 3 2.4-2.4-1.4-1.4-2.4 2.4-2.4-2.4-1.4 1.4 2.4 2.4-2.4 2.4 1.4 1.4 2.4-2.4 2.4 2.4 1.4-1.4z" /></svg>
              <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z" /></svg>
            </button>
            <input class="slider" type="range" min="0" max="1" step="0.05" :value="volumeShown" aria-label="音量" :disabled="snapMode" :style="{ '--p': volumeShown * 100 + '%' }" @input="setVolume" @change="release" />
          </div>
        </div>
      </div>

      <span class="clock mono">{{ snapMode ? formatClockMs(time) : formatClock(time) }} / {{ formatClock(duration) }}</span>

      <span class="grow" />
      <span v-if="rate !== 1" class="ratebadge mono" title="播放速度">{{ rate }}×</span>

      <template v-if="!snapMode">
        <button type="button" class="ic" :disabled="!canClip" aria-label="上一支影片" title="上一支影片（<）" @click="emit('clip', -1); release()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" /></svg>
        </button>
        <button type="button" class="ic" :disabled="!canClip" aria-label="下一支影片" title="下一支影片（>、C）" @click="emit('clip', 1); release()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" /></svg>
        </button>
      </template>
      <template v-else>
        <button type="button" class="ic" aria-label="上一格" title="上一格（,）" @click="emit('step', -1); release()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 5.3 8 12l6.7 6.7 1.4-1.4L10.8 12l5.3-5.3z" /></svg>
        </button>
        <button type="button" class="ic" aria-label="下一格" title="下一格（.）" @click="emit('step', 1); release()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.3 5.3 16 12l-6.7 6.7-1.4-1.4 5.3-5.3-5.3-5.3z" /></svg>
        </button>
        <button type="button" class="ic save" aria-label="儲存截圖" title="儲存截圖（Enter）" @click="emit('save'); release()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7l-4-4zm-5 16a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm3-10H5V5h10v4z" /></svg>
        </button>
      </template>

      <span class="sep" aria-hidden="true" />

      <button
        type="button"
        class="ic"
        :class="{ on: snapMode }"
        :aria-pressed="snapMode"
        :aria-label="snapMode ? '回到影片模式' : '截圖模式'"
        :title="snapMode ? '回到影片模式（S）' : '截圖模式（S）：暫停影片，逐格對準後儲存'"
        @click="emit('snapMode', !snapMode); release()"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4 7.2 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.2L15 4H9zm3 4a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" /></svg>
      </button>

      <div class="menuwrap">
        <button type="button" class="ic" aria-label="更多設定" aria-haspopup="menu" :aria-expanded="menu !== 'closed'" title="更多設定" @click="toggleMenu">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z" /></svg>
        </button>
        <div v-if="menu !== 'closed'" class="menu" :class="{ tall: isFull }" role="menu">
          <template v-if="menu === 'main'">
            <button type="button" role="menuitem" @click="menu = 'rate'">
              <span>播放速度</span><span class="val">{{ rateText(rate) }} ›</span>
            </button>
            <button v-if="canToggleSource" type="button" role="menuitem" @click="menu = 'source'">
              <span>影片來源</span><span class="val">{{ wantOriginal ? "原始檔" : "瀏覽版" }} ›</span>
            </button>
            <p v-else class="note">{{ sourceLabel }}</p>
          </template>
          <template v-else-if="menu === 'rate'">
            <button type="button" class="back" @click="menu = 'main'">‹ 播放速度</button>
            <button v-for="r in RATES" :key="r" type="button" role="menuitemradio" :aria-checked="r === rate" @click="pickRate(r)">
              <span class="chk">{{ r === rate ? "✓" : "" }}</span><span>{{ rateText(r) }}</span>
            </button>
          </template>
          <template v-else>
            <button type="button" class="back" @click="menu = 'main'">‹ 影片來源</button>
            <button type="button" role="menuitemradio" :aria-checked="!wantOriginal" @click="pickSource(false)">
              <span class="chk">{{ !wantOriginal ? "✓" : "" }}</span><span>瀏覽版（720p，載入快）</span>
            </button>
            <button type="button" role="menuitemradio" :aria-checked="wantOriginal" @click="pickSource(true)">
              <span class="chk">{{ wantOriginal ? "✓" : "" }}</span><span>原始檔（較大）</span>
            </button>
          </template>
        </div>
      </div>

      <button type="button" class="ic" :aria-label="isFull ? '離開全螢幕' : '全螢幕'" :title="isFull ? '離開全螢幕（F）' : '全螢幕（F）'" @click="emit('fullscreen'); release()">
        <svg v-if="!isFull" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h5v2H7v3H5V5zm9 0h5v5h-2V7h-3V5zM5 14h2v3h3v2H5v-5zm12 0h2v5h-5v-2h3v-3z" /></svg>
        <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5h2v5H5V8h3V5zm6 0h2v3h3v2h-5V5zM5 14h5v5H8v-3H5v-2zm9 0h5v2h-3v3h-2v-5z" /></svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
/* A bar under the picture (always visible), not an overlay. */
.controls {
  flex: none;
  padding: 4px 8px 4px;
  background: #0c0f0d;
  color: #fff;
  user-select: none;
}
.bar {
  position: relative;
  height: 14px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: none;
}
.track {
  position: relative;
  width: 100%;
  height: 3px;
  background: rgb(255 255 255 / 0.3);
  border-radius: 2px;
  transition: height 0.1s;
}
.bar:hover .track,
.bar:active .track {
  height: 5px;
}
.buf,
.done {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 2px;
}
.buf {
  background: rgb(255 255 255 / 0.35);
}
.done {
  background: var(--accent);
}
.knob {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  margin: -6px 0 0 -6px;
  border-radius: 50%;
  background: var(--accent);
  transform: scale(0);
  transition: transform 0.1s;
}
.bar:hover .knob,
.bar:active .knob {
  transform: scale(1);
}
.tip {
  position: absolute;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 1;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgb(0 0 0 / 0.8);
  font-size: 0.75rem;
  pointer-events: none;
}
.row {
  display: flex;
  align-items: center;
  gap: 2px;
}
.grow {
  flex: 1;
}
/* these sit on the video, so they ignore the page's button theme */
.controls button {
  border: none;
  background: none;
  color: inherit;
  padding: 0;
  border-radius: 4px;
}
.ic {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
}
.ic:hover:not(:disabled) {
  background: rgb(255 255 255 / 0.18);
}
.slider:disabled {
  pointer-events: none;
}
.ic:disabled {
  opacity: 0.3;
  cursor: not-allowed;
  pointer-events: none;
}
.ic.on {
  background: var(--accent);
  color: var(--accent-text);
}
.ic.on:hover {
  background: var(--accent);
}
.sep {
  width: 1px;
  height: 18px;
  margin: 0 6px;
  background: rgb(255 255 255 / 0.28);
}
/* the main action in screenshot mode: a round, theme-coloured icon button */
.controls .ic.save {
  margin: 0 2px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-text);
}
.controls .ic.save:hover:not(:disabled) {
  background: var(--accent);
  filter: brightness(1.12);
}
.ic svg {
  width: 22px;
  height: 22px;
  fill: currentColor;
}
/* grid 1fr -> 0fr animates the group's width without knowing it */
.lead {
  display: grid;
  grid-template-columns: 1fr;
  transition: grid-template-columns 0.25s ease;
}
.lead.hide {
  grid-template-columns: 0fr;
}
.lead-inner {
  min-width: 0;
  overflow: hidden;
  display: flex;
  align-items: center;
  opacity: 1;
  transition: opacity 0.2s ease 0.25s; /* back in the video mode: wait for the clock to slide back, then fade in */
}
.lead.hide .lead-inner {
  opacity: 0;
  transition: opacity 0.12s ease; /* into the screenshot mode: fade out at once */
}
.vol {
  display: flex;
  align-items: center;
}
.slider {
  width: 0;
  opacity: 0;
  margin: 0;
  padding: 0;
  border: none;
  background: transparent;
  transition: width 0.15s, opacity 0.15s, margin 0.15s;
  accent-color: #fff;
  height: 16px;
  cursor: pointer;
}
.vol:hover .slider,
.vol:focus-within .slider {
  width: 64px;
  opacity: 1;
  margin: 0 6px 0 2px;
}
.clock {
  margin-left: 8px;
  transition: margin-left 0.25s ease;
  font-size: 0.78rem;
  white-space: nowrap;
}
.lead.hide + .clock {
  margin-left: 4px;
}
.ratebadge {
  margin-right: 4px;
  padding: 0 6px;
  border-radius: 4px;
  background: rgb(255 255 255 / 0.2);
  font-size: 0.75rem;
}
.menuwrap {
  position: relative;
}
.menu {
  position: absolute;
  right: 0;
  bottom: 38px;
  min-width: 190px;
  padding: 4px 0;
  max-height: 150px; /* the inline player is small: scroll rather than get cut off */
  overflow-y: auto;
  border-radius: 10px;
  background: rgb(20 24 22 / 0.94);
  box-shadow: 0 4px 18px rgb(0 0 0 / 0.5);
  font-size: 0.85rem;
}
.menu.tall {
  max-height: 60vh;
}
.menu button {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 5px 14px;
  border-radius: 0;
  text-align: left;
}
.menu button:hover {
  background: rgb(255 255 255 / 0.14);
}
.menu .val {
  margin-left: auto;
  color: #bbb;
}
.menu .back {
  padding-bottom: 8px;
  margin-bottom: 4px;
  border-bottom: 1px solid rgb(255 255 255 / 0.15);
  font-weight: 600;
}
.menu .chk {
  width: 1em;
  text-align: center;
}
.menu .note {
  margin: 0;
  padding: 6px 14px;
  color: #bbb;
  font-size: 0.78rem;
}
</style>
