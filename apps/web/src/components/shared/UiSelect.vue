<script setup lang="ts">
// 取代原生 <select> 的下拉（Naive UI NSelect）。模型是字串；選項為 { value, label, disabled? }。
// 與原生一樣不可清除、不可輸入搜尋；label 外面的 <label> 仍可帶 aria-label 給讀屏。
import { NSelect, type SelectOption } from "naive-ui";
import { computed, ref } from "vue";

export interface UiOption {
  value: string;
  label: string;
  disabled?: boolean;
}
const props = defineProps<{ options: UiOption[]; label?: string; placeholder?: string; disabled?: boolean; invalid?: boolean }>();
const value = defineModel<string>({ required: true });
// 選單開關自己管：在對話框裡 Esc 要先關選單、不能連對話框一起關（見 lib/layeredEsc）。
const show = ref(false);
function onEsc(e: KeyboardEvent) {
  if (!show.value) return;
  show.value = false;
  e.preventDefault();
  e.stopPropagation();
}
// A native modal <dialog> covers the whole page, so a menu placed in <body> (the default) opens unseen behind it.
const wrap = ref<HTMLElement | null>(null);
const host = ref<HTMLElement>();
function onShow(v: boolean) {
  if (v) host.value = wrap.value?.closest("dialog") ?? undefined;
  show.value = v;
}
const shown = computed(() => (props.options.some((o) => o.value === value.value) ? value.value : null));
</script>

<template>
  <div ref="wrap" class="ui-select-wrap" @keydown.esc="onEsc">
  <NSelect
    class="ui-select"
    :value="shown"
    :show="show"
    :options="(options as SelectOption[])"
    :aria-label="label"
    :placeholder="placeholder ?? '請選擇'"
    :disabled="disabled"
    :status="invalid ? 'error' : undefined"
    :consistent-menu-width="false"
    :to="host"
    @update:show="onShow"
    @update:value="(v: string | null) => v !== null && (value = v)"
  />
  </div>
</template>

<style>
.ui-select-wrap { width: 100%; }
.ui-select { min-width: 160px; width: 100%; }
</style>
