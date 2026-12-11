<script setup lang="ts">
import { ref } from "vue";
import type { CorrectionRow } from "@/api";
import { formatOffset, formatWall } from "@/lib/format";

defineProps<{ rows: CorrectionRow[]; canEdit: boolean }>();
defineEmits<{ revert: [id: string] }>();

// Two-step revert instead of a native confirm() dialog.
const confirming = ref<string | null>(null);
</script>

<template lang="pug">
  section.mt-6(v-if="rows.length" aria-label="校正紀錄")
    h2.mt-0.mb-2(class="text-[1.05rem]") 校正紀錄
    ul.m-0.p-0.list-none.bg-surface.border.border-line.rounded-lg
      li.flex.justify-between.gap-4.px-4.py-3.border-b.border-line(class="last:border-b-0" v-for="c in rows" :key="c.id" :class="{ 'opacity-60': c.revertedAt }")
        div
          strong.mono {{ formatOffset(c.offsetSec) }}
          span.muted · 影響 {{ c.affectedCount }} 個檔案
          span.muted(v-if="c.scope.batchId") · 僅一個批次
          span.muted(v-if="c.scope.rawFrom") · 範圍 {{ formatWall(c.scope.rawFrom) }} ～ {{ c.scope.rawTo ? formatWall(c.scope.rawTo) : "—" }}
          .muted(v-if="c.reason") 原因：{{ c.reason }}
          .muted(class="text-[0.8rem]") {{ new Date(c.createdAt).toLocaleString() }}
        .flex.items-center.gap-2.whitespace-nowrap
          span.muted(v-if="c.revertedAt") 已還原
          template(v-else-if="!canEdit")
          template(v-else-if="confirming === c.id")
            button.danger(@click="$emit('revert', c.id); confirming = null") 確定還原
            button.link(@click="confirming = null") 取消
          button(v-else @click="confirming = c.id") 還原
</template>
