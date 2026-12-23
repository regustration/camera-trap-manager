<script setup lang="ts">
import { vReveal } from "@/lib/reveal";
import { reactive, ref } from "vue";
import { NButton, NInput } from "naive-ui";
import { api, type MeResponse } from "@/api";
import { ROLE_LABEL } from "@/lib/format";

const props = defineProps<{ projects: MeResponse["projects"] }>();
const emit = defineEmits<{ changed: [selectProjectId: string]; settings: [projectId: string] }>();

const form = reactive({ name: "", description: "" });
const busy = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);

async function create() {
  busy.value = true;
  error.value = null;
  notice.value = null;
  try {
    const { id } = await api.createProject(form.name.trim(), form.description.trim());
    form.name = "";
    form.description = "";
    notice.value = "已建立專案，接下來按該專案的「設定」新增相機與布設";
    emit("changed", id);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template lang="pug">
  section.panel(aria-label="專案")
    p.muted.intro 專案是一組相機、布設、物種清單與成員的集合，權限以專案為單位。建立專案的人自動成為該專案的管理員，之後可在該專案的「設定」加入其他人。
    table(v-if="props.projects.length")
      thead
        tr
          th 名稱
          th 說明
          th 你的角色
          th
      tbody
        tr(v-for="p in props.projects" :key="p.id")
          td {{ p.name }}
          td.muted {{ p.description ?? "—" }}
          td {{ ROLE_LABEL[p.role] }}
          td.end
            NButton(text type="primary" :aria-label="`${p.name} 的專案設定`" @click="emit('settings', p.id)") 設定
    p.muted(v-else) 你還沒有任何專案。建立一個開始使用。
    form(@submit.prevent="create")
      h3 建立專案
      .fields
        label
          | 名稱 
          NInput(v-model:value="form.name" :input-props="{ maxlength: 100, required: true }" placeholder="例如：2026 夏季樣區")
        label.wide
          | 說明（選填） 
          NInput(v-model:value="form.description" placeholder="" :input-props="{ maxlength: 2000 }")
      .actions
        NButton(type="primary" attr-type="submit" :loading="busy" :disabled="busy || !form.name.trim()") 建立專案
    p.err(v-reveal v-if="error" role="alert") {{ error }}
    p.ok(v-reveal v-if="notice" role="status") {{ notice }}
</template>

<style scoped>
.panel {
  margin-bottom: 16px;
}
h3 {
  margin: 0 0 10px;
  font-size: 1rem;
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
  font-size: 0.9rem;
  color: var(--muted);
  font-weight: 600;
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
  font-size: 1rem;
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
</style>
