<script setup lang="ts">
import { vReveal } from "@/lib/reveal";
import { computed, onMounted, ref, watch } from "vue";
import { api, type Species, type TaxonHit } from "@/api";
import CatalogPicker from "./CatalogPicker.vue";
import FormDialog from "@/components/shared/FormDialog.vue";
import SpeciesEditForm from "./SpeciesEditForm.vue";
import SpeciesLinkEditor from "./SpeciesLinkEditor.vue";

const props = defineProps<{ projectId: string; projectName: string; species: Species[]; canEdit: boolean }>();
const emit = defineEmits<{ close: []; changed: [] }>();

const newCommon = ref("");
const newScientific = ref("");
const newRare = ref(false);
const newAlien = ref(false); // unticked: the server still marks cat / dog / white-rumped shama by name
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

// ---- add: a dialog. Picking from the national list only sets the species aside here; nothing is added to the project
// until 新增物種 is pressed. What is not in the list can be typed in below.
const addOpen = ref(false);
const listQuery = ref("");
const staged = ref<TaxonHit[]>([]);
function openAdd() {
  listQuery.value = "";
  staged.value = [];
  error.value = null;
  addOpen.value = true;
}
function stage(h: TaxonHit) {
  if (!staged.value.some((x) => x.taicolId === h.taicolId)) staged.value.push(h);
  listQuery.value = "";
}
const unstage = (h: TaxonHit) => (staged.value = staged.value.filter((x) => x.taicolId !== h.taicolId));
const canSubmit = computed(() => staged.value.length > 0 || newCommon.value.trim() !== "");

// ---- tidy identifiers
// One block at a time opens under a row: the list / GBIF link ("link") or the name and flags ("edit").
const opened = ref<{ id: string; mode: "link" | "edit" } | null>(null);
const isOpen = (id: string, mode: "link" | "edit") => opened.value?.id === id && opened.value.mode === mode;
const toggleOpen = (id: string, mode: "link" | "edit") => (opened.value = isOpen(id, mode) ? null : { id, mode });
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
    // one at a time; if one fails, the ones already added are gone from the list and the rest stay for another try
    for (const h of [...staged.value]) {
      await api.addSpeciesFromCatalog(props.projectId, h.taicolId, false);
      unstage(h);
    }
    if (newCommon.value.trim()) {
      await api.addSpecies(props.projectId, newCommon.value.trim(), newScientific.value.trim(), newRare.value, newAlien.value || undefined);
      newCommon.value = newScientific.value = "";
      newRare.value = false;
      newAlien.value = false;
    }
    addOpen.value = false;
  });

const remove = (s: Species) =>
  run(async () => {
    confirmDelete.value = null;
    await api.deleteSpecies(s.id);
  });
</script>

<template lang="pug">
  section.panel(aria-label="物種清單")
    header
      h2
        | 物種清單 
        span.muted · {{ projectName }}
      button.link(@click="emit('close')") 關閉
    p.muted.intro 這個專案可以標記的物種。已被標記使用的物種不能刪除。
    details.species-panel__help
      summary 學名、稀有、外來種是什麼意思？
      dl
        dt 學名
        dd 會寫進 Camtrap DP 匯出（沒有學名的動物匯出時會被提醒）。
        dt 稀有
        dd 只是提示：標記到稀有物種時，事件上會建議你備份影片，不會自動備份。
        dt 外來種
        dd 貓、犬、白腰鵲鴝會自動標上；統計與報告會把外來種和原生動物分開顯示，報告文字也會註明有記錄到外來種。
    .tidy(v-if="canEdit && species.length && (unlinked || noGbif)" role="status")
      span
        template(v-if="unlinked") {{ unlinked }} 個物種還沒對應名錄
        template(v-if="unlinked && noGbif") ，
        template(v-if="noGbif") {{ noGbif }} 個沒有 GBIF 識別碼
        | 。匯出 Camtrap DP 時，有識別碼的物種資料比較完整。
      button(v-if="loose" type="button" :disabled="busy" @click="linkExact") 自動對應學名相同的物種
    p.ok.small(v-if="linkNote" role="status") {{ linkNote }}
    .flex.justify-end.mb-3(v-if="canEdit")
      button.primary(type="button" @click="openAdd") 新增物種
    table
      thead
        tr
          th 名稱
          th 學名
          th 名錄
          th.nw 珍稀程度
          th.num 使用次數
          th.end(v-if="canEdit")
            span.sr-only 操作
      tbody
        template(v-for="s in species" :key="s.id")
          tr(:class="{ open: opened?.id === s.id }")
            td {{ s.commonName }}
            td
              i(v-if="s.scientificName") {{ s.scientificName }}
              span.muted(v-else) —
            td.small
              template(v-if="s.taicolId")
                span.muted TaiCOL
                a(
                  v-if="s.gbifKey"
                  :href="`https://www.gbif.org/species/${s.gbifKey}`"
                  target="_blank"
                  rel="noopener noreferrer"
                  title="在 GBIF 開啟"
                ) GBIF {{ s.gbifKey }}
                span.warn(v-else title="這個物種在 GBIF 找不到安全的對應，匯出時不帶 GBIF 識別碼") 無 GBIF
              span.muted(v-else title="手動新增，沒有對應名錄") 手動
            td
              .tags(v-if="s.rare || s.alien || s.protectedLevel")
                span.pill.protected(v-if="s.protectedLevel" :title="`野生動物保育法 第 ${s.protectedLevel} 級`") 保育 {{ s.protectedLevel }}
                span.pill.rare(v-if="s.rare") 稀有
                span.pill.alien(v-if="s.alien") 外來種
            td.num {{ s.usageCount }}
            td.end(v-if="canEdit")
              .acts
                template(v-if="confirmDelete === s.id")
                  button.danger(:disabled="busy" @click="remove(s)") 確定刪除
                  button.link(@click="confirmDelete = null") 取消
                template(v-else)
                  button.act(
                    type="button"
                    aria-label="對應名錄、設定 GBIF 識別碼"
                    title="對應名錄、設定 GBIF 識別碼"
                    :aria-expanded="isOpen(s.id, 'link')"
                    :class="{ on: isOpen(s.id, 'link') }"
                    @click="toggleOpen(s.id, 'link')"
                  )
                    svg(viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true")
                      path(d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5")
                      path(d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5")
                  button.act(
                    type="button"
                    aria-label="編輯名稱與標記"
                    title="編輯"
                    :aria-expanded="isOpen(s.id, 'edit')"
                    :class="{ on: isOpen(s.id, 'edit') }"
                    @click="toggleOpen(s.id, 'edit')"
                  )
                    svg(viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true")
                      path(d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z")
                  button.act.del(
                    type="button"
                    aria-label="刪除"
                    :disabled="s.usageCount > 0"
                    :title="s.usageCount > 0 ? '已被標記使用，不能刪除' : '刪除'"
                    @click="confirmDelete = s.id"
                  )
                    svg(viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true")
                      path(d="M3 6h18")
                      path(d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6")
                      path(d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2")
                      path(d="M10 11v6")
                      path(d="M14 11v6")
          tr.sub(v-if="canEdit && opened?.id === s.id")
            td(colspan="6")
              SpeciesLinkEditor(v-if="opened.mode === 'link'" :species="s" :all="species" @changed="emit('changed')" @close="opened = null")
              SpeciesEditForm(v-else :species="s" @changed="emit('changed')" @close="opened = null")
        tr(v-if="!species.length")
          td.muted.empty(colspan="6") 還沒有物種。標記事件時也可以直接新增。
    FormDialog(v-if="canEdit && addOpen" title="新增物種" @close="addOpen = false")
      form(@submit.prevent="add")
        section.catalog(aria-label="從名錄選擇")
          h3 從全台物種名錄選擇
          CatalogPicker(v-model="listQuery" :species="species" :staged="staged" :busy="busy" @pick="stage")
          ul.staged(v-if="staged.length" aria-label="已選好的物種")
            li(v-for="h in staged" :key="h.taicolId")
              div
                strong {{ h.commonNameZh ?? h.scientificName }}
                i.muted {{ h.scientificName }}
                span.pill.alien(v-if="h.isAlien") 外來種
                .muted.small {{ [h.className, h.orderName, h.familyName].filter(Boolean).join(" › ") }}
              button.link(type="button" :aria-label="`移除 ${h.commonNameZh ?? h.scientificName}`" @click="unstage(h)") 移除
          p.muted.small(v-if="staged.length") 還沒加入：按下方「新增物種」才會加進專案。
        .add
          h3.full 找不到時，手動新增
          label
            | 中文名稱&#32;
            input(v-model="newCommon" type="text" maxlength="100" placeholder="例如：山羌")
          label
            | 學名&#32;
            input(v-model="newScientific" type="text" maxlength="200" placeholder="例如：Muntiacus reevesi")
          .checks
            label.check
              input(v-model="newRare" type="checkbox")
              |  稀有物種（標記時提示備份）
            label.check
              input(v-model="newAlien" type="checkbox")
              |  外來種
        p.err(v-reveal v-if="error" role="alert") {{ error }}
        .flex.gap-2.mt-4
          button.primary(type="submit" :disabled="busy || !canSubmit") 新增物種
          button(type="button" @click="addOpen = false") 取消
    p.err(v-reveal v-if="error && !addOpen" role="alert") {{ error }}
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
  display: block; /* a phone scrolls the table itself, not the page */
  overflow-x: auto;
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
.staged {
  list-style: none;
  margin: 10px 0 6px;
  padding: 0;

  li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    margin-bottom: 6px;
    background: var(--bg);
    border: 1px solid var(--accent);
    border-radius: 8px;
  }
  i {
    margin-left: 8px;
  }
}
.add {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 16px;
  align-items: end;

  .full {
    grid-column: 1 / -1;
  }
  .checks {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .check {
    padding-bottom: 0;
  }
  label:not(.check) input {
    width: 100%;
  }
  @media (max-width: 520px) {
    grid-template-columns: minmax(0, 1fr);
  }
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
  padding: 0 0 14px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--line);
}
h3 {
  margin: 0 0 8px;
  font-size: 0.95rem;
}
td input[type="text"] {
  width: 100%;
  min-width: 7rem;
  max-width: 16rem;
}
.checks {
  display: flex;
  flex-direction: column;
  gap: 2px;

  .check {
    padding-bottom: 0;
    white-space: nowrap;
  }
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;

  .pill {
    margin-left: 0;
  }
}
.nw {
  white-space: nowrap;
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
.pill.protected {
  background: color-mix(in srgb, var(--danger) 16%, transparent);
  color: var(--danger);
}
.pill.rare {
  background: var(--suspect-bg);
  color: var(--suspect);
}
.pill.alien {
  background: #f6e3ef;
  color: #a3306f;
}
.species-panel__help {
  margin: 0 0 12px;
  font-size: 0.9rem;
}
.species-panel__help summary {
  cursor: pointer;
  color: var(--muted);
}
.species-panel__help dt {
  font-weight: 600;
  margin-top: 6px;
}
.species-panel__help dd {
  margin: 0;
  color: var(--muted);
  max-width: 74ch;
}
th.num,
td.num {
  text-align: center;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
th.end,
td.end {
  width: 1%;
}
.acts {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.act {
  display: inline-grid;
  place-items: center;
  padding: 6px;
  border: none;
  background: none;
  border-radius: 6px;
  color: var(--accent);

  &:hover:not(:disabled),
  &.on {
    background: var(--ok-bg);
  }
  &.del {
    margin-left: 10px; /* keep 刪除 apart so a slip does not hit it */
  }
  &:disabled {
    color: var(--muted);
    opacity: 0.5;
  }
}
tr.open > td {
  border-bottom-color: transparent;
}
</style>
