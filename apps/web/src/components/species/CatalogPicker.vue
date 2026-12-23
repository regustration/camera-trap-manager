<script setup lang="ts">
// Search the national species list and pick one from a dropdown. The list is placed by Floating UI, so a dialog that
// scrolls never clips it. Arrow keys move, Enter picks, Esc closes the list (and only the list: the dialog stays).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { Species, TaxonHit } from "@/api";
import { floatNextTo } from "@/lib/floating";
import { alreadyInProject, matchedAlias } from "@/lib/species/speciesPick";
import { catalogSize, useTaxaSearch } from "@/lib/species/useTaxaSearch";

const props = defineProps<{ species: Species[]; staged: TaxonHit[]; busy: boolean }>();
const emit = defineEmits<{ pick: [hit: TaxonHit] }>();
const query = defineModel<string>({ default: "" });

const { hits, loading, error, search } = useTaxaSearch(12);
const listed = ref(true);
onMounted(async () => (listed.value = (await catalogSize()) > 0));
watch(query, (q) => {
  search(q);
  active.value = 0;
  open.value = true;
});

const fresh = computed(() =>
  hits.value.filter((h) => !alreadyInProject(h, props.species) && !props.staged.some((x) => x.taicolId === h.taicolId)),
);
const hiddenCount = computed(() => hits.value.length - fresh.value.length);
const hasText = computed(() => query.value.trim() !== "");
const open = ref(false);
const active = ref(0);
const showList = computed(() => open.value && hasText.value && listed.value);

const input = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);
let stop: (() => void) | null = null;
watch(list, (el) => {
  stop?.();
  stop = el && input.value ? floatNextTo(input.value, el, { placement: "bottom-start", sameWidth: true, onHidden: () => (open.value = false) }) : null;
});
onBeforeUnmount(() => stop?.());

function pick(h: TaxonHit) {
  if (props.busy) return;
  emit("pick", h);
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && showList.value) {
    e.preventDefault(); // not the dialog's own Esc
    open.value = false;
    return;
  }
  if (!fresh.value.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    open.value = true;
    const n = fresh.value.length;
    active.value = (active.value + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
    nextTick(() => list.value?.querySelector(".on")?.scrollIntoView({ block: "nearest" }));
  } else if (e.key === "Enter" && showList.value) {
    e.preventDefault();
    const h = fresh.value[active.value];
    if (h) pick(h);
  }
}
defineExpose({ focus: () => input.value?.focus() });
</script>

<template lang="pug">
.picker
  input(
    ref="input"
    v-model="query"
    type="text"
    role="combobox"
    aria-label="搜尋物種名錄"
    aria-autocomplete="list"
    aria-controls="catalog-list"
    :aria-expanded="showList"
    :aria-activedescendant="showList && fresh.length ? `catalog-opt-${active}` : undefined"
    placeholder="輸入中文名或學名搜尋，例如：石虎、水鹿、Lophura"
    autocomplete="off"
    @focus="open = true"
    @click="open = true"
    @keydown="onKey"
  )
  p.muted.small(v-if="!listed")
    | 物種名錄還沒匯入。請管理員在伺服器執行&#32;
    code pnpm cli import-taxa
    | 。
  ul#catalog-list(v-if="showList" ref="list" role="listbox")
    li.row.muted.small(v-if="loading && !fresh.length" role="presentation") 搜尋中…
    li.row.err.small(v-else-if="error" role="alert") 搜尋失敗：{{ error }}
    li.row.muted.small(v-else-if="!fresh.length" role="presentation") {{ hiddenCount ? "符合的物種都已經在這個專案裡，或已經選好了。" : "名錄裡找不到這個名稱，可以用下方表單手動新增。" }}
    li.opt(
      v-for="(h, i) in fresh"
      :id="`catalog-opt-${i}`"
      :key="h.taicolId"
      role="option"
      :aria-selected="i === active"
      :class="{ on: i === active }"
      @mousedown.prevent
      @mouseenter="active = i"
      @click="pick(h)"
    )
      div
        strong {{ h.commonNameZh ?? h.scientificName }}
        i.muted {{ h.scientificName }}
        span.pill(v-if="h.rank === 'Subspecies'") 亞種
        span.pill(v-if="h.isEndemic") 特有
        span.pill.alien(v-if="h.isAlien") 外來種
        span.pill.warn(v-if="h.protectedLevel") 保育 {{ h.protectedLevel }}
        span.muted.small(v-if="matchedAlias(h, query)") 別名：{{ matchedAlias(h, query) }}
        .muted.small
          | {{ [h.className, h.orderName, h.familyName].filter(Boolean).join(" › ") }}
          template(v-if="!h.gbifKey") · 無 GBIF 對應
</template>

<style scoped lang="scss">
.picker input {
  width: 100%;
}
#catalog-list {
  position: fixed;
  top: 0;
  left: 0;
  z-index: var(--z-menu);
  max-height: min(340px, var(--float-max-h, 340px));
  overflow-y: auto;
  margin: 0;
  padding: 4px;
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);

  .row {
    padding: 8px 10px;
  }
  .opt {
    padding: 7px 10px;
    border-radius: 6px;
    cursor: pointer;

    &.on {
      background: var(--ok-bg);
    }
    div {
      overflow-wrap: anywhere;
    }
    i {
      margin-left: 8px;
    }
  }
}
.err {
  color: var(--danger);
}
.pill {
  margin-left: 6px;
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
.small {
  font-size: 0.9rem;
}
</style>
