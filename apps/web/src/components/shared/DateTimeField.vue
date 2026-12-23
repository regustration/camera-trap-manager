<script setup lang="ts">
// 日期＋時間（相機當地時間，沒有時區）。取代原生 datetime-local：日期用 DateField（年／月／日加 Naive UI 日曆），
// 時間用同風格的 時：分（：秒）欄位。模型是 `YYYY-MM-DDTHH:mm` 或（有 seconds 時）`YYYY-MM-DDTHH:mm:ss`；
// 還沒填完或不存在的時間為空字串，`state` 說明是空白、填一半、不存在還是完整。
// 以被編輯的紀錄當 key，草稿才不會漏到下一筆。
import { computed, nextTick, ref, watch } from "vue";
import DateField from "./DateField.vue";
import type { DateFieldState } from "@/lib/dates";

const props = defineProps<{ label: string; seconds?: boolean; invalid?: boolean; disabled?: boolean }>();
const emit = defineEmits<{ state: [state: "empty" | "partial" | "invalid" | "valid"] }>();
const value = defineModel<string>({ required: true });

const unit = computed(() => (props.seconds ? (["時", "分", "秒"] as const) : (["時", "分"] as const)));
const MAX = [23, 59, 59];
const day = ref<string | null>(null);
const dayState = ref<DateFieldState>("empty");
const time = ref<string[]>(["", "", ""]);
const box = ref<HTMLDivElement>();

function show(v: string) {
  const [d = "", t = ""] = v.split("T");
  day.value = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  const [h = "", m = "", s = ""] = t.split(":");
  time.value = [h, m, s].map((x) => (x ? String(Number(x)).padStart(2, "0") : ""));
}
const two = (n: string) => n.padStart(2, "0");
function timeOk(): boolean {
  const n = props.seconds ? 3 : 2;
  return time.value.slice(0, n).every((x, i) => x !== "" && Number(x) <= MAX[i]!);
}
const anyTime = () => time.value.slice(0, props.seconds ? 3 : 2).some((x) => x !== "");
const state = computed<"empty" | "partial" | "invalid" | "valid">(() => {
  const dayEmpty = dayState.value === "empty" && !day.value;
  if (dayEmpty && !anyTime()) return "empty";
  if (dayState.value === "invalid" || time.value.some((x, i) => x !== "" && Number(x) > MAX[i]!)) return "invalid";
  return day.value && timeOk() ? "valid" : "partial";
});
function commit() {
  const next = day.value && timeOk() ? `${day.value}T${time.value.slice(0, props.seconds ? 3 : 2).map(two).join(":")}` : "";
  if (next !== value.value) value.value = next;
  emit("state", state.value);
}
show(value.value);
watch(value, (v) => {
  if (v !== "") show(v);
  else if (day.value && timeOk()) show("");
});
watch(day, commit);

function focus(i: number) {
  box.value?.querySelectorAll<HTMLInputElement>(".time input")[i]?.select();
}
function edit(e: Event, i: number) {
  const input = e.target as HTMLInputElement;
  input.value = input.value.replace(/\D/g, "");
  time.value[i] = input.value;
  commit();
  if (i < unit.value.length - 1 && input.value.length === 2) focus(i + 1);
}
function key(e: KeyboardEvent, i: number) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (e.key === "ArrowRight" || e.key === ":" || e.key === "ArrowLeft") {
    e.preventDefault();
    focus(i + (e.key === "ArrowLeft" ? -1 : 1));
  } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    const n = (Number(time.value[i]) || 0) + (e.key === "ArrowUp" ? 1 : -1);
    time.value[i] = two(String(Math.min(MAX[i]!, Math.max(0, n))));
    commit();
    nextTick(() => focus(i));
  }
}
function blur(i: number) {
  if (time.value[i] !== "") time.value[i] = two(time.value[i]!);
}
const bad = computed(() => props.invalid || state.value === "partial" || state.value === "invalid");
</script>

<template>
  <div ref="box" class="datetime-field" role="group" :aria-label="label">
    <DateField v-model="day" :label="label + '日期'" :invalid="bad && state !== 'empty'" :disabled="disabled" @state="dayState = $event; commit()" />
    <div class="time" role="group" :aria-label="label + '時間'" :aria-invalid="bad && state !== 'empty'" :aria-disabled="disabled || undefined">
      <template v-for="(u, i) in unit" :key="u">
        <span v-if="i" aria-hidden="true">:</span>
        <input type="text" inputmode="numeric" autocomplete="off" maxlength="2" :placeholder="u" :aria-label="label + u" :disabled="disabled"
          :value="time[i]" @focus="focus(i)" @click="focus(i)" @input="edit($event, i)" @keydown="key($event, i)" @blur="blur(i)" />
      </template>
    </div>
  </div>
</template>

<style scoped>
.datetime-field { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.datetime-field > :first-child { flex: 1 1 190px; min-width: 190px; }
.time {
  display: flex; align-items: center; gap: 3px; padding: 3px 10px; height: var(--ui-control-h); font-size: 14px;
  color: var(--text); background: var(--ui-paper); border: 1px solid var(--ui-border); border-radius: 9px;
}
.time:hover, .time:focus-within { border-color: var(--accent); }
.time[aria-invalid="true"] { border-color: var(--danger); }
.time[aria-disabled="true"] { opacity: .6; }
.time input {
  width: 2.4ch; height: 26px; padding: 0; text-align: center; border: none; border-radius: 4px;
  font-variant-numeric: tabular-nums; background: transparent; color: inherit;
}
.time input:focus { outline: none; background: var(--accent); color: var(--accent-text); }
.time input::selection { background: transparent; }
</style>
