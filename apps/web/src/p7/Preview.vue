<script setup lang="ts">
import { onMounted, onUnmounted, ref, watchEffect } from "vue";
import { NButton, NMessageProvider } from "naive-ui";
import UiProvider from "@/components/shared/UiProvider.vue";
import FieldTrip from "./FieldTrip.vue";
import BatchPicker from "./BatchPicker.vue";
import Glyph from "@/components/shared/Glyph.vue";
import Ridge from "./Ridge.vue";
import { batches, type Batch } from "./model";
import "./preview.css";

const dark = ref(matchMedia("(prefers-color-scheme: dark)").matches);
const picker = ref(location.hash === "#batches");
const full = ref(false);
const failed = ref(false);
const work = ref<Batch>();
const samples = ref(batches.map(b => ({ ...b })));
const feedback = ref("");
watchEffect(() => { document.documentElement.dataset.theme = dark.value ? "dark" : "light"; });
async function fullscreen() {
  failed.value = false;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { failed.value = true; }
}
function sync() { full.value = !!document.fullscreenElement; }
function followLink() {
  if (location.hash === "#batches") picker.value = true;
}
function choose(batch: Batch) { work.value = batch; feedback.value = ""; }
function mark() {
  if (work.value?.pending) {
    work.value.pending--;
    feedback.value = "已模擬標記 1 件";
  }
}
function key(event: KeyboardEvent) {
  if (!work.value || picker.value || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
  if (event.key === "Escape" && !full.value) work.value = undefined;
  if (event.key === "1") mark();
  if (event.key.toLowerCase() === "f") fullscreen();
}
onMounted(() => {
  window.addEventListener("hashchange", followLink);
  document.addEventListener("fullscreenchange", sync);
  window.addEventListener("keydown", key);
});
onUnmounted(() => {
  window.removeEventListener("hashchange", followLink);
  document.removeEventListener("fullscreenchange", sync);
  window.removeEventListener("keydown", key);
});
</script>
<template>
  <UiProvider :dark="dark">
    <NMessageProvider>
      <header class="topbar">
        <div class="field-wrap spread">
          <div class="brand" v-if="!work">
            <span><Glyph name="camera" :size="23"/></span>自動相機管理
            <small>P7 · Naive UI</small>
          </div>
          <NButton v-else quaternary @click="work = undefined"><template #icon><Glyph name="back"/></template>返回巡檢</NButton>
          <div class="tools">
            <NButton quaternary circle :aria-label="dark ? '切換淺色' : '切換深色'" :title="dark ? '切換淺色' : '切換深色'" @click="dark = !dark">
              <template #icon><Glyph :name="dark ? 'sun' : 'moon'" :size="20"/></template>
            </NButton>
            <NButton quaternary circle :aria-label="full ? '離開全螢幕' : '全螢幕'" :title="full ? '離開全螢幕' : '全螢幕'" @click="fullscreen">
              <template #icon><Glyph :name="full ? 'shrink' : 'expand'"/></template>
            </NButton>
            <NButton type="primary" @click="picker = true">
              <template #icon><Glyph :name="work ? 'layers' : 'tag'"/></template>{{ work ? '切換批次' : '開始標記' }}
            </NButton>
          </div>
        </div>
      </header>
      <div v-if="failed" class="field-wrap spread notice" role="alert">
        瀏覽器未允許全螢幕，仍可在此視窗操作。
        <NButton text aria-label="關閉提示" @click="failed = false"><Glyph name="close" /></NButton>
      </div>
      <FieldTrip v-show="!work" />
      <main v-if="work" class="field-wrap sample-view">
        <div class="spread">
          <h2>{{ work.site.id }}　{{ work.site.name }} · {{ work.name }}</h2>
          <b>待標記 {{ work.pending }} / {{ work.total }}</b>
        </div>
        <div class="sample-screen"><Ridge/><span>標記操作示範 · 模擬影像</span></div>
        <div class="spread">
          <small aria-live="polite">{{ feedback || 'F 全螢幕 · Esc 返回' }}</small>
          <NButton v-if="work.pending" type="primary" @click="mark">模擬標記一件（1）</NButton>
          <NButton v-else @click="picker = true">{{ work.archived ? '已歸檔，選擇其他批次' : '本批完成，選擇其他批次' }}</NButton>
        </div>
      </main>
      <BatchPicker v-model:show="picker" :items="samples" @select="choose"/>
    </NMessageProvider>
  </UiProvider>
</template>
