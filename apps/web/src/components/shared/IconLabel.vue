<script setup lang="ts">
// An icon next to a label, centred on one line with a 6px gap. Put it inside a button's default slot.
</script>

<template>
  <span class="icon-label"><slot /></span>
</template>

<style scoped>
.icon-label { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }
</style>
