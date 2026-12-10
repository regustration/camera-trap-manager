<script setup lang="ts">
// 製作報告: pick a period -> a draft is made (stats, text, best-rated files of each species) -> edit -> publish to Notion.
// Publishing shares the ORIGINAL files through pCloud public links, so the confirm step lists exactly what goes out.
import { computed, onMounted, reactive, ref } from "vue";
import { ApiError, api, type ReportCandidate, type ReportDetail, type ReportSummary } from "../api";
import { formatBytes } from "../format";
import StarRating from "./StarRating.vue";

const props = defineProps<{ projectId: string; isAdmin: boolean }>();

const STATUS: Record<string, string> = { DRAFT: "草稿", PUBLISHING: "發佈中", PUBLISHED: "已發佈", FAILED: "發佈失敗" };

const list = ref<ReportSummary[]>([]);
const ready = reactive({ notion: false, share: false });
const report = ref<ReportDetail | null>(null);
const candidates = ref<ReportCandidate[]>([]);
const showCandidates = ref(false);
const loading = ref(false);
const busy = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const localOnly = ref(false);
const confirming = ref(false);
const form = reactive({ title: "", from: "", to: "", perSpecies: 3 });
const title = ref("");
const body = ref("");

const dirty = computed(() => !!report.value && (title.value !== report.value.title || body.value !== report.value.bodyText));
const editable = computed(() => !!report.value?.editable);
const totalBytes = computed(() => report.value?.items.reduce((s, i) => s + i.sizeBytes, 0) ?? 0);
const groups = computed(() => {
  const m = new Map<string, { name: string; items: ReportDetail["items"] }>();
  for (const i of report.value?.items ?? []) {
    const k = i.speciesId ?? "";
    const g = m.get(k) ?? { name: i.speciesName, items: [] };
    g.items.push(i);
    m.set(k, g);
  }
  return [...m.values()];
});
const canPublish = computed(() => editable.value && props.isAdmin && !!report.value?.items.length && !dirty.value);

function fail(e: unknown) {
  if (e instanceof ApiError && e.status === 404 && !report.value) localOnly.value = true;
  else if (!(e instanceof ApiError && e.status === 401)) error.value = (e as Error).message;
}

async function loadList() {
  try {
    const r = await api.reports(props.projectId);
    list.value = r.reports;
    ready.notion = r.notionReady;
    ready.share = r.shareReady;
  } catch (e) {
    fail(e);
  }
}

async function open(id: string) {
  loading.value = true;
  error.value = notice.value = null;
  showCandidates.value = confirming.value = false;
  try {
    const r = await api.report(id);
    report.value = r;
    title.value = r.title;
    body.value = r.bodyText;
  } catch (e) {
    fail(e);
  } finally {
    loading.value = false;
  }
}

async function create() {
  busy.value = true;
  error.value = null;
  try {
    const { id } = await api.createReport(props.projectId, {
      title: form.title.trim() || undefined,
      from: form.from || undefined,
      to: form.to || undefined,
      perSpecies: form.perSpecies,
    });
    await open(id);
    await loadList();
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}

async function saveText() {
  if (!report.value) return;
  busy.value = true;
  error.value = notice.value = null;
  try {
    await api.updateReport(report.value.id, { title: title.value.trim(), bodyText: body.value });
    report.value.title = title.value.trim();
    report.value.bodyText = body.value;
    notice.value = "已儲存";
    await loadList();
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}

async function setItems(items: Array<{ mediaId: string; speciesId: string | null }>) {
  if (!report.value) return;
  busy.value = true;
  error.value = null;
  try {
    await api.setReportItems(report.value.id, items);
    const r = await api.report(report.value.id);
    report.value.items = r.items;
    if (showCandidates.value) candidates.value = (await api.reportCandidates(r.id)).candidates;
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
const keep = () => (report.value?.items ?? []).map((i) => ({ mediaId: i.mediaId, speciesId: i.speciesId }));
const remove = (mediaId: string) => setItems(keep().filter((i) => i.mediaId !== mediaId));
const add = (c: ReportCandidate) => setItems([...keep(), { mediaId: c.mediaId, speciesId: c.speciesId }]);

async function toggleCandidates() {
  showCandidates.value = !showCandidates.value;
  if (showCandidates.value && report.value) {
    try {
      candidates.value = (await api.reportCandidates(report.value.id)).candidates;
    } catch (e) {
      fail(e);
    }
  }
}

async function publish() {
  if (!report.value) return;
  const id = report.value.id;
  busy.value = true;
  error.value = notice.value = null;
  try {
    await api.publishReport(id);
    await open(id);
    notice.value = "已發佈到 Notion。請開啟頁面，用 Share → Publish 決定誰能看。";
    await loadList();
  } catch (e) {
    fail(e);
    const msg = error.value;
    await open(id); // shows the FAILED state; keep the message
    error.value = msg;
  } finally {
    busy.value = false;
  }
}

async function unshare() {
  if (!report.value || !window.confirm("撤銷後，Notion 頁面上的「下載原始檔」連結會全部失效。確定嗎？")) return;
  const id = report.value.id;
  busy.value = true;
  error.value = notice.value = null;
  try {
    const r = await api.unshareReport(id);
    await open(id);
    notice.value = `已撤銷 ${r.revoked} 個 pCloud 分享連結`;
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}

const back = () => {
  report.value = null;
  error.value = notice.value = null;
  void loadList();
};
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

onMounted(loadList);
</script>

<template>
  <section class="report">
    <p v-if="localOnly" class="banner" role="status">「製作報告」只在本機提供，這台伺服器沒有開啟這個功能。</p>
    <p v-if="error" class="banner error" role="alert">{{ error }}</p>
    <p v-if="notice" class="banner" role="status">{{ notice }}</p>

    <!-- ===== list + new ===== -->
    <template v-if="!report && !localOnly">
      <div class="card">
        <h3>製作新報告</h3>
        <p class="muted small">
          會產生統計圖表與報告文字，並自動為每個物種挑出評星最高的 {{ form.perSpecies }} 個檔案。之後可以修改，確認後才會發佈。
        </p>
        <form class="row" @submit.prevent="create">
          <label>標題（可留白）<input v-model="form.title" maxlength="200" placeholder="預設：專案名稱 調查報告" /></label>
          <label>起始日 <input v-model="form.from" type="date" /></label>
          <label>結束日 <input v-model="form.to" type="date" /></label>
          <label>每物種精選數 <input v-model.number="form.perSpecies" type="number" min="1" max="10" /></label>
          <button class="primary" :disabled="busy || (!!form.from && !!form.to && form.from > form.to)">產生預覽</button>
        </form>
        <p v-if="!ready.notion || !ready.share" class="muted small">
          尚未設定：{{ !ready.notion ? "Notion（NOTION_TOKEN、NOTION_PARENT_PAGE_ID）" : "" }}
          {{ !ready.share ? "pCloud 分享（PCLOUD_ACCESS_TOKEN、PCLOUD_STORAGE_PATH）" : "" }}。可以先做草稿，設定好才能發佈。
        </p>
      </div>

      <h3>歷史報告</h3>
      <p v-if="!list.length" class="muted">還沒有報告。</p>
      <ul v-else class="reports">
        <li v-for="r in list" :key="r.id">
          <button class="link" @click="open(r.id)">{{ r.title }}</button>
          <span class="badge" :class="r.status">{{ STATUS[r.status] }}</span>
          <span class="muted small">{{ day(r.createdAt) }}</span>
          <a v-if="r.notionUrl" :href="r.notionUrl" target="_blank" rel="noopener noreferrer">Notion</a>
        </li>
      </ul>
    </template>

    <!-- ===== editor ===== -->
    <template v-else-if="report">
      <p>
        <button class="link" @click="back">← 回到報告列表</button>
        <span class="badge" :class="report.status">{{ STATUS[report.status] }}</span>
      </p>
      <p v-if="report.error" class="banner error">{{ report.error }}</p>
      <p v-if="!editable" class="muted small">
        這份報告已{{ report.status === "PUBLISHING" ? "在發佈中" : "發佈" }}，內容不能再修改；要改請重新製作一份。
      </p>

      <div class="card">
        <label class="block">標題<input v-model="title" maxlength="200" :disabled="!editable" /></label>
        <label class="block"
          >報告文字（第一版由統計自動產生，請自行修改）
          <textarea v-model="body" rows="12" maxlength="20000" :disabled="!editable"></textarea>
        </label>
        <button class="primary" :disabled="!dirty || busy || !editable" @click="saveText">儲存文字</button>
        <span v-if="dirty" class="muted small"> 有未儲存的修改</span>
      </div>

      <h3>統計圖表</h3>
      <div class="charts">
        <!-- the same SVG that is uploaded to Notion; built by our own code from numbers, names are escaped there -->
        <figure v-for="c in report.charts" :key="c.key" :aria-label="c.caption" v-html="c.svg"></figure>
      </div>

      <h3>精選影像（{{ report.items.length }} 個，原始檔共 {{ formatBytes(totalBytes) }}）</h3>
      <p v-if="!report.items.length" class="muted">沒有已評星的檔案。到「標記事件」為檔案評星，或從下方加入。</p>
      <div v-for="g in groups" :key="g.name" class="group">
        <h4>{{ g.name }}</h4>
        <div class="grid">
          <figure v-for="i in g.items" :key="i.id" class="item" :class="{ gone: i.deleted }">
            <img v-if="i.hasThumb" :src="api.thumbUrl(i.mediaId)" :alt="i.filename" loading="lazy" />
            <div v-else class="nothumb">{{ i.type === "VIDEO" ? "影片" : "照片" }}</div>
            <figcaption>
              <span class="fn" :title="i.filename">{{ i.filename }}</span>
              <StarRating :model-value="i.rating" readonly />
              <span class="muted small">{{ i.type === "VIDEO" ? "影片" : "照片" }} · {{ formatBytes(i.sizeBytes) }}</span>
              <button v-if="editable" class="link danger" :disabled="busy" @click="remove(i.mediaId)">移除</button>
              <span v-if="i.shared" class="badge OK">已分享</span>
            </figcaption>
          </figure>
        </div>
      </div>

      <div v-if="editable">
        <button :disabled="busy" @click="toggleCandidates">{{ showCandidates ? "收起" : "加入其他已評星的檔案" }}</button>
        <div v-if="showCandidates" class="grid cands">
          <p v-if="!candidates.length" class="muted">沒有其他已評星的檔案。</p>
          <figure v-for="c in candidates" :key="c.mediaId + (c.speciesId ?? '')" class="item">
            <img v-if="c.hasThumb" :src="api.thumbUrl(c.mediaId)" :alt="c.filename" loading="lazy" />
            <div v-else class="nothumb">{{ c.type === "VIDEO" ? "影片" : "照片" }}</div>
            <figcaption>
              <span class="fn" :title="c.filename">{{ c.filename }}</span>
              <span class="muted small">{{ c.speciesName }}</span>
              <StarRating :model-value="c.rating" readonly />
              <button class="link" :disabled="busy" @click="add(c)">加入</button>
            </figcaption>
          </figure>
        </div>
      </div>

      <!-- ===== publish ===== -->
      <div class="card publish">
        <template v-if="report.status === 'PUBLISHED'">
          <p>
            已發佈：<a :href="report.notionUrl ?? '#'" target="_blank" rel="noopener noreferrer">開啟 Notion 頁面</a>。
            頁面預設只有你自己看得到，要讓別人看請在 Notion 用 Share → Publish。
          </p>
          <button v-if="isAdmin" class="danger" :disabled="busy" @click="unshare">撤銷原始檔分享連結</button>
        </template>
        <template v-else>
          <p v-if="!isAdmin" class="muted">發佈會公開分享原始檔，只有專案管理員能執行。</p>
          <p v-else-if="!report.notionReady || !report.shareReady" class="muted">尚未設定 Notion 或 pCloud 分享，目前只能編輯草稿。</p>
          <template v-if="!confirming">
            <button
              class="primary"
              :disabled="!canPublish || busy || !report.notionReady || !report.shareReady"
              @click="confirming = true"
            >
              確認內容並發佈…
            </button>
            <span v-if="dirty" class="muted small"> 請先儲存文字</span>
          </template>
          <div v-else class="confirm" role="alertdialog" aria-label="確認發佈">
            <p>
              <strong>即將公開分享 {{ report.items.length }} 個原始檔（共 {{ formatBytes(totalBytes) }}）</strong>：
              每個檔案會建立一個 pCloud 公開連結，知道連結的人都能下載，流量算在你的 pCloud 帳號。之後可以撤銷。
            </p>
            <ul class="small">
              <li v-for="i in report.items" :key="i.id">{{ i.speciesName }} · {{ i.filename }}（{{ formatBytes(i.sizeBytes) }}）</li>
            </ul>
            <button class="primary" :disabled="busy" @click="publish">{{ busy ? "發佈中…（檔案多時需要幾分鐘）" : "確定發佈" }}</button>
            <button :disabled="busy" @click="confirming = false">取消</button>
          </div>
        </template>
      </div>
    </template>
    <p v-if="loading" class="muted">載入中…</p>
  </section>
</template>

<style scoped>
.report {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-width: 960px;
}
.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 12px 16px;
  background: var(--surface);
}
.row {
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
label.block {
  margin-bottom: 10px;
}
textarea {
  background: var(--surface);
  color: inherit;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 8px;
  font: inherit;
  width: 100%;
  box-sizing: border-box;
}
.reports {
  list-style: none;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.reports li {
  display: flex;
  gap: 10px;
  align-items: center;
}
.charts {
  display: grid;
  gap: 12px;
}
.charts figure {
  margin: 0;
  overflow-x: auto;
  border: 1px solid var(--line);
  border-radius: 8px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 10px;
}
.item {
  margin: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  background: var(--surface);
}
.item.gone {
  opacity: 0.5;
}
.item img,
.nothumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  display: block;
  background: #0001;
}
.nothumb {
  display: grid;
  place-items: center;
}
figcaption {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
  padding: 6px 8px;
}
.fn {
  flex: 1 0 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.85rem;
}
.confirm ul {
  max-height: 180px;
  overflow: auto;
}
.confirm button {
  margin-right: 8px;
}
.cands {
  margin-top: 10px;
}
</style>
