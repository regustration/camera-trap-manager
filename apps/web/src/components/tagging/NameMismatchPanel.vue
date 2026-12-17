<script setup lang="ts">
import { ref } from "vue";
import { ApiError, api, type MediaRow } from "@/api";
import { usePopover } from "@/lib/popover";

const props = defineProps<{
  row: MediaRow;
  deploymentId: string;
  /** The name registered on the deployment's camera. */
  registeredName: string;
  /** The user already marked this file's mismatch as an OCR misread (kept in this browser). */
  dismissed: boolean;
  /** An editor, on a batch that is not archived: the stored name can be corrected. */
  canFix: boolean;
  /** The button that opened the popover: it is placed next to it. */
  anchorEl: HTMLElement | null;
}>();
const emit = defineEmits<{ close: []; saved: [name: string]; dismiss: []; restore: [] }>();

const { panelEl, pos } = usePopover({ anchorEl: () => props.anchorEl, maxWidth: 380, roomBelow: 320, close: () => emit("close") });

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
  Teleport(to="body")
    section.panel(ref="panelEl" :style="pos" role="dialog" aria-label="相機名稱不符")
      header
        h2 相機名稱不符
        button.link(type="button" @click="emit('close')") 取消
      p.intro 影片畫面上的相機名稱，和這個布設的相機登錄的名稱不一樣。可能是文字辨識讀錯，也可能是 SD 卡放錯布設，請對照影片確認。
      dl
        dt 檔案
        dd {{ row.originalFilename }}
        dt 畫面上讀到
        dd.mono {{ row.overlay.cameraName ?? "—" }}
        dt 登錄的名稱
        dd.mono {{ registeredName }}
      p.note(v-if="dismissed" role="status") 你已把這個檔案標為辨識錯誤，不再列入提醒（只記在這個瀏覽器）。
      p.err(v-if="error" role="alert") {{ error }}
      .actions
        template(v-if="canFix")
          button.primary(type="button" :disabled="saving" @click="fix") {{ saving ? "儲存中…" : `改成 ${registeredName}` }}
          p.hint 確定是辨識錯誤時使用。會把這個檔案儲存的名稱改成登錄的名稱，原始辨識文字保留。
        p.hint(v-else) 修改名稱需要編輯權限，且批次不能已歸檔。
        button.link(v-if="!dismissed" type="button" @click="emit('dismiss')") 是辨識錯誤，不再提醒
        button.link(v-else type="button" @click="emit('restore')") 還原提醒
        p.hint 這只影響這個瀏覽器，不會改資料。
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
.note {
  color: var(--muted);
  margin: 0 0 10px;
}
.err {
  color: var(--danger);
}
.actions {
  display: grid;
  gap: 6px;
  justify-items: start;
}
.hint {
  margin: 0;
  color: var(--muted);
  font-size: 0.8rem;
}
</style>
