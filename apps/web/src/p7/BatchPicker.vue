<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { NButton, NEmpty, NInput, NModal, NProgress, NSwitch, NTag, type InputInst } from "naive-ui";
import { filterBatches, type Batch } from "./model";
import Glyph from "@/components/shared/Glyph.vue";

const props = defineProps<{ items: Batch[] }>();
const show = defineModel<boolean>("show", { required: true });
const emit = defineEmits<{ select: [batch: Batch] }>();
const query = ref("");
const pendingOnly = ref(true);
const cursor = ref(0);
const search = ref<InputInst>();
const rows = computed(() => filterBatches(props.items, query.value, pendingOnly.value));
const current = computed(() => rows.value[cursor.value]);
watch(show, open => {
  if (open) {
    query.value = "";
    pendingOnly.value = true;
    cursor.value = 0;
  }
});
watch(rows, () => { cursor.value = 0; });
function select(batch?: Batch) {
  if (!batch) return;
  show.value = false;
  emit("select", batch);
}
function key(event: KeyboardEvent) {
  if (event.isComposing || !rows.value.length) return;
  if (event.key === "Enter" && (event.target instanceof HTMLInputElement ||
      (event.target instanceof HTMLButtonElement && event.target.classList.contains("batch-option")))) {
    event.preventDefault();
    select(current.value);
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    cursor.value = (cursor.value + step + rows.value.length) % rows.value.length;
    nextTick(() => {
      const el = document.getElementById("batch-" + cursor.value);
      if (event.target instanceof HTMLButtonElement) el?.focus();
      el?.scrollIntoView({block:"nearest"});
    });
  }
}
</script>

<template>
  <NModal v-model:show="show" preset="card" class="picker" title="選擇標記批次"
    style="width: min(620px, 95vw)" @after-enter="search?.focus()">
    <div @keydown="key">
      <div class="chooser-tools">
        <NInput ref="search" v-model:value="query" placeholder="搜尋佈設、地點或批次名稱" clearable>
          <template #prefix><Glyph name="search"/></template>
        </NInput>
        <label>只看待標記 <NSwitch v-model:value="pendingOnly" aria-label="只看待標記"/></label>
      </div>
      <div class="batch-count" aria-live="polite">{{ rows.length }} 個批次 · {{ rows.reduce((n, r) => n + r.pending, 0) }} 件待標記</div>
      <div class="batch-list">
        <NEmpty v-if="!rows.length" :description="query ? '找不到符合條件的批次' : '目前沒有待標記事件'">
          <template #extra><NButton @click="query = ''; pendingOnly = false">查看全部批次</NButton></template>
        </NEmpty>
        <template v-for="(item, index) of rows" :key="item.site.id + item.name">
          <h3 v-if="item.site.id !== rows[index - 1]?.site.id"><Glyph name="camera" :size="16"/>{{ item.site.id }}　{{ item.site.name }}</h3>
          <button class="batch-option" :id="'batch-' + index" :aria-pressed="cursor === index"
            @click="cursor = index" @focus="cursor = index" @dblclick="select(item)">
            <span><strong>{{ item.name }}</strong><small>回收日 {{ item.name.endsWith('0510') ? '2026/05/10' : item.site.last.replaceAll('-', '/') }}</small></span>
            <span class="batch-stats">
              <span><b>{{ item.pending }}</b> / {{ item.total }} 件待標記</span>
              <NProgress type="line" :height="4" :percentage="100 * item.pending / item.total" :show-indicator="false"/>
            </span>
            <NTag v-if="!item.pending" size="small" :bordered="false">{{ item.archived ? '已歸檔' : '已完成' }}</NTag>
            <Glyph v-else-if="cursor === index" name="check"/>
          </button>
        </template>
      </div>
    </div>
    <template #footer>
      <div class="spread">
        <small>↑ ↓ 選擇 · Enter 開啟</small>
        <NButton type="primary" :disabled="!current" @click="select(current)">{{ current && !current.pending ? '預覽批次' : '開始標記' }} <Glyph name="next" :size="16"/></NButton>
      </div>
    </template>
  </NModal>
</template>
