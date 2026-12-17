<script setup lang="ts">
import { vReveal } from "@/lib/reveal";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ApiError, api, type DeploymentSummary, type ExportCheck, type ExportIssue, type ExportOptions } from "@/api";
import { lacksCoordinates, remember, restore } from "@/lib/viewMemory";
import { CONTRIBUTOR_ROLE_LABEL, SAMPLING_LABEL } from "@/lib/format";

const props = defineProps<{
  projectId: string;
  projectName: string;
  deployments: DeploymentSummary[];
  defaultContributor: string;
  canEdit?: boolean;
}>();
const emit = defineEmits<{ close: []; "fix-coordinates": [deploymentId: string] }>();

const LICENSES = ["CC0-1.0", "CC-BY-4.0", "CC-BY-NC-4.0", "CC-BY-SA-4.0"];

// Coming back from fixing a coordinate: the picked deployments are as they were left.
const kept = restore<string[]>("export:" + props.projectId);
const selected = ref<string[]>(kept ? kept.filter((id) => props.deployments.some((d) => d.id === id)) : props.deployments.map((d) => d.id));
/** Picked deployments that have no coordinates: the export is blocked by them, and they can be fixed from here. */
const noCoords = computed(() => props.deployments.filter((d) => selected.value.includes(d.id) && lacksCoordinates(d)));
function fixCoordinates(id: string) {
  remember("export:" + props.projectId, [...selected.value]);
  emit("fix-coordinates", id);
}
const title = ref(props.projectName);
const description = ref("");
const contributor = ref(props.defaultContributor);
const role = ref("contact");
const sampling = ref("opportunistic");
const dataLicense = ref("");
const mediaLicense = ref("");
const includeUnclassified = ref(true);

const check = ref<ExportCheck | null>(null);
const checking = ref(false);
const failure = ref<string | null>(null);
const downloading = ref(false);
const downloadNote = ref<string | null>(null);

const licenseMismatch = computed(() => (dataLicense.value === "") !== (mediaLicense.value === ""));

const options = computed<ExportOptions>(() => ({
  deploymentIds: selected.value,
  title: title.value.trim() || undefined,
  description: description.value.trim() || undefined,
  contributors: contributor.value.trim() ? [{ title: contributor.value.trim(), role: role.value }] : undefined,
  samplingDesign: sampling.value,
  licenses:
    dataLicense.value && mediaLicense.value
      ? [
          { scope: "data", name: dataLicense.value },
          { scope: "media", name: mediaLicense.value },
        ]
      : undefined,
  includeUnclassified: includeUnclassified.value,
}));

let timer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;
watch(
  options,
  (opts) => {
    clearTimeout(timer);
    downloadNote.value = null;
    timer = setTimeout(async () => {
      const mine = ++seq;
      checking.value = true;
      failure.value = null;
      try {
        const res = await api.exportCheck(props.projectId, opts);
        if (mine === seq) check.value = res;
      } catch (e) {
        if (mine === seq) failure.value = (e as Error).message;
      } finally {
        if (mine === seq) checking.value = false;
      }
    }, 350);
  },
  { immediate: true, deep: true },
);
onBeforeUnmount(() => clearTimeout(timer));

const errors = computed<ExportIssue[]>(() => check.value?.issues.filter((i) => i.level === "error") ?? []);
const warnings = computed<ExportIssue[]>(() => check.value?.issues.filter((i) => i.level === "warning") ?? []);
const canDownload = computed(() => !!check.value?.ok && !licenseMismatch.value && selected.value.length > 0 && !checking.value);

const where = (i: ExportIssue) => `${i.where}${i.row ? ` 第 ${i.row} 列` : ""}`;

async function download() {
  downloading.value = true;
  failure.value = null;
  try {
    const { blob, filename } = await api.exportZip(props.projectId, options.value);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    downloadNote.value = `已下載 ${filename}（${(blob.size / 1024).toFixed(1)} KB）`;
  } catch (e) {
    failure.value = e instanceof ApiError ? e.message : String(e);
  } finally {
    downloading.value = false;
  }
}
</script>

<template lang="pug">
  section.panel(aria-label="匯出 Camtrap DP")
    header
      h2
        | 匯出 Camtrap DP 
        span.muted · {{ projectName }}
      button.link(@click="emit('close')") 關閉
    p.muted.intro
      | 產生符合 
      a(href="https://camtrap-dp.tdwg.org/" target="_blank" rel="noopener") Camtrap DP 1.0
      |  的壓縮檔（deployments / media / observations 三個 CSV 加 datapackage.json）。只包含資料與標記，不含影片檔本身。
    fieldset
      legend 要匯出的布設
      label.check(v-for="d in deployments" :key="d.id")
        input(v-model="selected" type="checkbox" :value="d.id")
        |  {{ d.cameraName }}{{ d.locationName ? ` · ${d.locationName}` : "" }} 
        span.muted （{{ d.mediaCount }} 個檔案）
    .fields
      label
        | 資料集名稱 
        input(v-model="title" type="text" maxlength="200")
      label
        | 貢獻者 
        input(v-model="contributor" type="text" maxlength="200" placeholder="姓名")
      label
        | 角色 
        select(v-model="role")
          option(v-for="(label, k) in CONTRIBUTOR_ROLE_LABEL" :key="k" :value="k") {{ label }}
      label
        | 取樣設計 
        select(v-model="sampling")
          option(v-for="(label, k) in SAMPLING_LABEL" :key="k" :value="k") {{ label }}
      label.wide
        | 說明（選填） 
        input(v-model="description" type="text" maxlength="2000")
      label
        | 資料授權 
        select(v-model="dataLicense")
          option(value="") 不指定
          option(v-for="l in LICENSES" :key="l" :value="l") {{ l }}
      label
        | 影像授權 
        select(v-model="mediaLicense")
          option(value="") 不指定
          option(v-for="l in LICENSES" :key="l" :value="l") {{ l }}
    p.warn(v-if="licenseMismatch" role="status") 資料與影像的授權要一起設定，或兩個都選「不指定」（匯出檔才不會寫入授權）。
    label.check
      input(v-model="includeUnclassified" type="checkbox")
      |  把還沒標記的事件匯出為「尚未分類」（建議，這樣每個檔案都有對應的紀錄）
    .result(aria-live="polite")
      p.muted(v-if="checking") 檢查中…
      template(v-else-if="check")
        p
          | 將匯出 
          strong {{ check.counts.deployments }}
          |  個布設、
          strong {{ check.counts.media }}
          |  個檔案、 
          strong {{ check.counts.events }}
          |  個事件、
          strong {{ check.counts.observations }}
          |  筆觀察紀錄。
        .issues.err(v-if="errors.length")
          strong 必須先處理（{{ errors.length }}）
          ul
            li(v-for="(i, k) in errors" :key="k")
              | {{ i.message }} 
              span.muted · {{ where(i) }}
        .issues.err(v-if="noCoords.length")
          strong 缺座標的布設（{{ noCoords.length }}）：修好後會自動重新檢查
          ul
            li(v-for="d in noCoords" :key="d.id")
              | {{ d.cameraName }}{{ d.locationName ? ` · ${d.locationName}` : "" }}&#32;
              button.link(v-if="canEdit" type="button" @click="fixCoordinates(d.id)") 補座標
              span.muted.small(v-else) 需要編輯權限才能補座標
        .issues.warn(v-if="warnings.length")
          strong 提醒（{{ warnings.length }}）
          ul
            li(v-for="(i, k) in warnings" :key="k") {{ i.message }}
        p.ok(v-if="check.ok && !warnings.length") 資料完整，沒有發現問題。
    p.err(v-reveal v-if="failure" role="alert") {{ failure }}
    p.ok(v-reveal v-if="downloadNote" role="status") {{ downloadNote }}
    p.muted.small(v-if="!canDownload && !downloading && !checking && check && !check.ok" role="status") 還有 {{ errors.length }} 項「必須先處理」的問題，處理完才能下載。
    button.primary(:disabled="!canDownload || downloading" @click="download") {{ downloading ? "產生中…" : "下載 ZIP" }}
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
  max-width: 72ch;
}
.intro a {
  color: var(--accent);
}
fieldset {
  border: 1px solid var(--line);
  border-radius: 8px;
  margin: 0 0 12px;
  padding: 8px 12px;
}
legend {
  font-size: 0.85rem;
  color: var(--muted);
  padding: 0 6px;
}
.check {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
  padding: 3px 0;
}
.fields {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 16px;
  margin-bottom: 12px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
}
label.wide {
  flex: 1 1 320px;
}
.result {
  margin: 12px 0;
  border-top: 1px solid var(--line);
  padding-top: 10px;
}
.issues {
  padding: 8px 12px;
  border-radius: 8px;
  margin: 8px 0;
}
.issues ul {
  margin: 6px 0 0;
  padding-left: 1.2rem;
}
.issues.err {
  background: var(--suspect-bg);
  color: var(--suspect);
}
.issues.warn,
p.warn {
  background: var(--suspect-bg);
  color: var(--warn);
  padding: 8px 12px;
  border-radius: 8px;
}
.err {
  color: var(--danger);
}
.ok {
  color: var(--ok);
}
</style>
