<script setup lang="ts">
import { ref } from "vue";
import type { CorrectionRow } from "../../api";
import { formatOffset, formatWall } from "../../format";

defineProps<{ rows: CorrectionRow[]; canEdit: boolean }>();
defineEmits<{ revert: [id: string] }>();

// Two-step revert instead of a native confirm() dialog.
const confirming = ref<string | null>(null);
</script>

<template lang="pug">
  section(v-if="rows.length" aria-label="校正紀錄")
    h2 校正紀錄
    ul
      li(v-for="c in rows" :key="c.id" :class="{ reverted: c.revertedAt }")
        div
          strong.mono {{ formatOffset(c.offsetSec) }}
          span.muted · 影響 {{ c.affectedCount }} 個檔案
          span.muted(v-if="c.scope.batchId") · 僅一個批次
          span.muted(v-if="c.scope.rawFrom") · 範圍 {{ formatWall(c.scope.rawFrom) }} ～ {{ c.scope.rawTo ? formatWall(c.scope.rawTo) : "—" }}
          .muted(v-if="c.reason") 原因：{{ c.reason }}
          .muted.small {{ new Date(c.createdAt).toLocaleString() }}
        .end
          span.muted(v-if="c.revertedAt") 已還原
          template(v-else-if="!canEdit")
          template(v-else-if="confirming === c.id")
            button.danger(@click="$emit('revert', c.id); confirming = null") 確定還原
            button.link(@click="confirming = null") 取消
          button(v-else @click="confirming = c.id") 還原
</template>

<style scoped>
section {
  margin-top: 24px;
}
h2 {
  font-size: 1.05rem;
  margin: 0 0 8px;
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
}
li {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--line);
}
li:last-child {
  border-bottom: none;
}
li.reverted {
  opacity: 0.6;
}
.end {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
.small {
  font-size: 0.8rem;
}
</style>
