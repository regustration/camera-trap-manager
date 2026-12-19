<script setup lang="ts">
import { floatNextTo } from "@/lib/floating";
import { onBeforeUnmount, onMounted, ref, watch } from "vue";

export interface CardMenuItem {
  label: string;
  disabled?: boolean;
  title?: string;
  danger?: boolean;
  run: () => void;
}

const props = defineProps<{ items: CardMenuItem[]; label: string }>();

// A vertical "⋯" button that opens a small menu. The menu is position: fixed and placed by Floating UI, so a card or a
// scrolling container never clips it; it follows the button and closes once the button is out of sight.
const open = ref(false);
const btn = ref<HTMLElement | null>(null);
const menu = ref<HTMLElement | null>(null);
let stop: (() => void) | null = null;

watch(menu, (el) => {
  stop?.();
  stop = el && btn.value ? floatNextTo(btn.value, el, { placement: "bottom-end", onHidden: () => (open.value = false) }) : null;
});

function pick(it: CardMenuItem) {
  if (it.disabled) return;
  open.value = false;
  it.run();
}
function onDocClick(e: MouseEvent) {
  const t = e.target as Node;
  if (open.value && !btn.value?.contains(t) && !menu.value?.contains(t)) open.value = false;
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && open.value) {
    open.value = false;
    btn.value?.focus();
  }
}
onMounted(() => {
  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  stop?.();
  document.removeEventListener("click", onDocClick);
  document.removeEventListener("keydown", onKey);
});
</script>

<template lang="pug">
button.kebab(
  ref="btn"
  type="button"
  aria-haspopup="menu"
  :aria-expanded="open"
  :aria-label="props.label"
  title="更多操作"
  @click="open = !open"
)
  svg(viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true")
    circle(cx="12" cy="5" r="2")
    circle(cx="12" cy="12" r="2")
    circle(cx="12" cy="19" r="2")
Teleport(to="body")
  ul.kmenu(v-if="open" ref="menu" role="menu")
    li(v-for="it in props.items" :key="it.label" role="none")
      button(
        type="button"
        role="menuitem"
        :class="{ danger: it.danger }"
        :disabled="it.disabled"
        :title="it.title"
        @click="pick(it)"
      ) {{ it.label }}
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
.kmenu {
  position: fixed;
  top: 0;
  left: 0;
  max-height: var(--float-max-h);
  overflow-y: auto;
  z-index: var(--z-menu);
  min-width: 140px;
  margin: 0;
  padding: 6px;
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);

  button {
    display: block;
    width: 100%;
    padding: 7px 10px;
    border: none;
    background: none;
    text-align: left;
    border-radius: 6px;

    &:hover:not(:disabled) {
      background: var(--ok-bg);
    }
    &.danger:not(:disabled) {
      color: var(--danger);
    }
  }
}
</style>
