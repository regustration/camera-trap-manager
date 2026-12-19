<script setup lang="ts">
import { vReveal } from "@/lib/reveal";
import { reactive, ref, watch } from "vue";
import { api, type Camera } from "@/api";

const props = defineProps<{ projectId: string; cameras: Camera[]; canEdit: boolean }>();
const emit = defineEmits<{ changed: [] }>();

const BRANDS = ["BUSHNELL", "BROWNING"];

const blank = () => ({ name: "", brand: "BUSHNELL", model: "", serial: "", overlayName: "", note: "" });
const form = reactive(blank());
const editingId = ref<string | null>(null);
const confirmDelete = ref<string | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);

watch(() => props.projectId, reset);

function reset() {
  editingId.value = null;
  Object.assign(form, blank());
  error.value = null;
}

function startEdit(c: Camera) {
  editingId.value = c.id;
  Object.assign(form, {
    name: c.name,
    brand: c.brand,
    model: c.model ?? "",
    serial: c.serial ?? "",
    overlayName: c.overlayName ?? "",
    note: c.note ?? "",
  });
  error.value = null;
}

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

const save = () =>
  run(async () => {
    const body = {
      name: form.name.trim(),
      brand: form.brand.trim(),
      model: form.model.trim() || null,
      serial: form.serial.trim() || null,
      overlayName: form.overlayName.trim() || null,
      note: form.note.trim() || null,
    };
    if (editingId.value) await api.updateCamera(editingId.value, body);
    else await api.addCamera(props.projectId, body);
    reset();
  });

const remove = (c: Camera) =>
  run(async () => {
    confirmDelete.value = null;
    await api.deleteCamera(c.id);
    if (editingId.value === c.id) reset();
  });
</script>

<template lang="pug">
  div
    //- one card per camera
    ul.cards(v-if="cameras.length")
      li.card(v-for="c in cameras" :key="c.id" :class="{ editing: c.id === editingId }")
        header
          strong {{ c.name }}
          .muted
            | {{ c.brand }}
            template(v-if="c.model") · {{ c.model }}
        dl
          dt 序號
          dd {{ c.serial ?? "—" }}
          dt(title="相機把自己的名字燒錄在畫面資訊條上的文字（例如 CORE_CAM、CAMERA1）") 畫面上的名稱
          dd.mono {{ c.overlayName ?? "—" }}
          dt 布設數
          dd {{ c.deploymentCount }}
        footer.mt-auto.flex.flex-wrap.items-center.justify-end.gap-x-3.gap-y-1.border-t.border-line.pt-2(v-if="canEdit")
          template(v-if="confirmDelete === c.id")
            button.danger(:disabled="busy" @click="remove(c)") 確定刪除
            button.link(@click="confirmDelete = null") 取消
          template(v-else)
            button.link(@click="startEdit(c)") 編輯
            button.link(
              :disabled="c.deploymentCount > 0"
              :title="c.deploymentCount > 0 ? '還有布設在使用這台相機' : ''"
              @click="confirmDelete = c.id"
            ) 刪除
    p.muted.empty(v-else) 還沒有相機。先新增一台，再建立布設。
    form(v-if="canEdit" @submit.prevent="save")
      h3 {{ editingId ? "編輯相機" : "新增相機" }}
      .fields
        label
          | 名稱（你自己認得的名字） 
          input(v-model="form.name" type="text" maxlength="100" required placeholder="例如：核心樣區-01")
        label
          | 品牌 
          input(v-model="form.brand" type="text" list="brands" maxlength="50" required)
          datalist#brands
            option(v-for="b in BRANDS" :key="b" :value="b")
        label
          | 型號 
          input(v-model="form.model" type="text" maxlength="100" placeholder="例如：Trophy Cam HD")
        label
          | 序號 
          input(v-model="form.serial" type="text" maxlength="100")
        label
          | 畫面資訊條上的名稱 
          input(v-model="form.overlayName" type="text" maxlength="100" placeholder="例如：CORE_CAM")
        label.wide
          | 備註 
          input(v-model="form.note" type="text" maxlength="1000")
      p.err(v-reveal v-if="error" role="alert") {{ error }}
      .actions
        button.primary(type="submit" :disabled="busy || !form.name.trim() || !form.brand.trim()") {{ editingId ? "儲存變更" : "新增相機" }}
        button(v-if="editingId" type="button" @click="reset") 取消編輯
    p.muted(v-else) 你是檢視者，只能查看。
</template>

<style scoped lang="scss">
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
  gap: 12px;
  margin: 0 0 20px;
  padding: 0;
  list-style: none;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 12px 14px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;

  &.editing {
    background: var(--corrected-bg);
  }
  header {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 4px 14px;
    margin: 0;
  }
  dt {
    color: var(--muted);
    font-size: 0.85rem;
  }
  dd {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }
}
.empty {
  padding: 12px 0 20px;
}
h3 {
  margin: 0 0 10px;
  font-size: 0.95rem;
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

  &.wide {
    flex: 1 1 300px;
  }
}
.actions {
  display: flex;
  gap: 8px;
}
.err {
  color: var(--danger);
}
</style>
