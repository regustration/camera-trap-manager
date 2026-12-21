<script setup lang="ts">
// The Naive UI calendar panel on its own, so DateField can load it only when a calendar is opened.
import { NDatePicker } from "naive-ui";

defineProps<{ value: string | null }>();
const emit = defineEmits<{ pick: [day: string | null] }>();
</script>

<template>
  <NDatePicker panel type="date" :formatted-value="value" value-format="yyyy-MM-dd" :actions="['now']"
    @update:formatted-value="emit('pick', $event)"/>
</template>
