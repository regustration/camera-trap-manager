<script setup lang="ts">
// Pick a species by typing: the project's own species first, then the national reference list (TaiCOL).
// Choosing a list entry adds it to the project (names and GBIF key copied) and selects it in one step.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api, type Species } from "@/api";
import { floatNextTo } from "@/lib/floating";
import { lockPageScroll } from "@/lib/scroll-lock";
import { dragOffset, sheetBox, shouldDismiss } from "@/lib/sheet";
import { type PickOption, matchedAlias, mergeOptions, moveActive } from "@/lib/species/speciesPick";
import { catalogSize, useTaxaSearch } from "@/lib/species/useTaxaSearch";

/** `modelValue`: a species id, "" (nothing yet) or `manualValue` (the person chose to type a name that is not on the list). */
const props = defineProps<{ modelValue: string; species: Species[]; projectId: string; manualValue: string; id?: string }>();
const emit = defineEmits<{
  "update:modelValue": [value: string];
  /** A species was created from the list: the parent reloads its species. */
  created: [species: Species];
  /** The person asked to add a name by hand; `text` is what they had typed. */
  manual: [text: string];
  /** A species is now chosen: the parent can move on to the next field. */
  picked: [];
}>();

const query = ref("");
const open = ref(false);
const active = ref(-1);
const busy = ref(false);
const failure = ref<string | null>(null);
const inputEl = ref<HTMLInputElement | null>(null);
const created = ref<Species | null>(null); // just added: shown even before the parent's list has caught up
const listed = ref(true); // false = the reference list has not been imported

const { hits, loading, error, search, clear } = useTaxaSearch(10);
onMounted(async () => (listed.value = (await catalogSize()) > 0));

const selected = computed<Species | null>(
  () => props.species.find((s) => s.id === props.modelValue) ?? (created.value?.id === props.modelValue ? created.value : null),
);
const isManual = computed(() => props.modelValue === props.manualValue);

const options = computed<PickOption[]>(() => mergeOptions(query.value, props.species, hits.value));
// one extra row at the end: add by hand
const rowCount = computed(() => options.value.length + (query.value.trim() ? 1 : 0));

watch(query, (q) => {
  active.value = -1;
  search(q);
});

// On a narrow screen (a phone, a tablet) the on-screen keyboard covers whatever is under the field. While the list is open
// the field and list become a bottom sheet standing on the *visible* part of the screen (the visual viewport, which the
// keyboard shrinks). It can be dragged down by its handle and title to dismiss it; "取消" does the same.
const narrowQuery = window.matchMedia("(max-width: 1024px)");
const narrow = ref(narrowQuery.matches);
const onNarrow = (e: MediaQueryListEvent) => (narrow.value = e.matches);
narrowQuery.addEventListener("change", onNarrow);
const sheet = computed(() => open.value && narrow.value);
const sheetStyle = ref<Record<string, string>>({});
function fitSheet() {
  const vv = window.visualViewport;
  const box = sheetBox(vv ?? { offsetTop: 0, height: window.innerHeight });
  sheetStyle.value = { top: `${box.top}px`, height: `${box.height}px` };
}
// dragging the sheet down
const dragY = ref(0);
const dragging = ref(false);
let drag: { y: number; at: number } | null = null;
function dragStart(e: PointerEvent) {
  if ((e.target as HTMLElement).closest("button")) return; // "取消" is a click, not a drag
  drag = { y: e.clientY, at: performance.now() };
  dragging.value = true;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function dragMove(e: PointerEvent) {
  if (drag) dragY.value = dragOffset(e.clientY - drag.y);
}
function dragEnd(e: PointerEvent) {
  if (!drag) return;
  const dismiss = e.type === "pointerup" && shouldDismiss(e.clientY - drag.y, performance.now() - drag.at);
  drag = null;
  dragging.value = false;
  dragY.value = 0;
  if (dismiss) close();
}
const sheetBoxStyle = computed(() =>
  sheet.value ? { ...sheetStyle.value, transform: dragY.value ? `translateY(${dragY.value}px)` : undefined } : undefined,
);

let releaseScroll: (() => void) | null = null;
watch(sheet, (on) => {
  const vv = window.visualViewport;
  if (on) {
    fitSheet();
    vv?.addEventListener("resize", fitSheet);
    vv?.addEventListener("scroll", fitSheet);
    releaseScroll ??= lockPageScroll();
  } else {
    vv?.removeEventListener("resize", fitSheet);
    vv?.removeEventListener("scroll", fitSheet);
    releaseScroll?.();
    releaseScroll = null;
  }
});
onBeforeUnmount(() => {
  narrowQuery.removeEventListener("change", onNarrow);
  window.visualViewport?.removeEventListener("resize", fitSheet);
  window.visualViewport?.removeEventListener("scroll", fitSheet);
  releaseScroll?.();
});

// Wide window: the list is placed by Floating UI under the field (above it when there is no room below).
const menuEl = ref<HTMLElement | null>(null);
let stopFloat: (() => void) | null = null;
watch([menuEl, sheet], ([el, isSheet]) => {
  stopFloat?.();
  stopFloat = el && !isSheet && inputEl.value ? floatNextTo(inputEl.value, el, { placement: "bottom-start", sameWidth: true, onHidden: close }) : null;
});
onBeforeUnmount(() => stopFloat?.());

function show() {
  open.value = true;
}
function close() {
  open.value = false;
  active.value = -1;
}
function reset() {
  emit("update:modelValue", "");
  query.value = "";
  clear();
  open.value = true;
  requestAnimationFrame(() => inputEl.value?.focus());
}

function choose(speciesId: string) {
  emit("update:modelValue", speciesId);
  query.value = "";
  clear();
  close();
  emit("picked");
}

async function pick(opt: PickOption) {
  failure.value = null;
  if (opt.kind === "project") return choose(opt.species.id);
  if (busy.value) return;
  busy.value = true;
  try {
    const s = await api.addSpeciesFromCatalog(props.projectId, opt.taxon.taicolId);
    created.value = s;
    emit("created", s);
    choose(s.id);
  } catch (e) {
    failure.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

function addByHand() {
  const text = query.value.trim();
  emit("update:modelValue", props.manualValue);
  emit("manual", text);
  query.value = "";
  clear();
  close();
  emit("picked");
}

function activate(i: number) {
  const opt = options.value[i];
  if (opt) void pick(opt);
  else if (i === options.value.length && query.value.trim()) addByHand();
}

function onKey(e: KeyboardEvent) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    open.value = true;
    active.value = moveActive(active.value, e.key === "ArrowDown" ? 1 : -1, rowCount.value);
  } else if (e.key === "Enter") {
    e.preventDefault(); // never submit the tagging form from here
    if (active.value >= 0) activate(active.value);
    else if (options.value.length) activate(0); // Enter takes the top row
    else if (query.value.trim() && !loading.value) addByHand(); // nothing found, search finished
  } else if (e.key === "Escape" && open.value) {
    e.preventDefault();
    e.stopPropagation(); // Esc closes the list, not the whole tagging panel
    close();
  }
}

const listId = `species-list-${Math.random().toString(36).slice(2, 8)}`;
const optId = (i: number) => `${listId}-${i}`;

const RANK_LABEL = { Species: "", Subspecies: "亞種" } as const;
</script>

<template lang="pug">
  .combo(
    @focusout="(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) close(); }"
  )
    //- chosen: a chip, with a way to choose again
    .chosen(v-if="selected || isManual")
      span(v-if="selected")
        strong {{ selected.commonName }}
        i.muted(v-if="selected.scientificName") {{ selected.scientificName }}
        span.tag(v-if="!selected.taicolId" title="手動新增，不在物種名錄裡") 自訂
        span.tag.alien(v-if="selected.alien" title="外來種") 外來種
        span.tag.warn(v-if="selected.protectedLevel" :title="`保育類第 ${selected.protectedLevel} 級`") 保育 {{ selected.protectedLevel }}
      span(v-else)
        strong 手動新增
        | #{' '}
        span.muted （不在名錄裡，請填下方名稱）
      button.link(type="button" @click="reset") 更換
    //- keeps the field's place in the form while the sheet takes the input out of the flow
    .spacer(v-if="sheet")
    .field(v-if="!(selected || isManual)" :class="{ sheet, dragging }" :style="sheetBoxStyle")
      //- the handle and the title: drag down to dismiss (the list below scrolls as usual)
      .sheet-top.touch-none(
        v-if="sheet"
        @pointerdown="dragStart"
        @pointermove="dragMove"
        @pointerup="dragEnd"
        @pointercancel="dragEnd"
        @mousedown.prevent
      )
        span.mx-auto.mb-2.block.h-1.w-10.rounded-full.bg-line(aria-hidden="true")
        .flex.items-center.justify-between
          strong 選擇物種
          button.link(type="button" @click="close") 取消
      input(
        :id="id"
        ref="inputEl"
        v-model="query"
        type="text"
        role="combobox"
        autocomplete="off"
        spellcheck="false"
        placeholder="輸入中文名或學名搜尋物種名錄"
        :aria-expanded="open"
        :aria-controls="listId"
        :aria-activedescendant="active >= 0 ? optId(active) : undefined"
        aria-autocomplete="list"
        @focus="show"
        @input="show"
        @keydown="onKey"
      )
      ul.menu(v-if="open" :id="listId" ref="menuEl" role="listbox" aria-label="物種" :class="{ sheet }")
        li.note.muted(v-if="!query.trim() && !species.length") 還沒有物種。輸入名稱，從全台名錄加入。
        li.note.muted(v-if="!query.trim() && species.length") 專案物種（依使用次數）快速選取
        li(
          v-for="(o, i) in options"
          :id="optId(i)"
          :key="o.kind === 'project' ? o.species.id : o.taxon.taicolId"
          role="option"
          :aria-selected="i === active"
          :class="{ on: i === active }"
          @mousedown.prevent
          @click="pick(o)"
          @mousemove="active = i"
        )
          template(v-if="o.kind === 'project'")
            span.name {{ o.species.commonName }}
            i.sci(v-if="o.species.scientificName") {{ o.species.scientificName }}
            span.tag.alien(v-if="o.species.alien" title="外來種") 外來種
            span.tag.warn(v-if="o.species.protectedLevel" :title="`保育類第 ${o.species.protectedLevel} 級`") 保育 {{ o.species.protectedLevel }}
            span.meta.count(v-if="o.species.usageCount" :title="`已標 ${o.species.usageCount} 次`")
              span.sr-only 已標
              | {{ o.species.usageCount }}
          template(v-else)
            span.name {{ o.taxon.commonNameZh ?? o.taxon.scientificName }}
            i.sci {{ o.taxon.scientificName }}
            span.tag(v-if="RANK_LABEL[o.taxon.rank]") {{ RANK_LABEL[o.taxon.rank] }}
            span.tag(v-if="o.taxon.isEndemic") 特有
            span.tag.alien(v-if="o.taxon.isAlien" title="外來種") 外來種
            span.tag.warn(v-if="o.taxon.protectedLevel" :title="`保育類第 ${o.taxon.protectedLevel} 級`") 保育 {{ o.taxon.protectedLevel }}
            span.meta(v-if="matchedAlias(o.taxon, query)") 別名：{{ matchedAlias(o.taxon, query) }}
            span.meta.add {{ busy ? "加入中…" : "名錄" }}
        li.note.muted(v-if="loading && query.trim()") 搜尋名錄中…
        li.note.muted(v-else-if="query.trim() && !options.length && listed && !error") 名錄裡找不到「{{ query.trim() }}」。
        li.note.muted(v-if="query.trim() && !listed")
          | 物種名錄還沒匯入（管理員執行
          code pnpm cli import-taxa
          | ），目前只能選專案物種或手動新增。
        li.note.err(v-if="error") 名錄搜尋失敗：{{ error }}
        li.note.err(v-if="failure") {{ failure }}
        li(
          v-if="query.trim()"
          :id="optId(options.length)"
          role="option"
          :aria-selected="active === options.length"
          :class="{ on: active === options.length, manual: true }"
          @mousedown.prevent
          @click="addByHand"
          @mousemove="active = options.length"
        )
          span.name ＋ 手動新增「{{ query.trim() }}」
          span.meta 不在名錄裡時使用
</template>

<style scoped lang="scss">
/* No flex-basis: the parent is a column, where a basis would become a 320px-tall gap under the input.
   The field and the chosen chip are the same fixed height, so picking a species does not move what is below. The
   chip's outline is an inset shadow, not a border: it adds no size of its own. */
.combo {
  --h: var(--control-h);
  position: relative;
  min-width: min(260px, 100%);

  input {
    width: 100%;
    height: var(--h);
    box-sizing: border-box;
  }
}
.spacer {
  height: var(--h);
}
.chosen {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: var(--h);
  box-sizing: border-box;
  padding: 0 10px;
  border: 0;
  box-shadow: inset 0 0 0 1px var(--accent);
  border-radius: 6px;
  background: var(--ok-bg);
  line-height: 1.2;
  overflow: hidden;

  > span {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;

    > i,
    > .tag {
      margin-left: 8px; /* the scientific name and the marks, apart from what comes before */
    }
  }
}

/* A narrow screen: the field and its list are a bottom sheet on the visible part of the screen (placed from script, see
   fitSheet). A phone gets it edge to edge; a tablet gets a 560px one in the middle. */
.field.sheet {
  position: fixed;
  inset-inline: 0;
  margin-inline: auto;
  width: min(560px, 100%);
  z-index: var(--z-sheet);
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  padding: 8px 12px 12px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-bottom: 0;
  border-radius: 14px 14px 0 0;
  /* the second shadow dims the page behind, like a modal's backdrop */
  box-shadow:
    0 -8px 24px rgb(0 0 0 / 0.25),
    0 0 0 100vmax rgb(0 0 0 / 0.4);
  animation: sheet-in 0.2s ease-out;
  transition: transform 0.18s ease-out;

  &.dragging {
    transition: none; /* it follows the finger */
  }
  .menu {
    position: static;
    flex: 1;
    min-height: 0;
    max-height: none;
    box-shadow: none;
    border: 0;
    padding: 0;
  }
}
@keyframes sheet-in {
  from {
    transform: translateY(100%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .field.sheet {
    animation: none;
    transition: none;
  }
}

.menu {
  position: fixed;
  top: 0;
  left: 0;
  z-index: var(--z-menu);
  margin: 0;
  padding: 4px;
  list-style: none;
  max-height: min(340px, var(--float-max-h, 340px));
  overflow-y: auto;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);

  li[role="option"] {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 8px;
    padding: 7px 10px;
    border-radius: 6px;
    cursor: pointer;
  }
  li.on {
    background: var(--ok-bg);
  }
  li.manual {
    border-top: 1px solid var(--line);
    border-radius: 0 0 6px 6px;
    margin-top: 4px;
  }
}
.name {
  font-weight: 600;
}
.sci {
  color: var(--muted);
  font-size: 0.9em;
}
.meta {
  margin-left: auto;
  font-size: 0.9rem;
  color: var(--muted);

  &.add {
    color: var(--accent);
  }
  /* how many times this species has been tagged */
  &.count {
    min-width: 1.6em;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--line);
    text-align: center;
    font-weight: 600;
  }
}
.tag {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--corrected-bg);
  color: var(--corrected);
  font-size: 0.9rem;
  font-weight: 600;

  &.warn {
    background: var(--suspect-bg);
    color: var(--suspect);
  }
  &.alien {
    background: #f6e3ef;
    color: #a3306f;
  }
}
.note {
  padding: 6px 10px;
  font-size: 0.93rem;

  &.err {
    color: var(--danger);
  }
}
</style>
