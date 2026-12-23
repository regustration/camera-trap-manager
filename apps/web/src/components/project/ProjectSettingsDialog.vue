<script lang="ts">
export type ProjectSettingsTab = "general" | "species" | "manage" | "members" | "export";
/** Sent to 相機與布設 to fill in a missing coordinate: which deployment, and where it was asked from. */
export interface CoordinateFix {
  deploymentId: string;
  from: "map" | "export";
}
</script>

<script setup lang="ts">
// 專案設定：一個專案的基本資料、物種清單、相機與布設、成員、匯出。App.vue 持有資料，這裡只分頁顯示並轉送事件。
import { computed, defineAsyncComponent } from "vue";
import type { DeploymentSummary, MeResponse, ProjectBatch, Species } from "@/api";
import SettingsDialog from "@/components/shared/SettingsDialog.vue";
import ProjectGeneralForm from "./ProjectGeneralForm.vue";
import { canEditRole, isAdminRole } from "@/lib/format";

const SpeciesPanel = defineAsyncComponent(() => import("@/components/species/SpeciesPanel.vue"));
const ManagePanel = defineAsyncComponent(() => import("@/components/manage/ManagePanel.vue"));
const MembersPanel = defineAsyncComponent(() => import("./MembersPanel.vue"));
const EventSheetPanel = defineAsyncComponent(() => import("@/components/analysis/EventSheetPanel.vue"));
const ExportPanel = defineAsyncComponent(() => import("@/components/analysis/ExportPanel.vue"));

const props = defineProps<{
  me: MeResponse;
  project: MeResponse["projects"][number];
  /** This project's deployments, batches and species. */
  deployments: DeploymentSummary[];
  batches: ProjectBatch[];
  species: Species[];
  selectedDeploymentId: string;
  coordFix: CoordinateFix | null;
}>();
const tab = defineModel<ProjectSettingsTab>("tab", { required: true });
const emit = defineEmits<{
  close: [];
  "species-changed": [];
  managed: [selectId?: string];
  "project-changed": [];
  "project-deleted": [];
  "fix-coordinates": [deploymentId: string];
  "end-fix": [];
}>();

const isAdmin = computed(() => isAdminRole(props.project.role));
const canEdit = computed(() => canEditRole(props.project.role));
const tabs = computed(() =>
  (
    [
      { key: "general", label: "基本資料", show: isAdmin.value },
      { key: "species", label: "物種清單", show: true },
      { key: "manage", label: "相機與布設", show: true },
      { key: "members", label: "成員", show: isAdmin.value },
      { key: "export", label: "匯出", show: true },
    ] as const
  ).filter((t) => t.show),
);
const FIX_BACK: Record<CoordinateFix["from"], string> = { map: "地圖", export: "匯出" };
</script>

<template lang="pug">
  SettingsDialog(v-model:tab="tab" :title="`專案設定：${project.name}`" :tabs="tabs" @close="emit('close')")
    ProjectGeneralForm(
      v-if="tab === 'general' && isAdmin"
      :project="project"
      @changed="emit('project-changed')"
      @deleted="emit('project-deleted')"
    )
    SpeciesPanel(
      v-else-if="tab === 'species'"
      :project-id="project.id"
      :project-name="project.name"
      :species="species"
      :can-edit="canEdit"
      @changed="emit('species-changed')"
    )
    //- a project with no deployments yet starts on the cameras
    ManagePanel(
      v-else-if="tab === 'manage'"
      :projects="[project]"
      :initial-project-id="project.id"
      :deployments="deployments"
      :selected-deployment-id="selectedDeploymentId"
      :start-tab="deployments.length ? 'deployments' : 'cameras'"
      :fix-id="coordFix?.deploymentId"
      :back-label="coordFix ? FIX_BACK[coordFix.from] : undefined"
      @back="emit('end-fix')"
      @changed="emit('managed', $event)"
    )
    MembersPanel(
      v-else-if="tab === 'members' && isAdmin"
      :project-id="project.id"
      :project-name="project.name"
      :current-user-id="me.user.id"
    )
    template(v-else-if="tab === 'export'")
      EventSheetPanel(
        :project-id="project.id"
        :project-name="project.name"
        :deployments="deployments"
        :batches="batches"
      )
      ExportPanel(
        :project-id="project.id"
        :project-name="project.name"
        :deployments="deployments"
        :default-contributor="me.user.name ?? ''"
        :can-edit="canEdit"
        @fix-coordinates="emit('fix-coordinates', $event)"
      )
</template>
