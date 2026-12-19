<script setup lang="ts">
import { ref } from "vue";
import { ApiError, api, type MediaRow } from "@/api";
import FloatingPanel from "@/components/shared/FloatingPanel.vue";

const props = defineProps<{
  row: MediaRow;
  /** The button that opened the panel: it is placed next to it. */
  anchorEl: HTMLElement | null;
}>();
const emit = defineEmits<{ close: []; saved: [] }>();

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
  FloatingPanel(label="修正溫度與氣壓" :anchor-el="anchorEl" :max-width="360" @close="emit('close')")
    header.flex.items-center.justify-between
      h2.m-0(class="text-[1.05rem]") 修正溫度與氣壓
      button.link(type="button" @click="emit('close')") 取消
    p.mt-2.mb-3.text-muted 畫面資訊條的文字辨識有時會讀錯。對照影片畫面填入正確的數值，欄位留空表示清除。
    dl
      dt 檔案
      dd {{ row.originalFilename }}
    form(@submit.prevent="save")
      .mb-3.flex.flex-wrap(class="gap-x-5 gap-y-3")
        label
          | 溫度（°C）
          input(v-model="temperature" type="number" inputmode="decimal" step="0.1" min="-40" max="60" placeholder="-40 到 60")
        label
          | 氣壓（inHg）
          input(v-model="pressure" type="number" inputmode="decimal" step="0.01" min="24" max="32" placeholder="24 到 32")
      p.text-danger(v-if="error" role="alert") {{ error }}
      footer.mt-3
        button.primary(type="submit" :disabled="saving") {{ saving ? "儲存中…" : "儲存" }}
</template>

<style scoped lang="scss">
dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 16px;
  margin: 0 0 14px;

  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
}
</style>
