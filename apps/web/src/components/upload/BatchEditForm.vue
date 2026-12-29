<script setup lang="ts">
// Inline editor for a batch's name, days and camera. State and the save itself belong to BatchesPanel.
import { NButton, NInput } from "naive-ui";
import DateField from "@/components/shared/DateField.vue";
import type { Camera, ProjectBatch } from "@/api";
import PlacementFields from "./PlacementFields.vue";
import type { DateFieldState } from "@/lib/dates";

defineProps<{
  batch: ProjectBatch;
  busy: boolean;
  error: { field: "name" | "retrievedOn" | "startedOn" | "save"; message: string } | null;
  cameras: Camera[];
}>();
const emit = defineEmits<{ state: [state: DateFieldState]; startState: [state: DateFieldState]; touch: []; save: []; cancel: [] }>();
const startedOn = defineModel<string | null>("startedOn", { required: true });
const cameraId = defineModel<string>("cameraId", { required: true });
const name = defineModel<string>("name", { required: true });
const retrievedOn = defineModel<string | null>("retrievedOn", { required: true });
</script>

<template lang="pug">
  form.edit(novalidate @submit.prevent="emit('save')" @keydown.esc.stop="emit('cancel')")
    .edit__field
      label(:for="`batch-name-${batch.id}`") 名稱
      NInput(
        :input-props="{ id: `batch-name-${batch.id}`, maxlength: 60 }"
        v-model:value="name"
        :status="error?.field === 'name' ? 'error' : undefined"
        :disabled="busy"
        @update:value="emit('touch')"
      )
      p.err.small(v-if="error?.field === 'name'" role="alert") {{ error.message }}
    .edit__field
      span.edit__label 回收日
      DateField(
        label="回收日"
        v-model="retrievedOn"
        :disabled="busy"
        :invalid="error?.field === 'retrievedOn'"
        @state="emit('state', $event)"
        @update:model-value="emit('touch')"
      )
      p.err.small(v-if="error?.field === 'retrievedOn'" role="alert") {{ error.message }}
    .edit__placement
      PlacementFields(
        v-model:started-on="startedOn"
        v-model:camera-id="cameraId"
        :cameras="cameras"
        :disabled="busy"
        @state="emit('startState', $event)"
        @update:started-on="emit('touch')"
        @update:camera-id="emit('touch')"
      )
      p.err.small(v-if="error?.field === 'startedOn'" role="alert") {{ error.message }}
    .edit__buttons
      NButton(type="primary" attr-type="submit" :loading="busy" :disabled="busy") 儲存
      NButton(:disabled="busy" @click="emit('cancel')") 取消
    p.err.small(v-if="error?.field === 'save'" role="alert") {{ error.message }}（可修正後再按儲存重試）
</template>

<style scoped>
.edit {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 12px;
  margin: 8px 0 0;
}
.edit__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: min(100%, 260px);
}
.edit__field label,
.edit__label {
  font-size: 0.93rem;
  font-weight: 600;
}
.edit__field .err {
  margin: 0;
}
.edit__placement .err {
  margin: 4px 0 0;
}
.edit__buttons {
  display: flex;
  gap: 8px;
  align-self: flex-end;
}
.small {
  font-size: 0.93rem;
}
.err {
  color: var(--danger);
}
</style>
