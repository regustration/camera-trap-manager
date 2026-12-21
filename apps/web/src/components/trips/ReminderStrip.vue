<script setup lang="ts">
// The dashboard's collection reminders: due and overdue first, then what is coming up and what was never scheduled.
// Each number opens 回收管理. A failure to read the schedule never hides the rest of the dashboard.
import { computed, ref, watch } from "vue";
import { type ProjectSchedule, type ScheduleItem, api } from "@/api";
import StatusDot from "@/components/shared/StatusDot.vue";
import { shortDay } from "@/lib/trips";

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ open: [] }>();
const data = ref<ProjectSchedule | null>(null);
const failed = ref(false);

watch(
  () => props.projectId,
  async (id) => {
    failed.value = false;
    data.value = null;
    try {
      data.value = await api.schedule(id);
    } catch {
      failed.value = true;
    }
  },
  { immediate: true },
);

const groups = computed(() => {
  const items = data.value?.items ?? [];
  const pick = (state: string) => items.filter((i) => i.state === state);
  return [
    { key: "overdue", label: "已逾期", tone: "pending" as const, list: pick("overdue") },
    { key: "today", label: "今日到期", tone: "pending" as const, list: pick("today") },
    { key: "upcoming", label: `${data.value?.leadDays ?? 7} 天內到期`, tone: "ok" as const, list: pick("upcoming") },
    { key: "unscheduled", label: "運作中但未排程", tone: "muted" as const, list: pick("unscheduled") },
  ].filter((g) => g.list.length);
});
const name = (i: ScheduleItem) => i.cameraName + (i.locationName ? ` · ${i.locationName}` : "");
</script>

<template>
  <section v-if="groups.length" class="reminders" aria-label="回收提醒">
    <div v-for="g in groups" :key="g.key" class="reminders__group">
      <button type="button" class="reminders__head" @click="emit('open')">
        <StatusDot :tone="g.tone">{{ g.list.length }} 個佈設{{ g.label }}</StatusDot>
      </button>
      <ul>
        <li v-for="i in g.list.slice(0, 4)" :key="i.id">
          {{ name(i) }}<span v-if="i.nextRetrievalOn" class="muted">　{{ shortDay(i.nextRetrievalOn) }}</span>
        </li>
        <li v-if="g.list.length > 4" class="muted">…還有 {{ g.list.length - 4 }} 個</li>
      </ul>
    </div>
  </section>
  <p v-else-if="failed" class="muted reminders__note">無法讀取回收排程。</p>
</template>

<style scoped>
.reminders {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}
.reminders__group {
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  background: var(--ui-paper);
}
.reminders__head {
  padding: 0;
  border: none;
  background: none;
  text-align: left;
}
ul {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 2px;
  font-size: 0.9rem;
}
.reminders__note {
  margin: 0 0 12px;
}
</style>
