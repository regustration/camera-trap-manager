<script setup lang="ts">
// A plain calendar day typed as year / month / day in one frame, with a Naive UI calendar beside it.
// The model is `YYYY-MM-DD` or null; it is null while the text is incomplete or impossible, and `state`
// says which. Segments keep what the user typed, so a half-typed date is never rewritten. Key the field
// by the record being edited, so a draft never leaks into the next record.
import { defineAsyncComponent, nextTick, ref, watch } from "vue";
import { NButton, NPopover } from "naive-ui";
import Glyph from "./Glyph.vue";
import { type DateFieldState, dateFieldState, isoDate } from "@/lib/dates";

// The calendar (date-fns and its panel) is a large dependency: fetch it on first open.
const DateCalendar = defineAsyncComponent(() => import("./DateCalendar.vue"));
// `inline` keeps the calendar next to the field, so a panel that closes on outside clicks counts it as inside.
const props = defineProps<{ label: string; invalid?: boolean; disabled?: boolean; inline?: boolean }>();
const emit = defineEmits<{ state: [state: DateFieldState] }>();
const value = defineModel<string | null>({ required: true });
const labels = ["年", "月", "日"] as const;
const open = ref(false);
const fields = ref<HTMLDivElement>();
const parts = ref(["", "", ""]);
const state = ref<DateFieldState>("empty");

function display(day: string | null) {
  parts.value = day ? day.split("-").map(n => String(Number(n))) : ["", "", ""];
  state.value = dateFieldState(parts.value);
  emit("state", state.value);
}
function read() {
  const [year = "", month = "", day = ""] = parts.value;
  return isoDate(year, month, day);
}
function commit() {
  state.value = dateFieldState(parts.value);
  value.value = read();
  emit("state", state.value);
}
display(value.value);
// Keep incomplete text while the user types. Only external changes replace the segments.
watch(value, day => { if (day !== read()) display(day); });

function focus(index: number) {
  fields.value?.querySelectorAll("input")[index]?.select();
}
function edit(event: Event, index: number) {
  const input = event.target as HTMLInputElement;
  input.value = input.value.replace(/\D/g, "");
  parts.value[index] = input.value;
  commit();
  if (index < 2 && input.value.length === input.maxLength) focus(index + 1);
}
function step(e: KeyboardEvent, i: number) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (["ArrowRight", "/", "-"].includes(e.key) || e.key === "ArrowLeft") {
    e.preventDefault();
    focus(i + (e.key === "ArrowLeft" ? -1 : 1));
  } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    const min = i === 0 ? 1000 : 1;
    const y = Number(parts.value[0]) || new Date().getFullYear();
    const m = Number(parts.value[1]) || 1;
    const max = i === 0 ? 9999 : i === 1 ? 12 : new Date(Date.UTC(y, m, 0)).getUTCDate();
    const n = (Number(parts.value[i]) || (i === 0 ? y : 0)) + (e.key === "ArrowUp" ? 1 : -1);
    parts.value[i] = String(Math.min(max, Math.max(min, n)));
    commit();
    nextTick(() => focus(i));
  }
}
function choose(day: string | null) {
  if (!day) return;
  display(day);
  value.value = day;
  open.value = false;
  nextTick(() => fields.value?.querySelector("button")?.focus());
}
function paste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData("text").trim() ?? "";
  if (/^\d{1,4}$/.test(text)) return;
  e.preventDefault();
  const match = /^(\d{4})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(\d{1,2})$/.exec(text);
  if (match) {
    parts.value = match.slice(1);
    commit();
  }
}
const bad = () => props.invalid || state.value === "partial" || state.value === "invalid";
</script>

<template>
  <div ref="fields" class="date-field" role="group" :aria-label="label" :aria-invalid="bad()"
    :aria-disabled="disabled || undefined" @keydown.esc="open = false">
    <template v-for="(part, i) in labels" :key="part">
      <span v-if="i" aria-hidden="true">/</span>
      <input type="text" inputmode="numeric" autocomplete="off" :aria-label="label + part" :disabled="disabled"
        :value="parts[i]" :placeholder="part" :maxlength="i ? 2 : 4"
        @focus="focus(i)" @click="focus(i)" @input="edit($event, i)" @keydown="step($event, i)" @paste="paste"/>
    </template>
    <NPopover v-model:show="open" trigger="click" placement="bottom-end" :to="inline ? false : undefined" :show-arrow="false" :style="{ padding: '0' }">
      <template #trigger>
        <NButton text type="primary" :disabled="disabled" :aria-label="'選擇' + label" :aria-expanded="open">
          <Glyph name="calendar"/>
        </NButton>
      </template>
      <div @keydown.esc.stop="open = false">
        <DateCalendar :value="value" @pick="choose"/>
      </div>
    </NPopover>
  </div>
</template>

<style scoped>
.date-field {
  display: flex; align-items: center; gap: 3px; width: 100%; padding: 3px 6px 3px 10px;
  height: var(--ui-control-h); font-size: 15px; color: var(--text); background: var(--ui-paper);
  border: 1px solid var(--ui-border); border-radius: 9px;
}
.date-field:hover, .date-field:focus-within { border-color: var(--accent); }
.date-field[aria-invalid="true"] { border-color: var(--danger); }
.date-field[aria-disabled="true"] { opacity: .6; }
.date-field input {
  text-align: center; width: 2.4ch; height: 26px; padding: 0; border: none; border-radius: 4px;
  font-variant-numeric: tabular-nums; background: transparent; color: inherit;
}
.date-field input:first-child { width: 4.5ch; }
.date-field input:focus { outline: none; background: var(--accent); color: var(--accent-text); }
.date-field input::selection { background: transparent; }
.date-field .n-button { margin-left: auto; width: 30px; height: 30px; }
</style>
