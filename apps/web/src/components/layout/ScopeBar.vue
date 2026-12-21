<script setup lang="ts">
// Which deployment (and, where it applies, which SD card) the page below shows. It used to sit in the sidebar and
// followed the person to every page; now it sits on the pages whose data it chooses. Pages that answer for the whole
// project (dashboard, search, statistics, map, report) never show it, so they cannot inherit a pick made elsewhere.
import { computed, defineAsyncComponent } from "vue";
import type { DeploymentSummary, ProjectBatch } from "@/api";
import { ALL_BATCHES, CURATION_LABEL, batchTitle } from "@/lib/batches";
const UiSelect = defineAsyncComponent(() => import("@/components/shared/UiSelect.vue"));

const props = defineProps<{
  deployments: DeploymentSummary[];
  deploymentId: string;
  batches: ProjectBatch[];
  batchId: string;
  /** The upload page only needs the destination deployment. */
  deploymentOnly?: boolean;
}>();
const emit = defineEmits<{ "select-deployment": [id: string]; "select-batch": [id: string] }>();

const deploymentOptions = computed(() =>
  props.deployments.map((d) => ({ value: d.id, label: `${d.cameraName}${d.locationName ? ` · ${d.locationName}` : ""}（${d.mediaCount}）` })),
);
const batchOptions = computed(() => [
  { value: ALL_BATCHES, label: `全部批次（${props.batches.length}）` },
  ...props.batches.map((b) => ({ value: b.id, label: batchOption(b) })),
]);
const batchOption = (b: ProjectBatch) =>
  `${batchTitle(b)}${b.curation === "IN_PROGRESS" ? "" : `（${CURATION_LABEL[b.curation]}）`}${b.untaggedEventCount ? ` · 待標 ${b.untaggedEventCount}` : ""}`;
</script>

<template>
  <div v-if="deployments.length" class="scope" role="group" aria-label="目前的布設與批次">
    <label>
      <span class="scope__label">{{ deploymentOnly ? "匯入到哪個布設" : "布設" }}</span>
      <UiSelect :model-value="deploymentId" :label="deploymentOnly ? '匯入到哪個布設' : '布設'" :options="deploymentOptions" @update:model-value="emit('select-deployment', $event)" />
    </label>
    <label v-if="!deploymentOnly && batches.length">
      <span class="scope__label">批次（SD 卡）</span>
      <UiSelect :model-value="batchId" label="批次" :options="batchOptions" @update:model-value="emit('select-batch', $event)" />
    </label>
  </div>
</template>

<style scoped>
.scope {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 16px;
  margin-bottom: 14px;
  padding: 10px 14px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  background: var(--ui-paper);
}
label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: min(260px, 100%);
}
.scope__label {
  font-size: 0.8rem;
  color: var(--ui-muted);
}
</style>
