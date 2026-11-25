<script setup lang="ts">
import { reactive, ref } from "vue";
import { api, type MeResponse } from "../api";
import { ROLE_LABEL } from "../format";

const props = defineProps<{ projects: MeResponse["projects"] }>();
const emit = defineEmits<{ close: []; changed: [selectProjectId?: string]; members: [projectId: string] }>();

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

<template>
  <section class="panel" aria-label="專案">
    <header>
      <h2>專案</h2>
      <button class="link" @click="emit('close')">關閉</button>
    </header>

    <p class="muted intro">
      專案是一組相機、布設、物種清單與成員的集合，權限以專案為單位。建立專案的人自動成為該專案的管理員，之後可在「成員」加入其他人。
    </p>

    <table v-if="props.projects.length">
      <thead>
        <tr><th>名稱</th><th>說明</th><th>你的角色</th><th></th></tr>
      </thead>
      <tbody>
        <tr v-for="p in props.projects" :key="p.id" :class="{ editing: p.id === editingId }">
          <td>{{ p.name }}</td>
          <td class="muted">{{ p.description ?? "—" }}</td>
          <td>{{ ROLE_LABEL[p.role] }}</td>
          <td class="end">
            <template v-if="p.role === 'ADMIN'">
              <button v-if="confirmDelete !== p.id" class="link" @click="emit('members', p.id)">成員</button>
              <template v-if="confirmDelete === p.id">
                <button class="danger" :disabled="busy" @click="remove(p.id)">確定刪除</button>
                <button class="link" @click="confirmDelete = null">取消</button>
              </template>
              <template v-else>
                <button class="link" @click="startEdit(p)">編輯</button>
                <button class="link" title="專案底下沒有任何布設時才能刪除" @click="confirmDelete = p.id">刪除</button>
              </template>
            </template>
          </td>
        </tr>
      </tbody>
    </table>
    <p v-else class="muted">你還沒有任何專案。建立一個開始使用。</p>

    <form @submit.prevent="save">
      <h3>{{ editingId ? "編輯專案" : "建立專案" }}</h3>
      <div class="fields">
        <label>
          名稱
          <input v-model="form.name" type="text" maxlength="100" required placeholder="例如：2026 夏季樣區" />
        </label>
        <label class="wide">
          說明（選填）
          <input v-model="form.description" type="text" maxlength="2000" />
        </label>
      </div>
      <div class="actions">
        <button class="primary" type="submit" :disabled="busy || !form.name.trim()">
          {{ editingId ? "儲存變更" : "建立專案" }}
        </button>
        <button v-if="editingId" type="button" @click="reset">取消編輯</button>
      </div>
    </form>

    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="notice" class="ok" role="status">{{ notice }}</p>
  </section>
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
</style>
