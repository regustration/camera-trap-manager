<script setup lang="ts">
// Inline editor for a batch's name, days and camera. State and the save itself belong to BatchesPanel.
import { NButton, NInput } from "naive-ui";
import { computed, defineAsyncComponent } from "vue";
import DateField from "@/components/shared/DateField.vue";
import type { Camera, ProjectBatch } from "@/api";
import type { DateFieldState } from "@/lib/dates";

const UiSelect = defineAsyncComponent(() => import("@/components/shared/UiSelect.vue"));

const props = defineProps<{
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
const cameraOptions = computed(() => props.cameras.map((c) => ({ value: c.id, label: c.name })));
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
      span.edit__label 相機
      UiSelect(
        :model-value="cameraId"
        label="相機"
        placeholder="選擇相機"
        :disabled="busy"
        :options="cameraOptions"
        @update:model-value="(v: string) => { cameraId = v; emit('touch'); }"
      )
    .edit__field.edit__start
      span.edit__label 開始日
      DateField(
        label="開始日"
        v-model="startedOn"
        :disabled="busy"
        :invalid="error?.field === 'startedOn'"
        @state="emit('startState', $event)"
        @update:model-value="emit('touch')"
      )
      p.err.small(v-if="error?.field === 'startedOn'" role="alert") {{ error.message }}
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
    .edit__buttons
      NButton(type="primary" attr-type="submit" :loading="busy" :disabled="busy") 儲存
      NButton(:disabled="busy" @click="emit('cancel')") 取消
    p.err.small(v-if="error?.field === 'save'" role="alert") {{ error.message }}（可修正後再按儲存重試）
</template>

<style scoped>
/* name + camera, then the two days; the buttons sit to the right of the whole form */
.edit {
  display: grid;
  grid-template-columns: minmax(0, 260px) minmax(0, 260px) 1fr;
  align-items: start;
  gap: 12px;
  margin: 8px 0 0;
}
.edit__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.edit__start {
  grid-column: 1; /* the two days share the second line */
}
.edit__field label,
.edit__label {
  font-size: 0.93rem;
  font-weight: 600;
}
.edit__field .err {
  margin: 0;
}
.edit__buttons {
  display: flex;
  gap: 8px;
  grid-column: 3;
  grid-row: 2;
  align-self: end;
  justify-self: end;
}
.edit > p {
  grid-column: 1 / -1;
}
@media (max-width: 720px) {
  .edit {
    grid-template-columns: minmax(0, 1fr);
  }
  .edit__buttons {
    grid-column: 1;
    grid-row: auto;
  }
}
.small {
  font-size: 0.93rem;
}
.err {
  color: var(--danger);
}
</style>
