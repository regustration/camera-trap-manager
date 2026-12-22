<script setup lang="ts">
import { computed } from "vue";
import SegmentedChoice from "@/components/shared/SegmentedChoice.vue";
import { THEME_LABEL, THEME_MODES, type ThemeMode, isDark, parseTheme, setTheme, themeMode } from "@/lib/theme";

const options = THEME_MODES.map(value => ({ value, label: THEME_LABEL[value] }));
const mode = computed<string>({ get: () => themeMode.value, set: value => setTheme(parseTheme(value) as ThemeMode) });
</script>

<template lang="pug">
  section.mb-4(class="max-w-[460px]" aria-label="外觀")
    p.muted(class="my-1.5") 色彩主題：「自動」會跟隨作業系統的設定。
    p.muted(v-if="themeMode === 'system'" class="my-1.5" role="status") 目前跟隨系統，採用「{{ isDark ? THEME_LABEL.dark : THEME_LABEL.light }}」。
    .mt-3
      SegmentedChoice(v-model="mode" label="色彩主題" name="theme-mode" :options="options")
</template>
