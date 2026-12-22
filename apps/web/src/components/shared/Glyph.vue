<script setup lang="ts">
const paths = {
  camera: "M3 7h4l2-3h6l2 3h4a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  moon: "M21 14A9.5 9.5 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z",
  expand: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
  shrink: "M9 3v6H3m12-6v6h6M3 15h6v6m12-6h-6v6",
  tag: "M3 3h9l10 10-9 9L3 12ZM9 8a1 1 0 1 0-2 0 1 1 0 1 0 2 0",
  calendar: "M4 5h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V6q0-1 1-1M3 10h18M8 3v4m8-4v4",
  pin: "M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  sd: "M4 21V8l5-5h10v18ZM10 7v3m3-3v3m3-3v3",
  battery: "M2 6h18v12H2zM23 10v4M6 12h10",
  check: "M4 12l5 5L20 6",
  next: "M9 5l7 7-7 7",
  back: "M20 12H4m7-7-7 7 7 7",
  edit: "M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
  close: "M6 6l12 12M6 18 18 6",
  layers: "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
};
defineProps<{ name: keyof typeof paths; size?: number }>();
</script>
<template>
  <svg :width="size || 18" :height="size || 18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name]" />
  </svg>
</template>
