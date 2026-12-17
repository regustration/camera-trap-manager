<script setup lang="ts">
import { ref } from "vue";
import { ApiError, api, type MediaRow } from "@/api";
import { usePopover } from "@/lib/popover";

const props = defineProps<{
  row: MediaRow;
  /** The button that opened the popover: it is placed next to it. */
  anchorEl: HTMLElement | null;
}>();
const emit = defineEmits<{ close: []; saved: [] }>();

const { panelEl, pos } = usePopover({ anchorEl: () => props.anchorEl, maxWidth: 360, roomBelow: 300, close: () => emit("close") });

const temperature = ref(props.row.overlay.temperatureC === null ? "" : String(props.row.overlay.temperatureC));
const pressure = ref(props.row.overlay.pressureInHg === null ? "" : props.row.overlay.pressureInHg.toFixed(2));
const saving = ref(false);
const error = ref<string | null>(null);

const num = (s: string) => (s.trim() === "" ? null : Number(s));
async function save() {
  const patch = { temperatureC: num(temperature.value), pressureInHg: num(pressure.value) };
  if (Number.isNaN(patch.temperatureC) || Number.isNaN(patch.pressureInHg)) {
    error.value = "請輸入數字";
    return;
  }
  saving.value = true;
  error.value = null;
  try {
    await api.correctOverlayValues(props.row.id, patch);
    emit("saved");
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 401)) error.value = (e as Error).message;
  } finally {
    saving.value = false;
  }
}
</script>

<template lang="pug">
  Teleport(to="body")
    section.panel(ref="panelEl" :style="pos" role="dialog" aria-label="修正溫度與氣壓")
      header
        h2 修正溫度與氣壓
        button.link(type="button" @click="emit('close')") 取消
      p.intro 畫面資訊條的文字辨識有時會讀錯。對照影片畫面填入正確的數值，欄位留空表示清除。
      dl
        dt 檔案
        dd {{ row.originalFilename }}
      form(@submit.prevent="save")
        .fields
          label
            | 溫度（°C）
            input(v-model="temperature" type="number" inputmode="decimal" step="0.1" min="-40" max="60" placeholder="-40 到 60")
          label
            | 氣壓（inHg）
            input(v-model="pressure" type="number" inputmode="decimal" step="0.01" min="24" max="32" placeholder="24 到 32")
        p.err(v-if="error" role="alert") {{ error }}
        footer
          button.primary(type="submit" :disabled="saving") {{ saving ? "儲存中…" : "儲存" }}
</template>

<style scoped>
.panel {
  position: fixed;
  z-index: 60;
  overflow-y: auto;
  background: var(--surface);
  border: 1px solid var(--accent);
  border-radius: 8px;
  padding: 16px 20px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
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
  color: var(--muted);
  margin: 8px 0 12px;
}
dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 16px;
  margin: 0 0 14px;
}
dt {
  color: var(--muted);
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.fields {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 20px;
  margin-bottom: 12px;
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
footer {
  margin-top: 14px;
}
</style>
