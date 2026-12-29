<script setup lang="ts">
// This placement of a card: the day the camera was set out and which camera it was. The parent offers the defaults
// (the previous card's collection day and camera); a person changes what was different this time.
import { computed, defineAsyncComponent, ref } from "vue";
import type { Camera } from "@/api";
import DateField from "@/components/shared/DateField.vue";
import { dayUnfinished } from "@/lib/dateModel";
import type { DateFieldState } from "@/lib/dates";
const UiSelect = defineAsyncComponent(() => import("@/components/shared/UiSelect.vue"));

const props = defineProps<{ cameras: Camera[]; disabled?: boolean }>();
const emit = defineEmits<{ state: [state: DateFieldState] }>();
const startedOn = defineModel<string | null>("startedOn", { required: true });
const cameraId = defineModel<string>("cameraId", { required: true });
const state = ref<DateFieldState>("valid");
const options = computed(() => props.cameras.map((c) => ({ value: c.id, label: c.name })));

function onState(s: DateFieldState) {
  state.value = s;
  emit("state", s);
}
</script>

<template lang="pug">
  .placement
    .placement__field
      span 開始日
      DateField(v-model="startedOn" label="開始日" :disabled="disabled" :invalid="dayUnfinished(state)" @state="onState")
    .placement__field
      span 相機
      UiSelect(:model-value="cameraId" label="相機" placeholder="選擇相機" :disabled="disabled" :options="options" @update:model-value="(v: string) => (cameraId = v)")
</template>

<style scoped>
.placement {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
}
.placement__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: min(100%, 11rem);
}
</style>
