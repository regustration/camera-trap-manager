<script lang="ts">
export type SystemSettingsTab = "appearance" | "account" | "projects" | "users" | "taxa";
</script>

<script setup lang="ts">
// 系統設定：不屬於單一專案的設定（外觀、帳號、專案清單與建立、使用者）。
import { computed, defineAsyncComponent } from "vue";
import type { MeResponse } from "@/api";
import SettingsDialog from "@/components/shared/SettingsDialog.vue";

const AppearancePanel = defineAsyncComponent(() => import("./AppearancePanel.vue"));
const AccountPanel = defineAsyncComponent(() => import("./AccountPanel.vue"));
const ProjectsPanel = defineAsyncComponent(() => import("@/components/project/ProjectsPanel.vue"));
const UsersPanel = defineAsyncComponent(() => import("@/components/project/UsersPanel.vue"));
const CatalogAdminPanel = defineAsyncComponent(() => import("@/components/species/CatalogAdminPanel.vue"));

const props = defineProps<{ me: MeResponse }>();
const tab = defineModel<SystemSettingsTab>("tab", { required: true });
const emit = defineEmits<{ close: []; "projects-changed": [selectId?: string]; "project-settings": [projectId: string] }>();

const tabs = computed(() =>
  (
    [
      { key: "appearance", label: "外觀", show: true },
      { key: "account", label: "帳號", show: true },
      { key: "projects", label: "專案管理", show: true },
      { key: "users", label: "使用者", show: props.me.user.isSuperuser },
      { key: "taxa", label: "物種名錄", show: props.me.user.isSuperuser },
    ] as const
  ).filter((t) => t.show),
);
</script>

<template lang="pug">
  SettingsDialog(v-model:tab="tab" title="系統設定" :tabs="tabs" @close="emit('close')")
    AppearancePanel(v-if="tab === 'appearance'")
    AccountPanel(v-else-if="tab === 'account'" :me="me")
    ProjectsPanel(
      v-else-if="tab === 'projects'"
      :projects="me.projects"
      @changed="emit('projects-changed', $event)"
      @settings="emit('project-settings', $event)"
    )
    UsersPanel(v-else-if="tab === 'users' && me.user.isSuperuser" :current-user-id="me.user.id")
    CatalogAdminPanel(v-else-if="tab === 'taxa' && me.user.isSuperuser")
</template>
