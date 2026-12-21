<script setup lang="ts">
// 從按鈕打開的面板。寬螢幕：浮在按鈕旁（Floating UI 負責翻到空間較大的一側、滑回視窗內、高度不超過可用空間、
// 跟著按鈕移動、按鈕捲出畫面就關閉），外觀是 Naive UI 的 NCard。窄螢幕：改成置中的 Naive UI NModal，
// 手機上按鈕旁沒有空間，對話框則帶焦點陷阱、Esc 與鎖定頁面捲動。
// Naive UI 沒有「以頁面上任意按鈕為錨點並跟隨捲動」的元件，所以寬螢幕的定位仍用 Floating UI（見 lib/floating）。
// 內容放在 slot；面板在 Esc 與點外面時自己關閉並通知父層。
import { NCard, NModal } from "naive-ui";
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { floatNextTo } from "@/lib/floating";

const props = withDefaults(
  defineProps<{
    /** 打開它的按鈕：面板放在它旁邊，關閉後焦點回到它。 */
    anchorEl: HTMLElement | null;
    label: string;
    /** 浮動面板最寬多少（視窗窄時會再縮）。 */
    maxWidth?: number;
    /** 視窗寬度不大於這個值時改成對話框。 */
    breakpoint?: number;
  }>(),
  { maxWidth: 380, breakpoint: 1024 },
);
const emit = defineEmits<{ close: [] }>();

const MARGIN = 12;

const query = window.matchMedia(`(max-width: ${props.breakpoint}px)`);
const asDialog = ref(query.matches);
const onQuery = (e: MediaQueryListEvent) => (asDialog.value = e.matches);

const panel = ref<HTMLElement | null>(null);

let stopAuto: (() => void) | null = null;
function startFloating() {
  stopFloating();
  if (props.anchorEl && panel.value) stopAuto = floatNextTo(props.anchorEl, panel.value, { padding: MARGIN, onHidden: () => emit("close") });
}
function stopFloating() {
  stopAuto?.();
  stopAuto = null;
}

function onPointerDown(e: PointerEvent) {
  if (asDialog.value) return;
  const t = e.target as Node;
  if (panel.value?.contains(t) || props.anchorEl?.contains(t)) return; // 按鈕自己負責切換
  emit("close");
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && !asDialog.value) emit("close");
}

// 元素在狀態改變後才出現（視窗跨過斷點時也會換）
watch(panel, (p) => (p ? startFloating() : stopFloating()), { flush: "post" });

onMounted(() => {
  query.addEventListener("change", onQuery);
  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  query.removeEventListener("change", onQuery);
  document.removeEventListener("pointerdown", onPointerDown);
  document.removeEventListener("keydown", onKey);
  stopFloating();
  // 焦點回到按鈕，除非焦點已經刻意移到別處
  const a = document.activeElement;
  if (props.anchorEl?.isConnected && (!a || a === document.body || panel.value?.contains(a) || a.closest(".fp-dialog"))) props.anchorEl.focus({ preventScroll: true });
});
</script>

<template>
  <NModal
    v-if="asDialog"
    :show="true"
    preset="card"
    class="fp-dialog"
    :title="label"
    :mask-closable="true"
    :close-on-esc="true"
    :auto-focus="true"
    :trap-focus="true"
    :style="{ width: 'min(640px, 94vw)', maxHeight: '88dvh' }"
    content-style="overflow-y: auto; max-height: calc(88dvh - 80px)"
    aria-modal="true"
    @esc="emit('close')"
    @close="emit('close')"
    @mask-click="emit('close')"
  >
    <slot />
  </NModal>
  <Teleport v-else to="body">
    <div
      ref="panel"
      class="fp-float"
      role="dialog"
      :aria-label="label"
      :style="{ width: `min(${maxWidth}px, calc(100vw - ${2 * MARGIN}px))` }"
    >
      <NCard size="small" :bordered="true" content-style="overflow-y: auto; max-height: calc(var(--float-max-h) - 36px)">
        <slot />
      </NCard>
    </div>
  </Teleport>
</template>

<style>
.fp-float {
  position: fixed;
  top: 0;
  left: 0;
  z-index: var(--z-panel);
  max-height: var(--float-max-h);
  filter: drop-shadow(0 8px 20px rgb(0 0 0 / 0.4));
}
</style>
