<script setup lang="ts">
import { dismissToast, toasts } from "@/lib/toast";
</script>

<template lang="pug">
  .toasts(aria-live="polite")
    transition-group(name="toast")
      button.toast(v-for="t in toasts" :key="t.id" type="button" :class="t.kind" title="點一下關閉" @click="dismissToast(t.id)" role="status") {{ t.text }}
</template>

<style scoped>
.toasts {
  position: fixed;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  z-index: var(--z-toast); /* above dialogs' page, below nothing: a toast may fire right after a dialog closes */
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: min(520px, 92vw);
  pointer-events: none;
}
.toast {
  pointer-events: auto;
  max-width: 100%;
  padding: 10px 16px;
  border: 1px solid color-mix(in srgb, var(--accent) 55%, var(--line));
  border-radius: 10px;
  background: color-mix(in srgb, var(--accent) 16%, var(--surface));
  color: var(--text);
  font: inherit;
  font-size: 0.9rem;
  line-height: 1.45;
  text-align: left;
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.35);
}
.toast.error {
  border-color: var(--danger);
  background: color-mix(in srgb, var(--danger) 16%, var(--surface));
}
.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s, transform 0.2s;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(10px);
}
</style>
