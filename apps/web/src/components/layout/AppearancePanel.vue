<script setup lang="ts">
import { THEME_LABEL, THEME_MODES, isDark, setTheme, themeMode } from "@/lib/theme";
</script>

<template lang="pug">
  section.mb-4(class="max-w-[460px]" aria-label="外觀")
    p.muted(class="my-1.5") 色彩主題：「自動」會跟隨作業系統的設定。
    p.muted(v-if="themeMode === 'system'" class="my-1.5" role="status") 目前跟隨系統，採用「{{ isDark ? THEME_LABEL.dark : THEME_LABEL.light }}」。
    .flex.gap-2.mt-3(role="radiogroup" aria-label="色彩主題")
      button(
        v-for="m in THEME_MODES"
        :key="m"
        type="button"
        role="radio"
        :class="{ primary: themeMode === m }"
        :aria-checked="themeMode === m"
        @click="setTheme(m)"
      ) {{ THEME_LABEL[m] }}
</template>
