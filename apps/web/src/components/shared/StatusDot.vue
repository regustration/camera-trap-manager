<script setup lang="ts">
// A status without a box: a 7px dot, a 6px gap and the status name. The name is always shown, so the
// colour is never the only signal. Each page keeps its own wording.
defineProps<{ tone?: "ok" | "pending" | "muted" }>();
</script>

<template>
  <span class="status-dot" :class="`status-dot--${tone ?? 'ok'}`"><slot /></span>
</template>

<style scoped>
.status-dot {
  display: inline-flex; align-items: center; gap: 6px; font-weight: 600; font-size: 13px; color: var(--ui-accent);
}
.status-dot::before { content: ""; background: currentColor; width: 7px; height: 7px; border-radius: 50%; flex: none; }
.status-dot--pending { color: var(--suspect); }
.status-dot--muted { color: var(--ui-muted); }
</style>
