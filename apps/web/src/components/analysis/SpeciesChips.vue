<script setup lang="ts">
// What one file shows, as the chips of the media page (one per species, "×n" for more than one), with the report's badges.
import { badgeSvg, speciesBadges } from "@ctm/core/report";

defineProps<{ contents: Array<{ kind: "animal" | "human" | "vehicle"; name: string; count: number; alien: boolean; protectedLevel: "I" | "II" | "III" | null }> }>();
</script>

<template lang="pug">
  ul.chips(aria-label="影像中的紀錄")
    li.chip(v-for="c in contents" :key="c.name" :class="c.kind")
      | {{ c.name }}
      span.mark(v-for="b in speciesBadges(c)" :key="b.text" :class="b.kind" :title="b.title" role="img" :aria-label="b.title" v-html="badgeSvg(b)")
      span(v-if="c.kind === 'animal' && c.count > 1") ×{{ c.count }}
</template>

<style scoped>
.chips { display: flex; flex: 1 0 100%; flex-wrap: wrap; gap: 5px; margin: 0; padding: 0; list-style: none; }
.chip { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px; font-size: 0.9rem; font-weight: 600; background: var(--ok-bg); color: var(--ok); }
.chip.human, .chip.vehicle { background: var(--corrected-bg); color: var(--corrected); }
.mark { display: inline-block; line-height: 0; }
.mark.alien { color: var(--alien); }
.mark.protected { color: var(--protected); }
</style>
