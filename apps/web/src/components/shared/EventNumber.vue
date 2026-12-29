<script setup lang="ts">
// An event's number inside its batch: a # icon and the number, zero-padded to at least three digits. Colour and size
// are inherited.
defineProps<{ n: number }>();
</script>

<template>
  <span class="num" :title="`事件編號 ${n}`">
    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true">
      <path d="M5 9h15M4 15h15M10 4 8 20M16 4l-2 16" />
    </svg>
    <span class="num__sr">事件編號</span>
    {{ String(n).padStart(3, "0") }}
  </span>
</template>

<style scoped>
.num {
  font-variant-numeric: tabular-nums; /* every number is as wide as the next */
  display: inline-flex;
  align-items: center;
  gap: 2px;
  white-space: nowrap;
}
.num__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
