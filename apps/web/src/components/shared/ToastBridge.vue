<script setup lang="ts">
import { watch } from "vue";
import { useMessage } from "naive-ui";
import { dismissToast, toastLifetime, toasts } from "@/lib/toast";

const message = useMessage();
const shown = new Set<number>();

watch(
  toasts,
  (list) => {
    for (const t of list) {
      if (shown.has(t.id)) continue;
      shown.add(t.id);
      // role="status" comes from the message layer; errors use the error variant and can be closed by click.
      (t.kind === "error" ? message.error : message.success)(t.text, {
        duration: toastLifetime(t.text),
        closable: true,
        onAfterLeave: () => dismissToast(t.id),
      });
    }
  },
  { deep: true, immediate: true },
);
</script>

<template><span hidden /></template>
