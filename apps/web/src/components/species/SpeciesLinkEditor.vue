<script setup lang="ts">
// Tidy one species' identifiers: tie it to the national list (TaiCOL), and set or fix its GBIF key.
// These are what the Camtrap DP export carries as the taxon identifier.
import { computed, onMounted, ref } from "vue";
import { type GbifCandidate, type Species, api } from "@/api";
import { alreadyInProject } from "@/lib/species/speciesPick";
import { useTaxaSearch } from "@/lib/species/useTaxaSearch";

const props = defineProps<{ species: Species; all: Species[] }>();
const emit = defineEmits<{ changed: []; close: [] }>();

const busy = ref(false);
const error = ref<string | null>(null);
const note = ref<string | null>(null);

async function run(fn: () => Promise<void>) {
  busy.value = true;
  error.value = null;
  note.value = null;
  try {
    await fn();
    emit("changed");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

// ---- the national list
const linked = computed(() => !!props.species.taicolId);
const query = ref(props.species.commonName);
const { hits, loading, error: searchError, search } = useTaxaSearch(8);
onMounted(() => {
  if (!linked.value) search(query.value);
});
const usedBy = (taicolId: string) => props.all.find((s) => s.taicolId === taicolId && s.id !== props.species.id)?.commonName ?? null;

const link = (taicolId: string, scientificName: string) =>
  run(async () => {
    const r = await api.linkSpecies(props.species.id, taicolId);
    note.value = r.scientificNameChanged ? `已對應。學名改為 ${scientificName}。` : "已對應。";
  });
const unlink = () =>
  run(async () => {
    await api.unlinkSpecies(props.species.id);
    note.value = "已取消對應（名稱保留）。";
  });

// ---- GBIF
const candidates = ref<GbifCandidate[] | null>(null);
const finding = ref(false);
const typed = ref("");
const sciName = computed(() => props.species.scientificName ?? "");

async function findCandidates() {
  finding.value = true;
  error.value = null;
  try {
    candidates.value = (await api.gbifCandidates(sciName.value || props.species.commonName)).items;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    finding.value = false;
  }
}
const setKey = (key: number | string | null) =>
  run(async () => {
    const r = await api.setGbifKey(props.species.id, key);
    typed.value = "";
    candidates.value = null;
    if (!r.checked) note.value = "已清除 GBIF 識別碼。";
    else
      note.value = `已設定：${r.checked.name ?? ""}${r.checked.rank ? `（${r.checked.rank}）` : ""}${r.checked.followedSynonym ? " — 那是同物異名，已改用接受名的識別碼" : ""}`;
  });
const STATUS: Record<string, string> = { ACCEPTED: "接受名", SYNONYM: "同物異名", DOUBTFUL: "存疑" };
</script>

<template lang="pug">
  .editor(role="group" :aria-label="`${species.commonName} 的名錄與 GBIF 對應`")
    //- ================================================= list
    section
      h3 物種名錄（TaiCOL）
      template(v-if="linked")
        p
          | 已對應：
          a(:href="`https://taicol.tw/taxon/${species.taicolId}`" target="_blank" rel="noopener noreferrer") {{ species.taicolId }}
          button.link(type="button" :disabled="busy" @click="unlink") 取消對應
        p.muted.small 取消後名稱不變，只是不再帶名錄識別碼。
      template(v-else)
        p.muted.small 對應到名錄後，學名、分類和 GBIF 識別碼會一起帶上，匯出 Camtrap DP 時更完整。
        input(
          v-model="query"
          type="search"
          placeholder="搜尋名錄：中文名或學名"
          aria-label="搜尋名錄"
          autocomplete="off"
          @input="search(query)"
        )
        ul.hits(v-if="hits.length")
          li(v-for="h in hits" :key="h.taicolId")
            div
              strong {{ h.commonNameZh ?? h.scientificName }}
              | #{' '}
              i.muted {{ h.scientificName }}
              span.pill(v-if="h.rank === 'Subspecies'") 亞種
              span.pill.warn(v-if="h.protectedLevel") 保育 {{ h.protectedLevel }}
              .muted.small(v-if="species.scientificName && species.scientificName !== h.scientificName") 學名會從「{{ species.scientificName }}」改為「{{ h.scientificName }}」
              .warn.small(v-if="usedBy(h.taicolId)") 已被「{{ usedBy(h.taicolId) }}」使用
              .muted.small(
                v-else-if="alreadyInProject(h, all.filter((s) => s.id !== species.id)) && !usedBy(h.taicolId)"
              ) 專案裡有同學名的物種
            button(
              type="button"
              :disabled="busy || !!usedBy(h.taicolId)"
              @click="link(h.taicolId, h.scientificName)"
            ) 對應
        p.muted.small(v-else-if="query.trim() && !loading && !searchError") 名錄裡找不到。
        p.err(v-if="searchError" role="alert") {{ searchError }}
    //- ================================================= GBIF
    section
      h3 GBIF 識別碼
      p(v-if="species.gbifKey")
        | 目前：
        a(:href="`https://www.gbif.org/species/${species.gbifKey}`" target="_blank" rel="noopener noreferrer") {{ species.gbifKey }}
        button.link(type="button" :disabled="busy" @click="setKey(null)") 清除
      p.warn.small(v-else) 沒有 GBIF 識別碼。匯出時會改用{{ linked ? " TaiCOL 連結" : "學名（沒有識別碼）" }}。
      .row
        button(type="button" :disabled="finding || busy" @click="findCandidates") {{ finding ? "搜尋中…" : `在 GBIF 找「${sciName || species.commonName}」` }}
        form.key(@submit.prevent="typed.trim() && setKey(typed.trim())")
          input(
            v-model="typed"
            type="text"
            placeholder="貼上 GBIF 識別碼或物種網址"
            aria-label="GBIF 識別碼"
            autocomplete="off"
          )
          button(type="submit" :disabled="busy || !typed.trim()") 使用
      ul.hits(v-if="candidates")
        li(v-for="c in candidates" :key="c.key")
          div
            strong {{ c.scientificName }}
            span.pill(v-if="c.rank") {{ c.rank }}
            span.pill(:class="{ warn: c.status !== 'ACCEPTED' }") {{ STATUS[c.status ?? ''] ?? c.status ?? "—" }}
            .muted.small
              | {{ c.family ?? "" }} · 
              a(:href="`https://www.gbif.org/species/${c.key}`" target="_blank" rel="noopener noreferrer") {{ c.key }}
          button(type="button" :disabled="busy" @click="setKey(c.key)") 使用
        li.muted.small(v-if="!candidates.length") GBIF 沒有找到相近的名稱。
      p.muted.small(v-if="candidates?.length") 選之前請確認階層和學名是同一種動物：TaiCOL 與 GBIF 對分類的看法有時不同（例如亞種與種）。
    p.ok(v-if="note" role="status") {{ note }}
    p.err(v-if="error" role="alert") {{ error }}
    .foot
      button.link(type="button" @click="emit('close')") 收合
</template>

<style scoped>
.editor {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 12px 28px;
  padding: 12px 4px;
}
h3 {
  margin: 0 0 6px;
  font-size: 0.9rem;
}
p {
  margin: 4px 0;
}
.small {
  font-size: 0.8rem;
}
.warn {
  color: var(--suspect);
}
.ok {
  color: var(--ok);
  grid-column: 1 / -1;
}
.err {
  color: var(--danger);
  grid-column: 1 / -1;
}
.foot {
  grid-column: 1 / -1;
  text-align: right;
}
input[type="search"],
.key input {
  width: 100%;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 6px;
}
.key {
  display: flex;
  gap: 6px;
  flex: 1 1 240px;
}
.hits {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
}
.hits li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 6px 0;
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
a {
  color: var(--accent);
}
</style>
