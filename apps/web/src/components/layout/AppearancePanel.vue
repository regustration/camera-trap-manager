<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { THEME_LABEL, THEME_MODES, setTheme, themeMode } from "@/lib/theme";
// "自動" follows the system: say which one it is right now.
const query = window.matchMedia("(prefers-color-scheme: dark)");
const systemDark = ref(query.matches);
const onChange = (e: MediaQueryListEvent) => (systemDark.value = e.matches);
query.addEventListener("change", onChange);
onBeforeUnmount(() => query.removeEventListener("change", onChange));
const emit = defineEmits<{ close: [] }>();
</script>

<template lang="pug">
  section.bg-surface.border.border-accent.rounded-lg.px-5.py-4.mb-4(class="max-w-[460px]" aria-label="外觀")
    header.flex.justify-between.items-center
      h2.m-0(class="text-[1.05rem]") 外觀
      button.link(type="button" @click="emit('close')") 關閉
    p.muted(class="my-1.5") 色彩主題：「自動」會跟隨作業系統的設定。
    p.muted(v-if="themeMode === 'system'" class="my-1.5" role="status") 目前跟隨系統，採用「{{ systemDark ? THEME_LABEL.dark : THEME_LABEL.light }}」。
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
