<script setup lang="ts">
import { vReveal } from "@/lib/reveal";
import { reactive, ref } from "vue";
import { NButton, NInput } from "naive-ui";
import { api, type MeResponse } from "@/api";
import { ROLE_LABEL } from "@/lib/format";

const props = defineProps<{ projects: MeResponse["projects"] }>();
const emit = defineEmits<{ changed: [selectProjectId?: string]; members: [projectId: string] }>();

const form = reactive({ name: "", description: "" });
const editingId = ref<string | null>(null);
const confirmDelete = ref<string | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);

function reset() {
  editingId.value = null;
  form.name = "";
  form.description = "";
}

function startEdit(p: MeResponse["projects"][number]) {
  editingId.value = p.id;
  form.name = p.name;
  form.description = p.description ?? "";
  error.value = null;
  notice.value = null;
}

async function run(fn: () => Promise<string | undefined>, done: string) {
  busy.value = true;
  error.value = null;
  notice.value = null;
  try {
    const selectId = await fn();
    reset();
    notice.value = done;
    emit("changed", selectId);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

const save = () => {
  const id = editingId.value;
  return id
    ? run(async () => void (await api.updateProject(id, form.name.trim(), form.description.trim())), "已儲存")
    : run(async () => (await api.createProject(form.name.trim(), form.description.trim())).id, "已建立專案，接下來到「相機與布設」新增相機");
};

const remove = (id: string) =>
  run(async () => {
    confirmDelete.value = null;
    await api.deleteProject(id);
    return undefined;
  }, "已刪除專案");
</script>

<template lang="pug">
  section.panel(aria-label="專案")
    p.muted.intro 專案是一組相機、布設、物種清單與成員的集合，權限以專案為單位。建立專案的人自動成為該專案的管理員，之後可在「成員」加入其他人。
    table(v-if="props.projects.length")
      thead
        tr
          th 名稱
          th 說明
          th 你的角色
          th
      tbody
        tr(v-for="p in props.projects" :key="p.id" :class="{ editing: p.id === editingId }")
          td {{ p.name }}
          td.muted {{ p.description ?? "—" }}
          td {{ ROLE_LABEL[p.role] }}
          td.end
            template(v-if="p.role === 'ADMIN'")
              NButton(v-if="confirmDelete !== p.id" text type="primary" @click="emit('members', p.id)") 成員
              template(v-if="confirmDelete === p.id")
                NButton(type="error" size="small" :disabled="busy" @click="remove(p.id)") 確定刪除
                NButton(text type="primary" @click="confirmDelete = null") 取消
              template(v-else)
                NButton(text type="primary" @click="startEdit(p)") 編輯
                NButton(text type="primary" title="專案底下沒有任何布設時才能刪除" @click="confirmDelete = p.id") 刪除
    p.muted(v-else) 你還沒有任何專案。建立一個開始使用。
    form(@submit.prevent="save")
      h3 {{ editingId ? "編輯專案" : "建立專案" }}
      .fields
        label
          | 名稱 
          NInput(v-model:value="form.name" :input-props="{ maxlength: 100, required: true }" placeholder="例如：2026 夏季樣區")
        label.wide
          | 說明（選填） 
          NInput(v-model:value="form.description" placeholder="" :input-props="{ maxlength: 2000 }")
      .actions
        NButton(type="primary" attr-type="submit" :loading="busy" :disabled="busy || !form.name.trim()") {{ editingId ? "儲存變更" : "建立專案" }}
        NButton(v-if="editingId" @click="reset") 取消編輯
    p.err(v-reveal v-if="error" role="alert") {{ error }}
    p.ok(v-reveal v-if="notice" role="status") {{ notice }}
</template>

<style scoped>
.panel {
  margin-bottom: 16px;
}
h3 {
  margin: 0 0 10px;
  font-size: 0.95rem;
}
.intro {
  margin: 8px 0 12px;
  max-width: 74ch;
}
table {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 16px;
}
th,
td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
}
th {
  font-size: 0.8rem;
  color: var(--muted);
  font-weight: 600;
}
tr.editing td {
  background: var(--corrected-bg);
}
.end {
  white-space: nowrap;
  text-align: right;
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
  flex: 1 1 300px;
}
.actions {
  display: flex;
  gap: 8px;
}
.err {
  color: var(--danger);
}
.ok {
  color: var(--ok);
}
@media (max-width: 600px) {
  /* a phone scrolls the table itself, not the page */
  table {
    display: block;
    max-width: 100%;
    overflow-x: auto;
  }
}
/* edit / members / delete sit a little apart, so a slip does not hit 刪除 */
td.end .n-button + .n-button,
td.end .n-button + template + .n-button {
  margin-left: 14px;
}
</style>
