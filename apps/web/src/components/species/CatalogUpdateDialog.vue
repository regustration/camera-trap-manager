<script setup lang="ts">
// 更新名錄：選來源 → 伺服器在背景預覽（不寫入）→ 看差異 → 套用同一份快照。
// 抓取中可以關掉對話框，伺服器會繼續；要停下來按「取消抓取」。
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { NButton, NCheckbox, NModal, NProgress, NRadio, NRadioGroup } from "naive-ui";
import { api, type CatalogChangeKind, type CatalogSource, type CatalogUpdate } from "@/api";
import { CHANGE_LABEL, saveCsv } from "@/lib/species/catalogList";

const props = defineProps<{ initial: CatalogUpdate | null }>();
const emit = defineEmits<{ close: [] }>();

/** The table stays quick to draw; the CSV has every row (a first import lists the whole list). */
const MAX_ROWS = 200;

const update = ref<CatalogUpdate | null>(props.initial);
const source = ref<CatalogSource>("online");
const busy = ref(false);
const error = ref<string | null>(null);
const applied = ref<string | null>(null);
const kind = ref<CatalogChangeKind | "">("");
const onlyUsed = ref(false);
const confirmed = ref(false);
let timer: number | undefined;
let gone = false;

const running = computed(() => update.value?.status === "running");
const percent = computed(() => {
  const p = update.value?.progress;
  return p?.total ? Math.round((p.done / p.total) * 100) : 0;
});
const changes = computed(() => update.value?.changes ?? []);
const counts = computed(() =>
  (Object.keys(CHANGE_LABEL) as CatalogChangeKind[]).map((k) => ({ k, n: changes.value.filter((c) => c.kind === k).length })).filter((x) => x.n),
);
const matching = computed(() => changes.value.filter((c) => (!kind.value || c.kind === kind.value) && (!onlyUsed.value || c.projectsUsing > 0)));
const usedCount = computed(() => changes.value.filter((c) => c.projectsUsing > 0).length);
const levelChanged = computed(() => changes.value.some((c) => c.kind === "LEVEL_CHANGED" || c.kind === "NEW_PROTECTED"));

/** Ask again in a second, for as long as the server is still fetching. */
function poll() {
  window.clearTimeout(timer);
  if (gone || !running.value) return;
  timer = window.setTimeout(async () => {
    try {
      const next = (await api.catalogUpdate()).update;
      if (gone) return;
      update.value = next;
      error.value = next ? null : "這次更新已經中斷（伺服器可能重新啟動過），請重新預覽。";
    } catch (e) {
      error.value = (e as Error).message;
    }
    poll();
  }, 1000);
}
onMounted(poll);
onBeforeUnmount(() => {
  gone = true;
  window.clearTimeout(timer);
});

async function act(fn: () => Promise<void>) {
  busy.value = true;
  error.value = null;
  try {
    await fn();
  } catch (e) {
    error.value = (e as Error).message;
    // the preview may have expired: show what the server holds now
    update.value = (await api.catalogUpdate().catch(() => ({ update: update.value }))).update;
  } finally {
    busy.value = false;
    poll();
  }
}

const preview = () =>
  act(async () => {
    confirmed.value = false;
    kind.value = "";
    update.value = (await api.startCatalogUpdate(source.value)).update;
  });
const discard = () =>
  act(async () => {
    if (update.value) await api.discardCatalogUpdate(update.value.id);
    update.value = null;
  });
const apply = () =>
  act(async () => {
    applied.value = (await api.applyCatalogUpdate(update.value!.id)).version;
  });

function exportCsv() {
  saveCsv(
    "catalog-changes.csv",
    ["類型", "taicolId", "中文名", "學名", "原本", "更新後", "使用專案數"],
    changes.value.map((c) => [CHANGE_LABEL[c.kind], c.taicolId, c.commonNameZh, c.scientificName, c.from, c.to, c.projectsUsing]),
  );
}
</script>

<template>
  <NModal
    :show="true"
    preset="card"
    title="更新名錄"
    :mask-closable="false"
    :closable="!busy"
    :close-on-esc="!busy"
    :style="{ width: 'min(820px, 95vw)' }"
    @update:show="emit('close')"
  >
    <div class="catalog-update">
      <p v-if="error" class="catalog-update__error" role="alert">{{ error }}</p>

      <template v-if="applied">
        <p>名錄已更新為 <b>{{ applied }}</b>，並記在更新紀錄。</p>
        <div class="catalog-update__actions">
          <NButton v-if="changes.length" @click="exportCsv">下載異動 CSV</NButton>
          <NButton type="primary" @click="emit('close')">完成</NButton>
        </div>
      </template>

      <template v-else-if="!update || update.status === 'failed'">
        <p v-if="update?.error" class="catalog-update__error" role="alert">{{ update.error }}名錄沒有任何變動。</p>
        <NRadioGroup v-model:value="source" class="catalog-update__sources">
          <NRadio value="online">
            <strong>線上抓取 TaiCOL／GBIF</strong>
            <div class="muted">取得最新資料，需要網路，約需數分鐘。</div>
          </NRadio>
          <NRadio value="bundled">
            <strong>使用程式附的快照</strong>
            <div class="muted">不需要網路，適合第一次匯入或還原成隨版本附的內容。</div>
          </NRadio>
        </NRadioGroup>
        <p class="muted">下一步只做預覽，不會寫入資料庫。</p>
        <div class="catalog-update__actions">
          <NButton @click="emit('close')">取消</NButton>
          <NButton type="primary" :loading="busy" @click="preview">預覽差異</NButton>
        </div>
      </template>

      <template v-else-if="running">
        <p>{{ update.progress.total ? `向 GBIF 查詢 key（${update.progress.done}／${update.progress.total}）` : "讀取名錄中…" }}</p>
        <NProgress type="line" :percentage="percent" processing />
        <p class="muted">可以先關掉這個視窗，之後再回來看結果。取消不會改動名錄。</p>
        <div class="catalog-update__actions">
          <NButton :disabled="busy" @click="discard">取消抓取</NButton>
          <NButton @click="emit('close')">在背景執行</NButton>
        </div>
      </template>

      <template v-else>
        <p v-if="changes.length">
          <b>{{ update.version }}</b>：共 <b>{{ changes.length }}</b> 項異動，其中 <b>{{ usedCount }}</b> 項影響專案使用中的物種。
        </p>
        <p v-else><b>{{ update.version }}</b>：名稱、保育等級、IUCN 與 GBIF key 都沒有差異。仍可套用，以更新版本與日期。</p>
        <p v-if="levelChanged" class="catalog-update__warn">保育等級有變動。請先對照農業部公告；套用後，畫面與重新產生的報告會立即使用新等級。</p>
        <p v-if="update.gbifFailed" class="muted">有 {{ update.gbifFailed }} 筆 GBIF 查詢失敗，保留原有的 key。</p>
        <template v-if="changes.length">
          <div class="catalog-update__chips">
            <button type="button" :aria-pressed="!kind" @click="kind = ''">全部 {{ changes.length }}</button>
            <button v-for="c in counts" :key="c.k" type="button" :aria-pressed="kind === c.k" @click="kind = c.k">{{ CHANGE_LABEL[c.k] }} {{ c.n }}</button>
            <NCheckbox v-model:checked="onlyUsed">只看使用中</NCheckbox>
          </div>
          <div class="catalog-update__scroll">
            <table>
              <thead>
                <tr><th>類型</th><th>物種</th><th>原本 → 更新後</th><th>使用中</th></tr>
              </thead>
              <tbody>
                <tr v-for="c in matching.slice(0, MAX_ROWS)" :key="`${c.kind}-${c.taicolId}`">
                  <td>{{ CHANGE_LABEL[c.kind] }}</td>
                  <td>{{ c.commonNameZh ?? "（無中文名）" }}<br /><i class="muted">{{ c.scientificName }}</i></td>
                  <td>{{ c.from ?? "—" }} → <b>{{ c.to ?? "—" }}</b></td>
                  <td>{{ c.projectsUsing ? `${c.projectsUsing} 個專案` : "" }}</td>
                </tr>
                <tr v-if="!matching.length"><td colspan="4" class="muted">沒有符合的項目。</td></tr>
              </tbody>
            </table>
            <p v-if="matching.length > MAX_ROWS" class="muted">只顯示前 {{ MAX_ROWS }} 筆，完整內容請下載 CSV。</p>
          </div>
        </template>
        <NCheckbox v-model:checked="confirmed">我已查看差異</NCheckbox>
        <div class="catalog-update__actions">
          <NButton v-if="changes.length" class="catalog-update__export" @click="exportCsv">下載異動 CSV</NButton>
          <NButton :disabled="busy" @click="discard">放棄</NButton>
          <NButton type="primary" :disabled="!confirmed || update.status === 'applying'" :loading="busy || update.status === 'applying'" @click="apply">套用</NButton>
        </div>
      </template>
    </div>
  </NModal>
</template>

<style scoped lang="scss">
.catalog-update {
  display: flex;
  flex-direction: column;
  gap: 12px;

  p {
    margin: 0;
  }
  &__sources {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  &__actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
  &__export {
    margin-right: auto;
  }
  &__warn,
  &__error {
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--suspect-bg);
    color: var(--suspect);
  }
  &__chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;

    button {
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 13px;
    }
    button[aria-pressed="true"] {
      background: var(--ok-bg);
      border-color: var(--accent);
    }
  }
  &__scroll {
    max-height: 40dvh;
    overflow: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: left;
    vertical-align: top;
    padding: 6px 8px;
    border-bottom: 1px solid var(--line);
  }
  th {
    font-size: 13px;
    color: var(--muted);
  }
}
</style>
