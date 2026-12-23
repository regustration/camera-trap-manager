<script setup lang="ts">
// The media page's search bar in one line: applied conditions sit inside the search box, everything else is in a
// panel that floats under the 篩選 button. The panel is hidden rather than removed, so a half-typed date survives it.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { NButton, NInput, NSelect } from "naive-ui";
import DateField from "@/components/shared/DateField.vue";
import { useLayeredEsc } from "@/lib/layeredEsc";
import { dayModel } from "@/lib/dateModel";
import type { DateFieldState } from "@/lib/dates";

type Choice = { label: string; value: string };
type Picked = "camera" | "deployment" | "batch" | "minRating" | "type" | "tagged" | "status";
/** The page's filters, "" meaning no limit. The bar writes into this object. */
type Form = Record<Picked | "species" | "from" | "to" | "q" | "order", string>;

const props = defineProps<{
  form: Form;
  options: Record<Picked | "species", Choice[]>;
  dateInvalid: boolean;
  /** Whether anything differs from the blank form (the text and the order count too). */
  canClear: boolean;
  /** A line at the foot of the panel. */
  note?: string;
}>();
const emit = defineEmits<{ clear: []; fromState: [state: DateFieldState]; toState: [state: DateFieldState] }>();

const SINGLES: Array<{ key: Picked; label: string }> = [
  { key: "camera", label: "相機" },
  { key: "deployment", label: "布設" },
  { key: "batch", label: "批次" },
  { key: "minRating", label: "星等" },
  { key: "type", label: "類型" },
  { key: "tagged", label: "標記" },
  { key: "status", label: "時間狀態" },
];
const ORDERS = [{ label: "新到舊", value: "desc" }, { label: "舊到新", value: "asc" }];

const open = ref(false);
const drop = ref<HTMLElement>();
const toggle = ref<InstanceType<typeof NButton>>();
// composedPath, because a calendar day or a select option can be gone from the page by the time this runs
const outside = (e: PointerEvent) => { if (open.value && drop.value && !e.composedPath().includes(drop.value)) open.value = false; };
onMounted(() => document.addEventListener("pointerdown", outside));
onBeforeUnmount(() => document.removeEventListener("pointerdown", outside));
useLayeredEsc(() => {
  if (!open.value) return;
  if (drop.value?.contains(document.activeElement)) (toggle.value?.$el as HTMLElement | undefined)?.focus();
  open.value = false;
});

const species = computed(() => (props.form.species ? props.form.species.split(",") : []));
const setSpecies = (ids: string[]) => (props.form.species = ids.join(","));
const fromModel = dayModel(() => props.form.from, (v) => (props.form.from = v));
const toModel = dayModel(() => props.form.to, (v) => (props.form.to = v));

const nameOf = (key: Picked | "species", value: string) => props.options[key].find((o) => o.value === value)?.label ?? "…";
const day = (d: string) => d.slice(5).replace("-", "/");

/** The applied conditions, short enough to sit in the search box; `title` says it in full. */
const chips = computed(() => {
  const f = props.form;
  const out: Array<{ key: keyof Form; text: string; title: string; label: string }> = [];
  const add = (key: keyof Form, label: string, text: string, full = text) => out.push({ key, label, text, title: `${label}：${full}` });
  if (species.value.length) {
    const names = species.value.map((id) => nameOf("species", id));
    add("species", "物種", names.length > 1 ? `${names.length} 種物種` : names[0]!, names.join("、"));
  }
  for (const s of SINGLES) if (f[s.key]) add(s.key, s.label, nameOf(s.key, f[s.key]));
  if (f.from) add("from", "起始日期", `${day(f.from)} 起`, f.from);
  if (f.to) add("to", "結束日期", `至 ${day(f.to)}`, f.to);
  return out;
});
const SHOWN = 3;
</script>

<template>
  <div class="searchbar" role="search" aria-label="搜尋條件">
    <slot />
    <NInput :value="form.q" class="searchbar__text" size="small" clearable :maxlength="100" placeholder="搜尋檔名或備註" :input-props="{ 'aria-label': '檔名或備註' }" @update:value="(v: string) => (form.q = v)">
      <template v-if="chips.length" #prefix>
        <span class="searchbar__chips">
          <button v-for="c in chips.slice(0, SHOWN)" :key="c.key" type="button" class="searchbar__chip" :title="c.title" :aria-label="`移除${c.label}條件`" @mousedown.prevent @click.stop="form[c.key] = ''">{{ c.text }} <b aria-hidden="true">×</b></button>
          <button v-if="chips.length > SHOWN" type="button" class="searchbar__chip" :aria-label="`還有 ${chips.length - SHOWN} 項條件`" @click.stop="open = true">+{{ chips.length - SHOWN }}</button>
        </span>
      </template>
    </NInput>
    <div ref="drop" class="searchbar__drop">
      <NButton ref="toggle" size="small" secondary :type="open || chips.length ? 'primary' : 'default'" :aria-expanded="open" aria-controls="search-filters" @click="open = !open">篩選{{ chips.length ? ` ${chips.length}` : "" }} {{ open ? "▴" : "▾" }}</NButton>
      <div v-show="open" id="search-filters" class="searchbar__panel" role="dialog" aria-label="篩選條件">
        <NSelect class="searchbar__wide" :value="species" size="small" multiple filterable clearable max-tag-count="responsive" placeholder="物種（可多選）" aria-label="物種" :options="options.species" :to="false" @update:value="setSpecies" />
        <NSelect v-for="s in SINGLES" :key="s.key" :value="form[s.key] || null" size="small" clearable :placeholder="s.label" :aria-label="s.label" :options="options[s.key]" :consistent-menu-width="false" :to="false" @update:value="(v: string | null) => (form[s.key] = v ?? '')" />
        <div class="searchbar__wide searchbar__dates">
          <span aria-hidden="true">從</span>
          <DateField v-model="fromModel" inline label="從" :invalid="dateInvalid" @state="emit('fromState', $event)" />
          <span aria-hidden="true">到</span>
          <DateField v-model="toModel" inline label="到" :invalid="dateInvalid" @state="emit('toState', $event)" />
        </div>
        <p v-if="note" class="muted searchbar__note">{{ note }}</p>
        <button type="button" class="link searchbar__clear" :disabled="!canClear" @click="emit('clear')">清除篩選</button>
      </div>
    </div>
    <NSelect :value="form.order" class="searchbar__order" size="small" aria-label="排序" :options="ORDERS" @update:value="(v: string) => (form.order = v)" />
  </div>
</template>

<style scoped>
.searchbar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
}
.searchbar__text {
  flex: 1;
  min-width: 0;
}
.searchbar__order {
  flex: none;
  width: 96px;
}
.searchbar__drop {
  flex: none;
}
/* positioned against the whole bar, so it stays on screen however narrow the page is */
.searchbar__panel {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: var(--z-panel);
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  width: min(440px, 100%);
  padding: 8px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.35);
}
.searchbar__wide {
  grid-column: 1 / -1;
}
.searchbar__dates {
  --ui-control-h: 28px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  font-size: 0.85rem;
}
.searchbar__dates :deep(.date-field) {
  padding-block: 0;
  font-size: 13px;
}
.searchbar__dates :deep(.date-field input) {
  height: 22px;
}
.searchbar__dates :deep(.date-field .n-button) {
  width: 24px;
  height: 24px;
}
.searchbar__note {
  grid-column: 1 / 3;
  align-self: center;
  margin: 0;
  font-size: 0.8rem;
}
.searchbar__clear {
  grid-column: 3;
  justify-self: end;
}
.searchbar__chips {
  display: flex;
  gap: 4px;
  margin-right: 4px;
}
.searchbar__chip {
  flex: none;
  padding: 0 8px;
  border: none;
  border-radius: 999px;
  background: var(--ok-bg);
  color: var(--ok);
  font-size: 0.78rem;
  font-weight: 600;
  line-height: 20px;
  white-space: nowrap;
}
/* a phone has no room for chips beside the text: the count on the button says how many, the panel clears them */
@media (max-width: 600px) {
  /* the files / events switch takes a line of its own */
  .searchbar {
    flex-wrap: wrap;
  }
  .searchbar__chips {
    display: none;
  }
}
</style>
