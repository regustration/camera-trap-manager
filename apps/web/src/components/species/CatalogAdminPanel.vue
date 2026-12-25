<script setup lang="ts">
// 系統設定「物種名錄」：瀏覽整份名錄（全系統共用）與更新。只有系統管理員看得到。
import { computed, onMounted, reactive, ref, watch } from "vue";
import { NButton, NCheckbox, NInput, NModal, NPagination } from "naive-ui";
import { taxonIdUrl } from "@ctm/core/taxa";
import { api, type CatalogOverview, type CatalogRow, type CatalogUpdate } from "@/api";
import UiSelect from "@/components/shared/UiSelect.vue";
import { CHANGE_LABEL, CLASS_LABEL, LEVELS, emptyFilter, filterCatalog, isStale, saveCsv } from "@/lib/species/catalogList";
import CatalogUpdateDialog from "./CatalogUpdateDialog.vue";

const PAGE = 25;
const data = ref<CatalogOverview | null>(null);
const pending = ref<CatalogUpdate | null>(null);
const error = ref<string | null>(null);
const filter = reactive(emptyFilter());
const page = ref(1);
const detail = ref<CatalogRow | null>(null);
const updating = ref(false);

const items = computed(() => data.value?.items ?? []);
const classOptions = [{ label: "全部類群", value: "" }, ...Object.entries(CLASS_LABEL).map(([value, label]) => ({ label, value }))];
const levelOptions = [
  { label: "全部保育等級", value: "" },
  { label: "所有保育類", value: "any" },
  ...LEVELS.map((l) => ({ label: `保育 ${l}`, value: l })),
  { label: "一般類", value: "none" },
];
const stats = computed(() => ({
  byClass: Object.entries(CLASS_LABEL).map(([key, label]) => ({ key, label, n: items.value.filter((t) => t.className === key).length })),
  byLevel: LEVELS.map((key) => ({ key, n: items.value.filter((t) => t.protectedLevel === key).length })),
  noGbif: items.value.filter((t) => t.gbifKey === null).length,
}));

const filtered = computed(() => filterCatalog(items.value, filter));
const shown = computed(() => filtered.value.slice((page.value - 1) * PAGE, page.value * PAGE));
watch(filter, () => (page.value = 1));
const filtering = computed(() => Object.values(filter).some(Boolean));
const clearFilters = () => Object.assign(filter, emptyFilter());

async function load() {
  try {
    const [overview, update] = await Promise.all([api.catalog(), api.catalogUpdate()]);
    data.value = overview;
    pending.value = update.update;
    error.value = null;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
onMounted(load);

function closeUpdate() {
  updating.value = false;
  void load();
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("sv-SE") : "—");
const SOURCE_LABEL = { online: "線上抓取", bundled: "程式附的快照", cli: "命令列匯入" } as const;
const summary = (changes: Record<string, number>) =>
  Object.entries(changes)
    .map(([k, n]) => `${CHANGE_LABEL[k as keyof typeof CHANGE_LABEL] ?? k} ${n}`)
    .join("、") || "內容沒有異動";

function exportCsv() {
  saveCsv(
    "species-catalog.csv",
    ["taicolId", "類群", "中文名", "學名", "保育等級", "IUCN", "特有種", "GBIF key", "使用專案"],
    filtered.value.map((t) => [t.taicolId, CLASS_LABEL[t.className ?? ""] ?? t.className, t.commonNameZh, t.scientificName, t.protectedLevel, t.iucn, t.isEndemic ? "是" : "", t.gbifKey, t.projects.join("、")]),
  );
}
</script>

<template>
  <div class="catalog-admin">
    <p v-if="error" class="catalog-admin__error" role="alert">
      {{ error }} <NButton text type="primary" @click="load">重試</NButton>
    </p>
    <p v-else-if="!data" class="muted">載入中…</p>

    <template v-if="data">
      <section class="catalog-admin__status">
        <div class="catalog-admin__head">
          <div v-if="items.length">
            <strong>{{ data.version }}</strong>
            <span class="muted">　匯入於 {{ day(data.importedAt) }}・共 {{ items.length.toLocaleString() }} 筆</span>
          </div>
          <div v-else>名錄還沒匯入。</div>
          <NButton type="primary" @click="updating = true">{{ pending ? "查看進行中的更新" : "更新名錄" }}</NButton>
        </div>
        <div v-if="items.length" class="catalog-admin__chips">
          <button v-for="c in stats.byClass" :key="c.key" type="button" :aria-pressed="filter.className === c.key" @click="filter.className = filter.className === c.key ? '' : c.key">
            {{ c.label }} <b>{{ c.n }}</b>
          </button>
          <span class="catalog-admin__sep" />
          <button v-for="l in stats.byLevel" :key="l.key" type="button" :aria-pressed="filter.level === l.key" @click="filter.level = filter.level === l.key ? '' : l.key">
            保育 {{ l.key }} <b>{{ l.n }}</b>
          </button>
          <button type="button" :aria-pressed="filter.noGbif" @click="filter.noGbif = !filter.noGbif">缺 GBIF key <b>{{ stats.noGbif }}</b></button>
        </div>
        <p v-if="isStale(data.importedAt)" class="catalog-admin__stale" role="status">名錄已超過 12 個月沒有更新，建議對照農業部公告後更新。</p>
      </section>

      <section class="catalog-admin__filters">
        <NInput v-model:value="filter.q" clearable placeholder="搜尋中文名、別名或學名" class="catalog-admin__search" />
        <UiSelect v-model="filter.className" :options="classOptions" label="類群" />
        <UiSelect v-model="filter.level" :options="levelOptions" label="保育等級" />
        <div class="catalog-admin__checks">
          <NCheckbox v-model:checked="filter.endemic">特有種</NCheckbox>
          <NCheckbox v-model:checked="filter.noGbif">缺 GBIF key</NCheckbox>
          <NCheckbox v-model:checked="filter.inUse">專案使用中</NCheckbox>
        </div>
      </section>

      <div class="catalog-admin__bar">
        <span class="muted">符合 {{ filtered.length.toLocaleString() }} 筆</span>
        <NButton v-if="filtering" text type="primary" @click="clearFilters">清除篩選</NButton>
        <NButton size="small" :disabled="!filtered.length" @click="exportCsv">匯出 CSV</NButton>
      </div>

      <table v-if="shown.length" class="catalog-admin__table">
        <thead>
          <tr>
            <th>中文名</th>
            <th>學名</th>
            <th class="wide">類群</th>
            <th>保育</th>
            <th class="wide">IUCN</th>
            <th class="wide">使用中</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="t in shown" :key="t.taicolId" @click="detail = t">
            <td>
              <button type="button" class="catalog-admin__name" @click.stop="detail = t">{{ t.commonNameZh ?? "（無中文名）" }}</button>
              <span v-if="t.isEndemic" class="catalog-admin__tag">特有</span>
              <span v-if="t.rank === 'Subspecies'" class="catalog-admin__tag">亞種</span>
            </td>
            <td><i>{{ t.scientificName }}</i></td>
            <td class="wide">{{ CLASS_LABEL[t.className ?? ""] ?? t.className }}</td>
            <td><span v-if="t.protectedLevel" class="catalog-admin__level">{{ t.protectedLevel }}</span></td>
            <td class="wide">{{ t.iucn }}</td>
            <td class="wide">{{ t.projects.length ? `${t.projects.length} 個專案` : "" }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else-if="items.length" class="muted">沒有符合的物種。</p>

      <NPagination v-if="filtered.length > PAGE" v-model:page="page" :page-count="Math.ceil(filtered.length / PAGE)" :page-slot="7" />

      <details v-if="data.history.length">
        <summary>更新紀錄</summary>
        <ul>
          <li v-for="h in data.history" :key="h.at">{{ day(h.at) }}　{{ h.by ?? "—" }}・{{ SOURCE_LABEL[h.source] }}・{{ h.version }}・{{ summary(h.changes) }}</li>
        </ul>
      </details>
    </template>

    <NModal :show="!!detail" preset="card" :title="detail?.commonNameZh ?? detail?.scientificName" :style="{ width: 'min(520px, 94vw)' }" @update:show="detail = null">
      <dl v-if="detail" class="catalog-admin__detail">
        <dt>學名</dt>
        <dd><i>{{ detail.scientificName }}</i> {{ detail.author }}</dd>
        <dt>分類</dt>
        <dd>{{ CLASS_LABEL[detail.className ?? ""] ?? detail.className }}・{{ detail.orderName }}・{{ detail.familyName }}（{{ detail.rank === "Species" ? "種" : "亞種" }}）</dd>
        <dt>別名</dt>
        <dd>{{ detail.aliases.join("、") || "—" }}</dd>
        <dt>保育等級</dt>
        <dd>{{ detail.protectedLevel ? `第 ${detail.protectedLevel} 級` : "一般類" }}</dd>
        <dt>IUCN</dt>
        <dd>{{ detail.iucn ?? "—" }}</dd>
        <dt>特有種</dt>
        <dd>{{ detail.isEndemic ? "是" : "否" }}</dd>
        <dt>外部資料</dt>
        <dd>
          <a :href="`https://taicol.tw/taxon/${detail.taicolId}`" target="_blank" rel="noopener">TaiCOL</a>
          <a v-if="detail.gbifKey" :href="taxonIdUrl(detail)!.url" target="_blank" rel="noopener">GBIF</a>
          <span v-else class="muted">沒有 GBIF key</span>
        </dd>
        <dt>使用專案</dt>
        <dd>{{ detail.projects.join("、") || "目前沒有專案使用" }}</dd>
      </dl>
    </NModal>

    <CatalogUpdateDialog v-if="updating" :initial="pending" @close="closeUpdate" />
  </div>
</template>

<style scoped lang="scss">
.catalog-admin {
  display: flex;
  flex-direction: column;
  gap: 12px;

  &__status {
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 12px 14px;
  }
  &__head,
  &__bar,
  &__filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
  }
  &__head {
    justify-content: space-between;
  }
  &__bar > :last-child {
    margin-left: auto;
  }
  &__chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;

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
  &__sep {
    width: 1px;
    background: var(--line);
    margin: 0 4px;
  }
  &__stale,
  &__error {
    margin: 10px 0 0;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--suspect-bg);
    color: var(--suspect);
  }
  &__search {
    flex: 1 1 220px;
  }
  &__filters :deep(.ui-select-wrap) {
    width: 170px;
  }
  &__checks {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    flex-basis: 100%;
  }
  &__table {
    width: 100%;
    border-collapse: collapse;

    th,
    td {
      text-align: left;
      padding: 6px 8px;
      border-bottom: 1px solid var(--line);
    }
    th {
      white-space: nowrap;
      font-size: 13px;
      color: var(--muted);
    }
    tbody tr {
      cursor: pointer;
    }
    tbody tr:hover {
      background: var(--ok-bg);
    }
  }
  &__name {
    border: none !important;
    background: none !important;
    padding: 0 !important;
    font-weight: 600;
    text-align: left;
  }
  &__tag {
    margin-left: 6px;
    padding: 0 6px;
    border: 1px solid var(--line);
    border-radius: 999px;
    font-size: 12px;
    color: var(--muted);
  }
  &__level {
    padding: 0 6px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
    background: var(--suspect-bg);
    color: var(--suspect);
  }
  &__detail {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 6px 16px;
    margin: 0;

    dt {
      color: var(--muted);
    }
    dd {
      margin: 0;
    }
    a {
      margin-right: 12px;
      color: var(--accent);
    }
  }
}
@media (max-width: 700px) {
  .catalog-admin .wide {
    display: none;
  }
}
</style>
