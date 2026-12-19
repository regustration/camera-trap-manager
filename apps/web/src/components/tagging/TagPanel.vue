<script setup lang="ts">
// The panel that opens an event for tagging: watch it on the left, tag it on the right. This component keeps the
// shared state (what is being edited, busy/error, the clip on screen) and the keyboard; each block of the page is
// its own component in ./tag-panel.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api, type EventRow, type Observation, type ObservationType, type Species } from "@/api";
import { keyCommand, isTagged, NEW_SPECIES, quickBlocked, type TagFormValues } from "@/lib/tagging/tagging";
import { formatDuration, formatInstantRange } from "@/lib/format";
import ClipTools from "./tag-panel/ClipTools.vue";
import EventPlayer from "./tag-panel/EventPlayer.vue";
import KeyHelp from "./tag-panel/KeyHelp.vue";
import ObservationList from "./tag-panel/ObservationList.vue";
import QuickTags from "./tag-panel/QuickTags.vue";
import TagForm from "./tag-panel/TagForm.vue";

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

const player = ref<InstanceType<typeof EventPlayer> | null>(null);
const panelEl = ref<HTMLElement | null>(null);
const formAnchor = ref<HTMLElement | null>(null);
const quickAnchor = ref<HTMLElement | null>(null);

/**
 * One column (a narrow panel): scroll to the one tag form / the quick buttons, below the player that stays pinned at the
 * top, and put the cursor in the form. There is no second copy of either: it is the same form the wide layout shows.
 */
function jumpTo(target: "form" | "quick") {
  const el = target === "form" ? formAnchor.value : quickAnchor.value;
  if (!el) return;
  const pinned = panelEl.value?.querySelector<HTMLElement>(".pin")?.offsetHeight ?? 0;
  el.style.scrollMarginTop = `${pinned + 8}px`;
  el.scrollIntoView({ block: "start", behavior: "smooth" });
  if (target === "form") {
    // wait for the scroll to start, so the focus itself does not jump the page under the pinned player
    el.querySelector<HTMLElement>("input[type=text]:not([disabled])")?.focus({ preventScroll: true }); // the species box
  }
}
const form = ref<InstanceType<typeof TagForm> | null>(null);

const clip = ref(0);
const editing = ref<Observation | null>(null); // null = adding
const busy = ref(false);
const error = ref<string | null>(null);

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

function startAdd() {
  editing.value = null;
  form.value?.reset();
  error.value = null;
}
function startEdit(o: Observation) {
  editing.value = o;
  form.value?.load(o);
  error.value = null;
}
// One panel instance serves every event (no :key in the parent), so the last quick tag can still be undone after
// moving on and its confirmation stays visible. Only what belongs to the previous event resets.
watch(() => props.event.id, startAdd);

const current = computed(() => props.event.media[clip.value] ?? null);
const rating = computed(() => current.value?.rating ?? null);
const tagged = computed(() => isTagged(props.event));
/** All the event's clips added together (the same figure the event cards show). */
const totalSec = computed(() => props.event.media.reduce((sum, m) => sum + (m.durationSec ?? 0), 0));

// Open the next event on its own after the first tag: on unless the person turned it off.
const AUTO_KEY = "ctm.autoAdvance";
const autoAdvance = ref(localStorage.getItem(AUTO_KEY) !== "false");
watch(autoAdvance, (v) => localStorage.setItem(AUTO_KEY, String(v)));

// ---- stars and a note on the clip being watched
/** Not through run(): a note saved on blur must not set busy and swallow the click that caused the blur. */
async function annotate(patch: { rating?: number | null; note?: string | null }) {
  const m = current.value;
  if (!m || props.readonly) return;
  error.value = null;
  try {
    await api.annotateMedia(m.id, patch);
    emit("changed");
  } catch (e) {
    error.value = (e as Error).message;
  }
}
const setRating = (n: number | null) => annotate({ rating: n });
const setNote = (text: string | null) => annotate({ note: text });

// ---- fast path: one key or click per event
let lastQuick: { observationId: string; eventId: string } | null = null;

function quickTag(type: ObservationType): Promise<void> {
  if (busy.value || quickBlocked(type, tagged.value)) return Promise.resolve();
  // A clicked button keeps the keyboard focus, and then Space would press it again instead of pausing the video.
  (document.activeElement as HTMLElement | null)?.blur?.();
  const advance = !tagged.value && autoAdvance.value; // only the FIRST tag of an event moves on; a second one stays
  const eventId = props.event.id;
  return run(async () => {
    const o = await api.addObservation(eventId, { type });
    lastQuick = { observationId: o.id, eventId };
    emit("changed", { advance });
  });
}

function undo(): Promise<void> {
  const last = lastQuick;
  if (!last || busy.value) return Promise.resolve();
  lastQuick = null;
  return run(async () => {
    await api.deleteObservation(last.observationId);
    emit("changed", { goto: last.eventId });
  });
}

function toggleKeep(): Promise<void> {
  if (busy.value || props.readonly) return Promise.resolve();
  (document.activeElement as HTMLElement | null)?.blur?.();
  const eventId = props.event.id;
  const keep = !props.event.keepBackup;
  return run(async () => {
    await api.setKeepBackup(eventId, keep);
    emit("changed");
  });
}

// ---- the full form (several species, age, sex, notes…)
function save(v: TagFormValues) {
  return run(async () => {
    const isAnimal = v.type === "animal";
    const advance = !tagged.value && autoAdvance.value && !editing.value;
    let speciesId: string | null = null;
    if (isAnimal) {
      if (v.speciesId === NEW_SPECIES) {
        speciesId = (await api.addSpecies(props.projectId, v.newCommonName.trim(), v.newScientificName.trim())).id;
      } else speciesId = v.speciesId;
    }
    const body = {
      type: v.type,
      speciesId,
      count: isAnimal ? (v.count ?? 1) : null,
      lifeStage: (isAnimal && v.lifeStage ? v.lifeStage : null) as Observation["lifeStage"],
      sex: (isAnimal && v.sex ? v.sex : null) as Observation["sex"],
      behavior: isAnimal ? v.behavior.trim() || null : null,
      comments: v.comments.trim() || null,
    };
    if (editing.value) await api.updateObservation(editing.value.id, body);
    else await api.addObservation(props.event.id, body);
    startAdd();
    emit("changed", { advance });
  });
}

const remove = (o: Observation) =>
  run(async () => {
    await api.deleteObservation(o.id);
    if (editing.value?.id === o.id) startAdd();
    emit("changed");
  });

// ---- keyboard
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
  if (props.readonly && (cmd.kind === "type" || cmd.kind === "undo" || cmd.kind === "keep" || cmd.kind === "stars")) return;
  const p = player.value;
  switch (cmd.kind) {
    case "type":
      e.preventDefault();
      void quickTag(cmd.type);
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
      if (p?.exitSnap()) return; // Esc leaves screenshot mode first
      if (!document.fullscreenElement) emit("close"); // Esc leaves fullscreen first
      return;
    case "play":
      e.preventDefault(); // otherwise Space scrolls the page
      p?.togglePlay();
      return;
    case "step":
      e.preventDefault();
      p?.stepFrame(cmd.direction);
      return;
    case "rate":
      e.preventDefault();
      p?.changeRate(cmd.direction);
      return;
    case "fullscreen":
      e.preventDefault();
      p?.toggleFullscreen();
      return;
    case "original":
      p?.toggleOriginal();
      return;
    case "mute":
      p?.toggleMute();
      return;
    case "snapshot":
      e.preventDefault();
      p?.toggleSnap();
      return;
    case "snapshotSave":
      if (p?.trySaveSnapshot()) e.preventDefault();
      return;
    case "clip":
      p?.moveClip(cmd.direction);
      return;
  }
}
onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));
</script>

<template lang="pug">
  mixin head()
    header
      .nav
        button(type="button" @click="emit('go', 'prev')") ← 上一個
        button(
          type="button"
          :title="nextEvent ? '略過這個，到下一個還沒標記的事件' : '這一批沒有其他還沒標記的事件'"
          :aria-describedby="nextEvent ? undefined : 'no-next-hint'"
          @click="emit('go', 'next')"
        ) 下一個未標記 →
        span.hint.muted#no-next-hint(v-if="!nextEvent" role="status") 這一批沒有其他未標記的事件
        label.auto(v-if="!readonly" title="標完第一個標記後，自動跳到下一個未標記的事件")
          input(v-model="autoAdvance" type="checkbox")
          |  標完自動跳下一個
      button.link(@click="emit('close')") 關閉
    p.muted.when
      | {{ formatInstantRange(event.startAt, event.endAt, tz) }} · {{ event.media.length }} 個檔案
      template(v-if="totalSec") （{{ formatDuration(totalSec) }}）
    //- one column only (see the container query): jump to the single tag form / quick buttons further down
    .jump(v-if="!readonly")
      button(type="button" @click="jumpTo('form')") ↓ 標記表單
      button(type="button" @click="jumpTo('quick')") ↓ 快速標記
  section.panel(ref="panelEl" aria-label="標記事件")
    .head-wide
      +head()
    .layout
      //- left: watch
      .watch
        EventPlayer.evp(ref="player" v-model:clip="clip" :event="event" :next-event="nextEvent")
          template(#overlay)
            ClipTools(
              :clip="current"
              :event="event"
              :species="species"
              :busy="busy"
              :readonly="readonly"
              @rate="setRating"
              @note="setNote"
              @toggle-keep="toggleKeep"
              @open-change="(open) => (open ? player?.hold() : player?.release())"
            )
          template(#head)
            .head-narrow
              +head()
        .rest
          ObservationList(
            :event="event"
            :editing-id="editing?.id ?? null"
            :busy="busy"
            :readonly="readonly"
            :locked="locked"
            @edit="startEdit"
            @remove="remove"
          )
      //- right: tag
      //- Order matters: the form sits right under the nav and nothing above it changes height, so the tag input
      //- never moves. Whatever grows (quick buttons, the list of tags) is below it.
      .tagging
        div(v-if="!readonly" ref="formAnchor")
          TagForm(
            ref="form"
            :species="species"
            :project-id="projectId"
            :busy="busy"
            :error="error"
            :editing="!!editing"
            @submit="save"
            @cancel="startAdd"
            @changed="emit('changed')"
          )
        div(v-if="!readonly" ref="quickAnchor")
          QuickTags(:busy="busy" :tagged="tagged" @tag="quickTag" @undo="undo")
        KeyHelp
</template>

<style scoped>
/* No frame: the opened event is the page itself, not a box on it. */
.panel {
  container-type: inline-size; /* the layout follows the panel's own width, not the window's */
}
header > button {
  flex: none;
  white-space: nowrap;
}
header {
  gap: 8px;
  display: flex;
  justify-content: space-between;
  align-items: center;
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
    grid-template-columns: minmax(0, 1fr);
  }
}
.watch {
  position: sticky;
  top: 8px; /* the player stays in view while the form on the right scrolls */
}
.head-narrow {
  display: none;
}
.jump {
  display: none;
}
.hint {
  font-size: 0.8rem;
}
@container (max-width: 760px) {
  .watch {
    position: static;
    display: contents; /* .stick now sticks within the whole single column, down past the tag form */
  }
  .head-wide {
    display: none;
  }
  /* nav + time + player (not the thumbnail strip) stay at the top while the rest of the page scrolls underneath */
  .head-narrow {
    display: block;
  }
  /* no grid gap between player and thumbnails: the sections below carry their own space instead */
  .layout {
    row-gap: 0;
  }
  .rest,
  .tagging {
    margin-top: 16px;
  }
  /* one column: the tag form and quick buttons come right after the player and thumbnails, and the (growing) list of
     tags already made goes below them, so it can never push the species input down */
  .tagging {
    order: 2;
  }
  .rest {
    order: 3;
  }
  .head-narrow .jump {
    display: flex;
    gap: 8px;
    margin-bottom: 6px;
  }
  .jump button {
    font-size: 0.8rem;
    padding: 2px 10px;
  }
  .evp {
    display: contents; /* .pin sticks within the whole single column; the thumbnail strip stays out of it */
  }
  .evp :deep(.pin) {
    position: sticky;
    top: 0;
    z-index: var(--z-sticky);
    background: var(--bg);
    padding-bottom: 6px;
  }
}
.nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
label {
  display: flex;
  font-size: 0.85rem;
  min-width: 0;
}
.auto {
  flex-direction: row;
  align-items: center;
  gap: 6px;
  margin-left: 8px;
  white-space: nowrap;
}
</style>
