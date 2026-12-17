<script setup lang="ts">
import { vReveal } from "@/lib/reveal";
import { computed, onMounted, ref, watch } from "vue";
import { api, type Camera, type DeploymentSummary, type MeResponse } from "@/api";
import { ROLE_LABEL, canEditRole } from "@/lib/format";
import CameraSection from "./CameraSection.vue";
import DeploymentSection from "./DeploymentSection.vue";

const props = defineProps<{
  projects: MeResponse["projects"];
  initialProjectId: string;
  deployments: DeploymentSummary[];
  selectedDeploymentId: string;
  /** Open on this tab (the empty state sends people to cameras first). */
  startTab?: "cameras" | "deployments";
  /** Sent here to fix this deployment's coordinates; "back" says where 返回 leads. */
  fixId?: string;
  backLabel?: string;
}>();
const emit = defineEmits<{ close: []; changed: [selectId?: string]; back: [] }>();

const projectId = ref(props.initialProjectId || props.projects[0]?.id || "");
const tab = ref<"cameras" | "deployments">(props.startTab ?? "deployments");
const cameras = ref<Camera[]>([]);
const error = ref<string | null>(null);

const project = computed(() => props.projects.find((p) => p.id === projectId.value));
const canEdit = computed(() => canEditRole(project.value?.role));

async function loadCameras() {
  error.value = null;
  try {
    cameras.value = projectId.value ? await api.cameras(projectId.value) : [];
  } catch (e) {
    error.value = (e as Error).message;
  }
}

onMounted(loadCameras);
watch(projectId, loadCameras);

/** A camera or deployment changed: refresh our list and tell the page. */
async function changed(selectId?: string) {
  await loadCameras();
  emit("changed", selectId);
}

/** A coordinate fix was saved: let the page reload its lists first, then go back to where the person came from. */
async function afterFixed() {
  await changed();
  emit("back");
}
</script>

<template lang="pug">
  section.panel(aria-label="相機與布設")
    header
      h2 相機與布設
      button.link(@click="emit('close')") 關閉
    p.fix-banner(v-if="fixId && backLabel" role="status")
      | 正在補這個布設的座標，儲存後會回到「{{ backLabel }}」，查詢條件保留。&#32;
      button.link(type="button" @click="emit('back')") 不補了，返回{{ backLabel }}
    p.muted.intro
      strong 相機
      | 是你的設備；
      strong 布設
      | 是「某台相機在某個地點、某段期間」的一次架設，影片都歸屬於某個布設。 時區決定相機的時鐘怎麼換算成真實時間，Camtrap DP 匯出也需要座標與起訖時間。
    label.projectpick(v-if="projects.length > 1")
      | 專案 
      select(v-model="projectId")
        option(v-for="p in projects" :key="p.id" :value="p.id") {{ p.name }}（{{ ROLE_LABEL[p.role] }}）
    .tabs(role="tablist")
      button(
        role="tab"
        :aria-selected="tab === 'deployments'"
        :class="{ on: tab === 'deployments' }"
        @click="tab = 'deployments'"
      ) 布設
      button(
        role="tab"
        :aria-selected="tab === 'cameras'"
        :class="{ on: tab === 'cameras' }"
        @click="tab = 'cameras'"
      )
        | 相機 
        span.n {{ cameras.length }}
    p.err(v-reveal v-if="error" role="alert") {{ error }}
    CameraSection(
      v-if="tab === 'cameras'"
      :project-id="projectId"
      :cameras="cameras"
      :can-edit="canEdit"
      @changed="changed()"
    )
    DeploymentSection(
      v-else
      :project-id="projectId"
      :cameras="cameras"
      :deployments="deployments"
      :can-edit="canEdit"
      :selected-id="selectedDeploymentId"
      :fix-id="fixId"
      @fixed="afterFixed"
      @changed="changed"
      @need-camera="tab = 'cameras'"
    )
</template>

<style scoped>
.panel {
  background: var(--surface);
  border: 1px solid var(--accent);
  border-radius: 8px;
  padding: 16px 20px;
  margin-bottom: 16px;
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
h2 {
  margin: 0;
  font-size: 1.05rem;
}
.intro {
  margin: 8px 0 12px;
  max-width: 74ch;
}
.projectpick {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
  margin-bottom: 12px;
  max-width: 22rem;
}
.tabs {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 14px;
}
.tabs button {
  border: none;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: none;
  padding: 8px 16px;
  font-weight: 600;
  color: var(--muted);
}
.tabs button.on {
  color: var(--text);
  border-bottom-color: var(--accent);
}
.n {
  opacity: 0.75;
  margin-left: 4px;
}
.err {
  color: var(--danger);
}
.fix-banner {
  margin: 8px 0;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--corrected-bg);
  color: var(--corrected);
}
</style>
