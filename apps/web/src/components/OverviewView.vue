<script setup lang="ts">
// Home: one card per project, so you can see which ones need attention and which have gone quiet.
import { computed, onMounted, ref } from "vue";
import { api, type DashboardOverview } from "../api";
import { ago, progressPct } from "../calendar";
import { ROLE_LABEL } from "../format";

defineProps<{ activeProjectId: string }>();
/** Open a project, on its dashboard (default) or straight into tagging. */
const emit = defineEmits<{ open: [projectId: string, page: "dashboard" | "events"]; create: [] }>();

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

<template>
  <div>
    <p v-if="error" class="err" role="alert">無法載入：{{ error }}</p>
    <p v-else-if="!data" class="muted">載入中…</p>

    <template v-else>
      <p v-if="!projects.length" class="empty">
        你還不屬於任何專案。<button class="link" @click="emit('create')">建立專案</button>
      </p>

      <ul v-else class="grid">
        <li v-for="p in projects" :key="p.id" class="card" :class="{ current: p.id === activeProjectId }">
          <header>
            <button type="button" class="name" @click="emit('open', p.id, 'dashboard')">{{ p.name }}</button>
            <span class="role">{{ ROLE_LABEL[p.role] }}</span>
          </header>
          <p v-if="p.description" class="muted desc">{{ p.description }}</p>

          <div class="progress">
            <div class="bar" :title="`${p.eventCount - p.untaggedEventCount} / ${p.eventCount} 個事件已標記`">
              <span :style="{ width: progressPct(p.eventCount, p.untaggedEventCount) + '%' }" />
            </div>
            <span class="small">
              <template v-if="p.untaggedEventCount"><strong class="warn">{{ p.untaggedEventCount }}</strong> 個事件待標記</template>
              <template v-else-if="p.eventCount">全部標記完</template>
              <template v-else>還沒有事件</template>
            </span>
          </div>

          <dl class="facts">
            <div><dt>檔案</dt><dd>{{ p.mediaCount.toLocaleString() }}</dd></div>
            <div><dt>相機</dt><dd>{{ p.cameraCount }}</dd></div>
            <div><dt>布設</dt><dd>{{ p.deploymentCount }}</dd></div>
            <div :class="{ warn: p.suspectCount }"><dt>時間可疑</dt><dd>{{ p.suspectCount }}</dd></div>
          </dl>

          <div class="spark" :title="'近 26 週：每週的標記與匯入量'">
            <span
              v-for="(n, i) in p.weekly"
              :key="i"
              class="b"
              :style="{ height: (n ? 12 + (n / max(p.weekly)) * 88 : 6) + '%' }"
              :class="{ on: n > 0 }"
            />
          </div>

          <footer>
            <span class="muted small">匯入 {{ ago(p.lastImportAt) }} · 標記 {{ ago(p.lastTaggedAt) }}</span>
            <span class="acts">
              <button v-if="p.untaggedEventCount" type="button" class="primary" @click="emit('open', p.id, 'events')">開始標記</button>
              <button type="button" @click="emit('open', p.id, 'dashboard')">進入</button>
            </span>
          </footer>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.grid {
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
