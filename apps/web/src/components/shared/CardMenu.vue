<script setup lang="ts">
// 垂直「⋯」按鈕開出的小選單（Naive UI NDropdown）。定位、翻轉、跟隨按鈕、點外面或 Esc 關閉都由 NDropdown 處理；
// Esc 關閉後焦點回到按鈕。危險項目用 danger 色，停用項目不能點，title 仍可顯示原因。
import { NDropdown, type DropdownOption } from "naive-ui";
import { computed, h, ref } from "vue";

export interface CardMenuItem {
  label: string;
  disabled?: boolean;
  title?: string;
  danger?: boolean;
  run: () => void;
}

const props = defineProps<{ items: CardMenuItem[]; label: string }>();

const open = ref(false);
const btn = ref<HTMLElement | null>(null);

const options = computed<DropdownOption[]>(() =>
  props.items.map((it, i) => ({
    key: i,
    label: it.danger ? () => h("span", { class: "kmenu-danger" }, it.label) : it.label,
    disabled: it.disabled,
    props: it.title ? { title: it.title } : undefined,
  })),
);

function onSelect(key: number) {
  const it = props.items[key];
  open.value = false;
  if (it && !it.disabled) it.run();
}
function onShow(v: boolean) {
  open.value = v;
  if (!v) btn.value?.focus({ preventScroll: true }); // Esc and 選了項目後，焦點都回到按鈕
}
</script>

<template>
  <NDropdown :show="open" trigger="manual" placement="bottom-end" :options="options" @select="onSelect" @clickoutside="onShow(false)" @update:show="onShow">
    <button
      ref="btn"
      class="kebab"
      type="button"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-label="props.label"
      title="更多操作"
      @click="open = !open"
      @keydown.esc="onShow(false)"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
        <circle cx="12" cy="5" r="2" />
        <circle cx="12" cy="12" r="2" />
        <circle cx="12" cy="19" r="2" />
      </svg>
    </button>
  </NDropdown>
</template>

<style scoped lang="scss">
.kebab {
  display: inline-grid;
  place-items: center;
  padding: 4px 6px;
  color: var(--muted);

  &:hover:not(:disabled),
  &[aria-expanded="true"] {
    color: var(--accent);
    border-color: var(--accent);
  }
}
</style>

<style lang="scss">
.kmenu-danger {
  color: var(--danger);
}
</style>
