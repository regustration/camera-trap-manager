<script setup lang="ts">
import { THEME_LABEL, THEME_MODES, setTheme, themeMode } from "@/lib/theme";
</script>

<template lang="pug">
  section.bg-surface.border.border-accent.rounded-lg.px-5.py-4.mb-4(class="max-w-[460px]" aria-label="外觀")
    h2.m-0(class="text-[1.05rem]") 外觀
    p.muted(class="my-1.5") 色彩主題：「自動」會跟隨作業系統的設定。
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
