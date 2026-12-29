<script setup lang="ts">
import { useLeaveCheck } from "@/lib/leaveGuard";
// The panel that opens an event for tagging: watch it on the left, tag it on the right. This component keeps the
// shared state (what is being edited, busy/error, the clip on screen) and the keyboard; each block of the page is
// its own component in ./tag-panel.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api, type EventRow, type Observation, type ObservationType, type Species } from "@/api";
import { keyCommand, isTagged, NEW_SPECIES, quickBlocked, type TagFormValues } from "@/lib/tagging/tagging";
import { formatDuration } from "@/lib/format";
import WhenStamp from "@/components/shared/WhenStamp.vue";
import EventNumber from "@/components/shared/EventNumber.vue";
import ClipTools from "./tag-panel/ClipTools.vue";
import EventPlayer from "./tag-panel/EventPlayer.vue";
import KeyHelp from "./tag-panel/KeyHelp.vue";
import ObservationList from "./tag-panel/ObservationList.vue";
import QuickTags from "./tag-panel/QuickTags.vue";
import TagForm from "./tag-panel/TagForm.vue";

const props = defineProps<{
  event: EventRow;
  /** The event's number inside its batch. */
  number?: number;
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
  go: [direction: "next" | "prev" | "nextUntagged" | "prevUntagged"];
}>();

const player = ref<InstanceType<typeof EventPlayer> | null>(null);
const panelEl = ref<HTMLElement | null>(null);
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
/** A Naive UI layer that is actually on screen (a closed modal leaves an empty container in the page). */
const layerShown = () =>
  [...document.querySelectorAll(".n-modal-container, .n-dropdown-menu, .n-select-menu, .n-popover")].some(
    (el) => el.childElementCount > 0 && el.getClientRects().length > 0,
  );

function onKey(e: KeyboardEvent) {
  if (e.isComposing) return; // a Chinese input method is composing: its keys are not shortcuts
  // The video dialog, the batch picker and every Naive UI layer (confirm, calendar, menus) have their own keys.
  if (document.querySelector("dialog[open]") || layerShown()) return;
  const t = e.target as HTMLElement | null;
  const cmd = keyCommand({
    key: e.key,
    code: e.code,
    shiftKey: e.shiftKey,
    ctrlKey: e.ctrlKey,
    altKey: e.altKey,
    metaKey: e.metaKey,
    targetTag: t?.tagName,
    editable: t?.isContentEditable || !!t?.closest(".n-select"),
  });
  if (!cmd) return;
  if (props.readonly && (cmd.kind === "type" || cmd.kind === "undo" || cmd.kind === "keep" || cmd.kind === "stars")) return;
  const p = player.value;
  switch (cmd.kind) {
    case "type":
      e.preventDefault();
      void quickTag(cmd.type);
      return;
    case "next": // → / N skips to the next event that still needs tagging
    case "prev":
      e.preventDefault();
      emit("go", cmd.kind === "next" ? "nextUntagged" : "prev");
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
// Every way of leaving this event asks through the one shared guard (lib/leaveGuard), so there is a single question.
useLeaveCheck(() => ({ dirty: !props.readonly && !!form.value?.hasDraft(), what: "標記表單" }));
/** A tag typed into the form but not saved yet (the workspace asks before throwing it away). */
defineExpose({ hasDraft: () => !props.readonly && !!form.value?.hasDraft() });
onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));
</script>

<template lang="pug">
  mixin chevron(d)
    svg(viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true")
      path(d=d)
  mixin head()
    header
      EventNumber.no.mono(v-if="number" :n="number")
      .nav
        button.icon(type="button" title="上一個事件" aria-label="上一個事件" @click="emit('go', 'prev')")
          +chevron("M15 6l-6 6 6 6")
        button.icon(type="button" title="下一個事件" aria-label="下一個事件" @click="emit('go', 'next')")
          +chevron("M9 6l6 6-6 6")
      .summary
        WhenStamp.mono(:at="event.startAt" :tz="tz")
        span.muted
          | {{ event.media.length }} 個檔案
          template(v-if="totalSec")  · {{ formatDuration(totalSec) }}
      button.link(type="button" @click="emit('close')") 關閉
  //- moving between the events that still need tagging
  mixin untaggedNav()
    .nav
      button.step(
        type="button"
        :title="nextEvent ? '到上一個還沒標記的事件' : '這一批沒有其他還沒標記的事件'"
        aria-label="上一個未標記"
        @click="emit('go', 'prevUntagged')"
      )
        +chevron("M15 6l-6 6 6 6")
        | 未標記
      button.step(
        type="button"
        :title="nextEvent ? '略過這個，到下一個還沒標記的事件' : '這一批沒有其他還沒標記的事件'"
        aria-label="下一個未標記"
        :aria-describedby="nextEvent ? undefined : 'no-next-hint'"
        @click="emit('go', 'nextUntagged')"
      )
        | 未標記
        +chevron("M9 6l6 6-6 6")
      label.auto(v-if="!readonly" title="標完第一個標記後，自動跳到下一個未標記的事件")
        input(v-model="autoAdvance" type="checkbox")
        |  自動跳下一個
      span.hint.muted#no-next-hint(v-if="!nextEvent" role="status") 這一批沒有其他未標記的事件
  section.panel(ref="panelEl" aria-label="標記事件")
    .head-wide
      +head()
    .layout
      //- wide: the player across the top, the tag tools below it on the left and the tags made on the right
      .watch
        EventPlayer.evp(ref="player" v-model:clip="clip" side-list :event="event" :next-event="nextEvent")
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
      //- tag
      //- Order matters: nothing above the form changes height (the player keeps its size whatever the number of files),
      //- so the tag input never moves. Whatever grows (quick buttons, the list of tags) is below or beside it.
      .tagging
        div(v-if="!readonly")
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
            template(#actions)
              +untaggedNav()
        //- a viewer has no form, but still moves between events
        div(v-else)
          +untaggedNav()
        div(v-if="!readonly")
          QuickTags(:busy="busy" :tagged="tagged" @tag="quickTag" @undo="undo")
        KeyHelp
</template>

<style scoped>
/* No frame: the opened event is the page itself, not a box on it. */
.panel {
  container-type: inline-size; /* the layout follows the panel's own width, not the window's */
}
header > button {
  margin-left: auto;
  flex: none;
  white-space: nowrap;
}
header {
  gap: 16px;
  display: flex;
  align-items: center;
  margin-bottom: 12px;
}
.summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  min-width: 0;
}
.no {
  font-size: 1.15rem;
  font-weight: 600;
}
.icon,
.step {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  white-space: nowrap;
}
/* a whole even number of device pixels at 125% and 150% scaling, so the 16px chevron can sit exactly in the middle */
.icon {
  width: 32px;
  height: 32px;
  padding: 0;
}
/* optical centring: a chevron centred by its box looks shifted away from its tip */
.icon:first-child svg {
  transform: translateX(-1px);
}
.icon:last-child svg {
  transform: translateX(1px);
}
.layout {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 20px;
  align-items: start;
}
@container (max-width: 760px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
.watch {
  display: contents; /* the player and the list of tags are placed in .layout on their own */
}
@container (min-width: 761px) {
  .evp {
    grid-column: 1 / -1;
    justify-self: center;
    width: 100%;
    /* on a short window the player gives up width, so that the tag form below it stays on screen */
    max-width: max(560px, calc((100dvh - 460px) * 16 / 9 + 140px));
  }
  .tagging {
    grid-area: 2 / 1;
  }
  .rest {
    grid-area: 2 / 2;
  }
  .rest > :deep(section) {
    margin-top: 0; /* level with the top of the form beside it */
    padding-top: 10px;
  }
}
.head-narrow {
  display: none;
}
.hint {
  font-size: 0.9rem;
}
@container (max-width: 760px) {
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
  font-size: 0.93rem;
  min-width: 0;
}
.auto {
  flex-direction: row;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
</style>
