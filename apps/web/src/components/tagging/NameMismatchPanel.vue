<script setup lang="ts">
import { ref } from "vue";
import { ApiError, api, type MediaRow } from "@/api";
import FloatingPanel from "@/components/shared/FloatingPanel.vue";

const props = defineProps<{
  row: MediaRow;
  deploymentId: string;
  /** The name registered on the deployment's camera. */
  registeredName: string;
  /** An editor, on a batch that is not archived: the stored name can be corrected. */
  canFix: boolean;
  /** The whole card shows this other camera: the batch is on the wrong one, so renaming files is not the fix. */
  otherCamera?: string | null;
  /** The button that opened the panel: it is placed next to it. */
  anchorEl: HTMLElement | null;
}>();
const emit = defineEmits<{ close: []; saved: [name: string]; "swap-camera": [] }>();

const saving = ref(false);
const error = ref<string | null>(null);
async function fix() {
  saving.value = true;
  error.value = null;
  try {
    const r = await api.correctOverlayName(props.deploymentId, [props.row.id]);
    emit("saved", r.name);
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 401)) error.value = (e as Error).message;
  } finally {
    saving.value = false;
  }
}
</script>

<template lang="pug">
  FloatingPanel(label="相機名稱不符" :anchor-el="anchorEl" :max-width="380" @close="emit('close')")
    header.flex.items-center.justify-between
      h2.m-0(class="text-[1.05rem]") 相機名稱不符
      button.link(type="button" @click="emit('close')") 取消
    p.mt-2.mb-3.text-muted 影片畫面上的相機名稱，和這個布設的相機登錄的名稱不一樣。可能是文字辨識讀錯，也可能是 SD 卡放錯布設，請對照影片確認。
    dl
      dt 檔案
      dd {{ row.originalFilename }}
      dt 畫面上讀到
      dd.mono {{ row.overlay.cameraName ?? "—" }}
      dt 登錄的名稱
      dd.mono {{ registeredName }}
    p.text-danger(v-if="error" role="alert") {{ error }}
    .grid.justify-items-start.gap-2
      template(v-if="otherCamera")
        button.primary(type="button" @click="emit('swap-camera')") 到批次管理更換相機
        p.hint 這個批次整批的畫面都是 {{ otherCamera }}，應該更換批次的相機，而不是改檔案上的名稱。
      template(v-else-if="canFix")
        button.primary(type="button" :disabled="saving" @click="fix") {{ saving ? "儲存中…" : `改成 ${registeredName}` }}
        p.hint 確認是辨識錯誤時使用。會把這個檔案儲存的名稱改成登錄的名稱，原始辨識文字保留。如果是 SD 卡放錯布設，請不要改。
      p.hint(v-else) 修改名稱需要編輯權限，且批次不能已歸檔，請通知有編輯權限的成員處理。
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
.hint {
  margin: 0;
  color: var(--muted);
  font-size: 0.9rem;
}
</style>
