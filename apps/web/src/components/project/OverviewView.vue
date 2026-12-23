<script setup lang="ts">
// Home: one card per project, the most urgent first.
import { computed, onMounted, ref } from "vue";
import { api, type DashboardOverview } from "@/api";
import { sortProjects } from "@/lib/project/overview";
import ProjectCard from "./ProjectCard.vue";

defineProps<{ activeProjectId: string }>();
/** Open a project, on its dashboard (default) or straight into tagging. */
const emit = defineEmits<{ open: [projectId: string, page: "dashboard" | "events"]; create: []; settings: [projectId: string] }>();

const data = ref<DashboardOverview | null>(null);
const error = ref<string | null>(null);

onMounted(async () => {
  try {
    data.value = await api.dashboard();
  } catch (e) {
    error.value = (e as Error).message;
  }
});

const projects = computed(() => sortProjects(data.value?.projects ?? []));
</script>

<template lang="pug">
  div
    p.err(v-if="error" role="alert") 無法載入：{{ error }}
    p.muted(v-else-if="!data") 載入中…
    template(v-else)
      p.empty(v-if="!projects.length")
        | 你還不屬於任何專案。
        button.link(@click="emit('create')") 建立專案
      .overview__grid(v-else)
        ProjectCard(
          v-for="p in projects"
          :key="p.id"
          :project="p"
          :current="p.id === activeProjectId"
          @open="emit('open', p.id, 'dashboard')"
          @tag="emit('open', p.id, 'events')"
          @settings="emit('settings', p.id)"
        )
</template>

<style scoped>
.overview__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(360px, 100%), 1fr));
  align-items: start;
  gap: 16px;
}
.err {
  color: var(--danger);
}
.empty {
  text-align: center;
  padding: 48px 0;
}
</style>
