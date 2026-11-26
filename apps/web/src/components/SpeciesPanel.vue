<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { api, type Species, type TaxonHit } from "../api";
import { alreadyInProject, matchedAlias } from "../speciesPick";
import SpeciesLinkEditor from "./SpeciesLinkEditor.vue";
import { catalogSize, useTaxaSearch } from "../useTaxaSearch";

const props = defineProps<{ projectId: string; projectName: string; species: Species[]; canEdit: boolean }>();
const emit = defineEmits<{ close: []; changed: [] }>();

const newCommon = ref("");
const newScientific = ref("");
const newRare = ref(false);
const editingId = ref<string | null>(null);
const editCommon = ref("");
const editScientific = ref("");
const editRare = ref(false);
const confirmDelete = ref<string | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);

async function run(fn: () => Promise<void>) {
  busy.value = true;
  error.value = null;
  try {
    await fn();
    emit("changed");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

// ---- add from the national reference list
const listQuery = ref("");
const listed = ref(true);
const { hits, loading: searching, error: searchError, search } = useTaxaSearch(12);
onMounted(async () => (listed.value = (await catalogSize()) > 0));
watch(listQuery, (q) => search(q));
const fresh = computed(() => hits.value.filter((h) => !alreadyInProject(h, props.species)));
const hiddenCount = computed(() => hits.value.length - fresh.value.length);
const addingId = ref<string | null>(null);
async function addFromList(h: TaxonHit) {
  addingId.value = h.taicolId;
  await run(async () => {
    await api.addSpeciesFromCatalog(props.projectId, h.taicolId, false);
  });
  addingId.value = null;
}

// ---- tidy identifiers
const openId = ref<string | null>(null);
const toggleOpen = (id: string) => (openId.value = openId.value === id ? null : id);
const linkNote = ref<string | null>(null);
/** Species with a scientific name but no list entry: the ones "link by name" can try. */
const loose = computed(() => props.species.filter((s) => !s.taicolId && s.scientificName).length);
const unlinked = computed(() => props.species.filter((s) => !s.taicolId).length);
const noGbif = computed(() => props.species.filter((s) => !s.gbifKey).length);
async function linkExact() {
  linkNote.value = null;
  await run(async () => {
    const r = await api.linkSpeciesExact(props.projectId);
    linkNote.value = r.linked.length
      ? `已對應 ${r.linked.length} 個物種：${r.linked.map((x) => x.commonName).join("、")}。${r.skipped ? `另有 ${r.skipped} 個學名對不上，請按該列的「對應」手動處理。` : ""}`
      : "沒有學名完全相同的物種可以自動對應。請按各列的「對應」手動處理。";
  });
}

const add = () =>
  run(async () => {
    await api.addSpecies(props.projectId, newCommon.value.trim(), newScientific.value.trim(), newRare.value);
    newCommon.value = newScientific.value = "";
    newRare.value = false;
  });

function startEdit(s: Species) {
  editingId.value = s.id;
  editCommon.value = s.commonName;
  editScientific.value = s.scientificName ?? "";
  editRare.value = s.rare;
}
const saveEdit = (s: Species) =>
  run(async () => {
    await api.updateSpecies(s.id, editCommon.value.trim(), editScientific.value.trim(), editRare.value);
    editingId.value = null;
  });
const remove = (s: Species) =>
  run(async () => {
    confirmDelete.value = null;
    await api.deleteSpecies(s.id);
  });
</script>

<template>
  <section class="panel" aria-label="物種清單">
    <header>
      <h2>物種清單 <span class="muted">· {{ projectName }}</span></h2>
      <button class="link" @click="emit('close')">關閉</button>
    </header>
    <p class="muted intro">
      這個專案可以標記的物種。<strong>學名</strong>會寫進 Camtrap DP 匯出（沒有學名的動物匯出時會被提醒）。已被標記使用的物種不能刪除。<strong>稀有</strong>只是提示：標記到稀有物種時，事件上會建議你備份影片，不會自動備份。
    </p>

    <div v-if="canEdit && species.length && (unlinked || noGbif)" class="tidy" role="status">
      <span>
        <template v-if="unlinked">{{ unlinked }} 個物種還沒對應名錄</template><template v-if="unlinked && noGbif">，</template>
        <template v-if="noGbif">{{ noGbif }} 個沒有 GBIF 識別碼</template>。匯出 Camtrap DP 時，有識別碼的物種資料比較完整。
      </span>
      <button v-if="loose" type="button" :disabled="busy" @click="linkExact">自動對應學名相同的物種</button>
    </div>
    <p v-if="linkNote" class="ok small" role="status">{{ linkNote }}</p>

    <table>
      <thead>
        <tr><th>名稱</th><th>學名</th><th>名錄</th><th>稀有</th><th>使用次數</th><th v-if="canEdit"></th></tr>
      </thead>
      <tbody>
        <template v-for="s in species" :key="s.id">
        <tr>
          <template v-if="editingId === s.id">
            <td><input v-model="editCommon" type="text" maxlength="100" :aria-label="`${s.commonName} 的名稱`" /></td>
            <td><input v-model="editScientific" type="text" maxlength="200" :aria-label="`${s.commonName} 的學名`" /></td>
            <td class="muted small">{{ s.taicolId ? "名錄" : "—" }}</td>
            <td><input v-model="editRare" type="checkbox" :aria-label="`${s.commonName} 是稀有物種`" /></td>
            <td>{{ s.usageCount }}</td>
            <td class="end">
              <button class="primary" :disabled="busy || !editCommon.trim()" @click="saveEdit(s)">儲存</button>
              <button class="link" @click="editingId = null">取消</button>
            </td>
          </template>
          <template v-else>
            <td>{{ s.commonName }}</td>
            <td><i v-if="s.scientificName">{{ s.scientificName }}</i><span v-else class="muted">—</span></td>
            <td class="small">
              <template v-if="s.taicolId">
                <span class="muted">TaiCOL</span>
                <a v-if="s.gbifKey" :href="`https://www.gbif.org/species/${s.gbifKey}`" target="_blank" rel="noopener noreferrer" title="在 GBIF 開啟">GBIF {{ s.gbifKey }}</a>
                <span v-else class="warn" title="這個物種在 GBIF 找不到安全的對應，匯出時不帶 GBIF 識別碼">無 GBIF</span>
              </template>
              <span v-else class="muted" title="手動新增，沒有對應名錄">手動</span>
            </td>
            <td>{{ s.rare ? "稀有" : "" }}</td>
            <td>{{ s.usageCount }}</td>
            <td v-if="canEdit" class="end">
              <template v-if="confirmDelete === s.id">
                <button class="danger" :disabled="busy" @click="remove(s)">確定刪除</button>
                <button class="link" @click="confirmDelete = null">取消</button>
              </template>
              <template v-else>
                <button class="link" :aria-expanded="openId === s.id" title="對應名錄、設定 GBIF 識別碼" @click="toggleOpen(s.id)">對應</button>
                <button class="link" @click="startEdit(s)">編輯</button>
                <button class="link" :disabled="s.usageCount > 0" :title="s.usageCount > 0 ? '已被標記使用' : ''" @click="confirmDelete = s.id">刪除</button>
              </template>
            </td>
          </template>
        </tr>
        <tr v-if="openId === s.id" class="sub">
          <td colspan="6">
            <SpeciesLinkEditor :species="s" :all="species" @changed="emit('changed')" @close="openId = null" />
          </td>
        </tr>
        </template>
        <tr v-if="!species.length"><td colspan="6" class="muted empty">還沒有物種。標記事件時也可以直接新增。</td></tr>
      </tbody>
    </table>

    <section v-if="canEdit" class="catalog" aria-label="從名錄加入">
      <h3>從全台物種名錄加入</h3>
      <input v-model="listQuery" type="search" placeholder="輸入中文名或學名搜尋，例如：石虎、水鹿、Lophura" aria-label="搜尋物種名錄" autocomplete="off" />
      <p v-if="!listed" class="muted small">物種名錄還沒匯入。請管理員在伺服器執行 <code>pnpm cli import-taxa</code>。</p>
      <p v-if="searchError" class="err" role="alert">搜尋失敗：{{ searchError }}</p>
      <ul v-if="fresh.length" class="hits">
        <li v-for="h in fresh" :key="h.taicolId">
          <div>
            <strong>{{ h.commonNameZh ?? h.scientificName }}</strong>
            <i class="muted"> {{ h.scientificName }}</i>
            <span v-if="h.rank === 'Subspecies'" class="pill">亞種</span>
            <span v-if="h.isEndemic" class="pill">特有</span>
            <span v-if="h.protectedLevel" class="pill warn">保育 {{ h.protectedLevel }}</span>
            <span v-if="matchedAlias(h, listQuery)" class="muted small"> 別名：{{ matchedAlias(h, listQuery) }}</span>
            <div class="muted small">{{ [h.className, h.orderName, h.familyName].filter(Boolean).join(" › ") }}<template v-if="!h.gbifKey"> · 無 GBIF 對應</template></div>
          </div>
          <button type="button" :disabled="busy || addingId === h.taicolId" @click="addFromList(h)">加入專案</button>
        </li>
      </ul>
      <p v-else-if="listQuery.trim() && !searching && listed && !searchError" class="muted small">
        {{ hiddenCount ? "符合的物種都已經在這個專案裡了。" : "名錄裡找不到這個名稱。可以用下方表單手動新增。" }}
      </p>
      <p v-if="searching" class="muted small">搜尋中…</p>
    </section>

    <form v-if="canEdit" class="add" @submit.prevent="add">
      <h3 class="full">找不到時，手動新增</h3>
      <label>
        中文名稱
        <input v-model="newCommon" type="text" maxlength="100" required placeholder="例如：山羌" />
      </label>
      <label>
        學名
        <input v-model="newScientific" type="text" maxlength="200" placeholder="例如：Muntiacus reevesi" />
      </label>
      <label class="check">
        <input v-model="newRare" type="checkbox" />
        稀有物種（標記時提示備份）
      </label>
      <button class="primary" type="submit" :disabled="busy || !newCommon.trim()">新增物種</button>
    </form>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.panel {
  background: var(--surface);
  border: 1px solid var(--accent);
  border-radius: 8px;
  padding: 16px 20px;
  margin-bottom: 16px;
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
h2 {
  margin: 0;
  font-size: 1.05rem;
}
.intro {
  margin: 8px 0 12px;
  max-width: 70ch;
}
table {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 14px;
}
th,
td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
}
th {
  font-size: 0.8rem;
  color: var(--muted);
  font-weight: 600;
}
.end {
  white-space: nowrap;
  text-align: right;
}
.empty {
  text-align: center;
  padding: 20px;
}
.check {
  flex-direction: row;
  align-items: center;
  gap: 6px;
  padding-bottom: 6px;
}
.add {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-end;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
}
.err {
  color: var(--danger);
}
.small {
  font-size: 0.8rem;
}
.ok {
  color: var(--ok);
}
.tidy {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 8px 12px;
  margin-bottom: 10px;
  border-radius: 8px;
  background: var(--corrected-bg);
  color: var(--corrected);
  font-size: 0.9rem;
}
tr.sub td {
  background: var(--bg);
}
td a {
  color: var(--accent);
}
.warn {
  color: var(--suspect);
}
.catalog {
  border-top: 1px solid var(--line);
  padding: 12px 0;
  margin-bottom: 8px;
}
h3 {
  margin: 0 0 8px;
  font-size: 0.95rem;
}
h3.full {
  flex-basis: 100%;
}
.catalog input[type="search"] {
  width: 100%;
  max-width: 520px;
}
.hits {
  list-style: none;
  margin: 10px 0 0;
  padding: 0;
  max-width: 720px;
}
.hits li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
}
.pill {
  margin-left: 6px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--corrected-bg);
  color: var(--corrected);
  font-size: 0.7rem;
  font-weight: 600;
}
.pill.warn {
  background: var(--suspect-bg);
  color: var(--suspect);
}
</style>
