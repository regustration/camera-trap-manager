<script setup lang="ts">
// Home: one card per project, so you can see which ones need attention and which have gone quiet.
import { computed, onMounted, ref } from "vue";
import { api, type DashboardOverview } from "@/api";
import { ago, progressPct } from "@/lib/project/calendar";
import { ROLE_LABEL, isAdminRole } from "@/lib/format";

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

/** Projects with the most waiting first. */
const projects = computed(() => [...(data.value?.projects ?? [])].sort((a, b) => b.untaggedEventCount - a.untaggedEventCount));
const max = (weekly: number[]) => Math.max(1, ...weekly);
</script>

<template lang="pug">
  div
    p.err(v-if="error" role="alert") 無法載入：{{ error }}
    p.muted(v-else-if="!data") 載入中…
    template(v-else)
      p.empty(v-if="!projects.length")
        | 你還不屬於任何專案。
        button.link(@click="emit('create')") 建立專案
      ul.overview__grid(v-else)
        li.card(v-for="p in projects" :key="p.id" :class="{ current: p.id === activeProjectId }")
          header
            button.name(type="button" @click="emit('open', p.id, 'dashboard')") {{ p.name }}
            span.head-r
              span.role {{ ROLE_LABEL[p.role] }}
              button.gear(v-if="isAdminRole(p.role)" type="button" title="專案設定" aria-label="專案設定" @click="emit('settings', p.id)")
                svg(viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true")
                  circle(cx="12" cy="12" r="3")
                  path(d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z")
          p.muted.desc(v-if="p.description") {{ p.description }}
          .progress
            .bar(:title="`${p.eventCount - p.untaggedEventCount} / ${p.eventCount} 個事件已標記`")
              span(:style="{ width: progressPct(p.eventCount, p.untaggedEventCount) + '%' }")
            span.small
              template(v-if="p.untaggedEventCount")
                strong.warn {{ p.untaggedEventCount }}
                |  個事件待標記
              template(v-else-if="p.eventCount") 事件已全數標記
              template(v-else) 還沒有事件
          dl.facts
            div
              dt 檔案
              dd {{ p.mediaCount.toLocaleString() }}
            div
              dt 相機
              dd {{ p.cameraCount }}
            div
              dt 布設
              dd {{ p.deploymentCount }}
            div(:class="{ warn: p.suspectCount }")
              dt 時間可疑
              dd {{ p.suspectCount }}
          .spark(:title="'近 26 週：每週的標記與匯入量'")
            span.b(
              v-for="(n, i) in p.weekly"
              :key="i"
              :style="{ height: (n ? 12 + (n / max(p.weekly)) * 88 : 6) + '%' }"
              :class="{ on: n > 0 }"
            )
          footer
            span.muted.small 匯入 {{ ago(p.lastImportAt) }} · 標記 {{ ago(p.lastTaggedAt) }}
            span.acts
              button.primary(v-if="p.untaggedEventCount" type="button" @click="emit('open', p.id, 'events')") 開始標記
              button(type="button" @click="emit('open', p.id, 'dashboard')") 進入
</template>

<style scoped>
.overview__grid {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 16px;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
}
.card.current {
  border-color: var(--accent);
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.name {
  border: none;
  background: none;
  padding: 0;
  font-size: 1.1rem;
  font-weight: 700;
  color: var(--text);
  text-align: left;
}
.name:hover {
  color: var(--accent);
}
.head-r {
  display: flex;
  align-items: center;
  gap: 6px;
}
.gear {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  background: none;
  color: var(--muted);
  border-radius: 6px;
}
.gear:hover {
  color: var(--accent);
  background: var(--corrected-bg);
}
.role {
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--corrected-bg);
  color: var(--corrected);
  font-size: 0.75rem;
  font-weight: 600;
  white-space: nowrap;
}
.desc {
  margin: -4px 0 0;
  font-size: 0.85rem;
}
.bar {
  height: 8px;
  border-radius: 999px;
  background: var(--line);
  overflow: hidden;
  margin-bottom: 4px;
}
.bar span {
  display: block;
  height: 100%;
  background: var(--accent);
}
.small {
  font-size: 0.85rem;
}
.warn {
  color: var(--suspect);
}
.facts {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  margin: 0;
}
.facts div {
  display: flex;
  flex-direction: column;
}
.facts dt {
  font-size: 0.75rem;
  color: var(--muted);
}
.facts dd {
  margin: 0;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.facts .warn dd {
  color: var(--suspect);
}
.spark {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 34px;
}
.spark .b {
  flex: 1;
  border-radius: 2px;
  background: var(--line);
}
.spark .b.on {
  background: color-mix(in srgb, var(--accent) 70%, var(--surface));
}
footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: auto;
}
.acts {
  display: flex;
  gap: 6px;
}
.err {
  color: var(--danger);
}
.empty {
  text-align: center;
  padding: 48px 0;
}
</style>
