<script setup lang="ts">
// Short status messages, shown by Naive UI's message layer. toast() in lib/toast.ts keeps its call signature and
// queues here; the bridge moves each queued toast into one NMessage, so a message is shown exactly once.
import { NMessageProvider } from "naive-ui";
import ToastBridge from "./ToastBridge.vue";
</script>

<template>
  <NMessageProvider placement="bottom" :max="4" :container-style="{ bottom: '24px' }">
    <ToastBridge />
  </NMessageProvider>
</template>
