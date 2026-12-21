<script setup lang="ts">
import { computed, watchEffect } from "vue";
import { darkTheme, dateZhTW, NConfigProvider, zhTW } from "naive-ui";
import { createUiTheme } from "@/lib/uiTheme";

const props = defineProps<{ dark: boolean }>();
const theme = computed(() => createUiTheme(props.dark));

// Mount once per entry point. Teleported menus outside #app need these too.
watchEffect(() => {
  const root = document.documentElement.style;
  for (const [key, value] of Object.entries(theme.value.css)) root.setProperty(key, value);
});
</script>

<template>
  <NConfigProvider abstract preflight-style-disabled :locale="zhTW" :date-locale="dateZhTW"
    :theme="dark ? darkTheme : null" :theme-overrides="theme.overrides">
    <slot />
  </NConfigProvider>
</template>
