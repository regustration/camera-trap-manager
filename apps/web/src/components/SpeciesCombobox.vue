<script setup lang="ts">
// Pick a species by typing: the project's own species first, then the national reference list (TaiCOL).
// Choosing a list entry adds it to the project (names and GBIF key copied) and selects it in one step.
import { computed, onMounted, ref, watch } from "vue";
import { api, type Species } from "../api";
import { type PickOption, matchedAlias, mergeOptions, moveActive } from "../speciesPick";
import { catalogSize, useTaxaSearch } from "../useTaxaSearch";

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

<template>
  <div class="combo" @focusout="(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) close(); }">
    <!-- chosen: a chip, with a way to choose again -->
    <div v-if="selected || isManual" class="chosen">
      <span v-if="selected">
        <strong>{{ selected.commonName }}</strong>
        <i v-if="selected.scientificName" class="muted"> {{ selected.scientificName }}</i>
        <span v-if="selected.taicolId" class="tag" title="來自物種名錄">名錄</span>
      </span>
      <span v-else><strong>手動新增</strong> <span class="muted">（不在名錄裡，請填下方名稱）</span></span>
      <button type="button" class="link" @click="reset">更換</button>
    </div>

    <template v-else>
      <input
        :id="id"
        ref="inputEl"
        v-model="query"
        type="text"
        role="combobox"
        autocomplete="off"
        spellcheck="false"
        placeholder="輸入中文名或學名，例如：山羌、石虎、Macaca"
        :aria-expanded="open"
        :aria-controls="listId"
        :aria-activedescendant="active >= 0 ? optId(active) : undefined"
        aria-autocomplete="list"
        @focus="show"
        @input="show"
        @keydown="onKey"
      />
      <ul v-if="open" :id="listId" class="menu" role="listbox" aria-label="物種">
        <li v-if="!query.trim() && !species.length" class="note muted">還沒有物種。輸入名稱，從全台名錄加入。</li>
        <li v-if="!query.trim() && species.length" class="note muted">專案物種（依使用次數）。輸入名稱可搜尋全台名錄。</li>

        <li
          v-for="(o, i) in options"
          :id="optId(i)"
          :key="o.kind === 'project' ? o.species.id : o.taxon.taicolId"
          role="option"
          :aria-selected="i === active"
          :class="{ on: i === active }"
          @mousedown.prevent
          @click="pick(o)"
          @mousemove="active = i"
        >
          <template v-if="o.kind === 'project'">
            <span class="name">{{ o.species.commonName }}</span>
            <i v-if="o.species.scientificName" class="sci">{{ o.species.scientificName }}</i>
            <span class="meta">專案物種<template v-if="o.species.usageCount"> · 已標 {{ o.species.usageCount }}</template></span>
          </template>
          <template v-else>
            <span class="name">{{ o.taxon.commonNameZh ?? o.taxon.scientificName }}</span>
            <i class="sci">{{ o.taxon.scientificName }}</i>
            <span v-if="RANK_LABEL[o.taxon.rank]" class="tag">{{ RANK_LABEL[o.taxon.rank] }}</span>
            <span v-if="o.taxon.isEndemic" class="tag">特有</span>
            <span v-if="o.taxon.protectedLevel" class="tag warn" :title="`保育類第 ${o.taxon.protectedLevel} 級`">保育 {{ o.taxon.protectedLevel }}</span>
            <span v-if="matchedAlias(o.taxon, query)" class="meta">別名：{{ matchedAlias(o.taxon, query) }}</span>
            <span class="meta add">{{ busy ? "加入中…" : "名錄 · 加入專案並選取" }}</span>
          </template>
        </li>

        <li v-if="loading && query.trim()" class="note muted">搜尋名錄中…</li>
        <li v-else-if="query.trim() && !options.length && listed && !error" class="note muted">名錄裡找不到「{{ query.trim() }}」。</li>
        <li v-if="query.trim() && !listed" class="note muted">物種名錄還沒匯入（管理員執行 <code>pnpm cli import-taxa</code>），目前只能選專案物種或手動新增。</li>
        <li v-if="error" class="note err">名錄搜尋失敗：{{ error }}</li>
        <li v-if="failure" class="note err">{{ failure }}</li>

        <li
          v-if="query.trim()"
          :id="optId(options.length)"
          role="option"
          :aria-selected="active === options.length"
          :class="{ on: active === options.length, manual: true }"
          @mousedown.prevent
          @click="addByHand"
          @mousemove="active = options.length"
        >
          <span class="name">＋ 手動新增「{{ query.trim() }}」</span>
          <span class="meta">不在名錄裡時使用</span>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.combo {
  position: relative;
  min-width: 260px;
  /* No flex-basis: the parent is a column, where a basis would become a 320px-tall gap under the input. */
}
.combo input {
  width: 100%;
}
.chosen {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--accent);
  border-radius: 6px;
  background: var(--ok-bg);
}
.menu {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(100% + 4px);
  z-index: 30;
  margin: 0;
  padding: 4px;
  list-style: none;
  max-height: 340px;
  overflow-y: auto;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
}
.menu li[role="option"] {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 8px;
  padding: 7px 10px;
  border-radius: 6px;
  cursor: pointer;
}
.menu li.on {
  background: var(--ok-bg);
}
.menu li.manual {
  border-top: 1px solid var(--line);
  border-radius: 0 0 6px 6px;
  margin-top: 4px;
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
  font-size: 0.75rem;
  color: var(--muted);
}
.meta.add {
  color: var(--accent);
}
.tag {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--corrected-bg);
  color: var(--corrected);
  font-size: 0.7rem;
  font-weight: 600;
}
.tag.warn {
  background: var(--suspect-bg);
  color: var(--suspect);
}
.note {
  padding: 6px 10px;
  font-size: 0.85rem;
}
.note.err {
  color: var(--danger);
}
</style>
