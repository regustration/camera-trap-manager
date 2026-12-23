<script setup lang="ts">
// One project on the home page: who you are in it, three headline numbers, then one table row per deployment.
import { computed, ref } from "vue";
import { NButton, NTooltip } from "naive-ui";
import type { OverviewProject } from "@/api";
import { alertsOf, byUrgency, dueText, fmtDay, levelOf, stationName } from "@/lib/project/overview";
import { ROLE_LABEL, canEditRole, isAdminRole } from "@/lib/format";

const props = defineProps<{ project: OverviewProject; current: boolean }>();
const emit = defineEmits<{ open: []; tag: []; settings: [] }>();
const LIMIT = 4;
const all = ref(false);
const sorted = computed(() => byUrgency(props.project.stations));
const rows = computed(() => (all.value ? sorted.value : sorted.value.slice(0, LIMIT)));
const alerts = computed(() => alertsOf(props.project));
/** The "waiting" tile is the way into tagging, for those who may tag (also at zero, to look through a batch again). */
const canTag = computed(() => canEditRole(props.project.role));
</script>

<template lang="pug">
  article.card(:class="{ current }")
    header.flex.flex-nowrap.items-center.justify-between.gap-2
      button.name.line-clamp-1(
        type="button"
        class="text-fg hover:text-(--ui-primary) transition-colors duration-200"
        @click="emit('open')"
      ) {{ project.name }}
      NButton(v-if="isAdminRole(project.role)" size="small" quaternary title="專案設定" aria-label="專案設定" @click="emit('settings')")
        svg(viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true")
          path(d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12")
          circle(cx="16" cy="6" r="2")
          circle(cx="10" cy="12" r="2")
          circle(cx="18" cy="18" r="2")
        span.settings-label 設定

    section.flex.items-center.flex-nowrap.gap-5.cursor-default.select-none
      h3.font-medium
        | 布設 {{ project.deploymentCount }}
        span.alert(v-if="alerts.text" :class="alerts.level") ⚠ {{ alerts.text }}
      h3.font-medium 成員 {{ project.memberCount }}
      span.role(title="你在這個專案的權限") {{ ROLE_LABEL[project.role] }}
    dl.kpi
      div
        dt 媒體總數
        dd {{ project.mediaCount.toLocaleString() }}
      div
        dt 事件總數
        dd {{ project.eventCount.toLocaleString() }}
      NTooltip(:disabled="!canTag")
        template(#trigger)
          div(:class="{ todo: project.untaggedEventCount, 'kpi__link': canTag }")
            dt 待標記
            dd
              button(v-if="canTag" type="button" :aria-label="`開始標記，待標記 ${project.untaggedEventCount} 個事件`" @click="emit('tag')") {{ project.untaggedEventCount.toLocaleString() }}
              template(v-else) {{ project.untaggedEventCount.toLocaleString() }}
        | 開始標記
    section
      p.muted.m-0(v-if="!project.stations.length") 尚未布設
      table(v-else)
        thead
          tr
            th 相機
            th 上次回收
            th 預計回收
            th
        tbody
          tr(v-for="s in rows" :key="s.id" :class="levelOf(s)")
            td.who(:title="stationName(s)") {{ stationName(s) }}
            td(:title="s.lastRetrievedOn ?? undefined") {{ fmtDay(s.lastRetrievedOn, s.today) }}
            td(:title="s.nextRetrievalOn ?? undefined") {{ fmtDay(s.nextRetrievalOn, s.today) }}
            td.due
              span(:class="levelOf(s)") {{ dueText(s) }}
      button.link(v-if="project.stations.length > LIMIT" type="button" @click="all = !all") {{ all ? "收合" : `顯示全部 ${project.stations.length} 處` }}
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 16px 16px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 16px;

  &.current {
    border-color: var(--accent);
  }
}
header {
  + section {
    column-rule: 3px solid var(--line);
  }
}
.name {
  border: none;
  background: none;
  padding: 0;
  font-size: 1.1rem;
  font-weight: 700;
  text-align: left;

  & :hover {
    color: var(--accent);
  }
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
.settings-label {
  margin-left: 4px;
}
.kpi {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin: 0;

  div {
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--bg);
  }
  dt {
    font-size: 0.75rem;
    color: var(--muted);
  }
  dd {
    margin: 0;
    font-size: 1.4rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .kpi__link {
    position: relative;

    &:hover,
    &:focus-within {
      outline: 2px solid var(--accent);
    }
    button {
      border: none;
      background: none;
      padding: 0;
      font: inherit;
      color: inherit;
      cursor: pointer;

      &::after {
        content: "";
        position: absolute;
        inset: 0;
      }
    }
  }
  .todo {
    background: var(--suspect-bg);

    &.kpi__link:hover,
    &.kpi__link:focus-within {
      outline-color: var(--suspect);
    }
    dd {
      color: var(--suspect);
    }
  }
}
h3 {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0;
  font-size: 0.9rem;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;
  font-variant-numeric: tabular-nums;
}
th {
  text-align: left;
  font-weight: 600;
  font-size: 0.75rem;
  color: var(--muted);
}
th,
td {
  padding: 5px 6px;
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
}
.who {
  max-width: 11em;
  overflow: hidden;
  text-overflow: ellipsis;
}
.due {
  text-align: right;
}
.due span {
  padding: 1px 8px;
  border-radius: 999px;
}
tr.warn td {
  background: var(--suspect-bg);
}
tr.danger td {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}
.warn:is(span) {
  color: var(--suspect);
  font-weight: 700;
}
.danger:is(span) {
  color: var(--danger);
  font-weight: 700;
}
.link {
  margin-top: 6px;
  font-size: 0.85rem;
}
</style>
