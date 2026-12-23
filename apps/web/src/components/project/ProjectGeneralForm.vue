<script setup lang="ts">
// 專案設定的「基本資料」：改名稱與說明、刪除專案（只有專案管理員看得到這一頁）。
import { vReveal } from "@/lib/reveal";
import { reactive, ref } from "vue";
import { NButton, NInput } from "naive-ui";
import { api, type MeResponse } from "@/api";
import { askConfirm } from "@/lib/confirm";

const props = defineProps<{ project: MeResponse["projects"][number] }>();
const emit = defineEmits<{ changed: []; deleted: [] }>();

const form = reactive({ name: props.project.name, description: props.project.description ?? "" });
const busy = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);

async function run(fn: () => Promise<unknown>, done: () => void) {
  busy.value = true;
  error.value = null;
  notice.value = null;
  try {
    await fn();
    done();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

const save = () =>
  run(
    () => api.updateProject(props.project.id, form.name.trim(), form.description.trim()),
    () => {
      notice.value = "已儲存";
      emit("changed");
    },
  );

async function remove() {
  const ok = await askConfirm({
    title: `刪除專案「${props.project.name}」？`,
    message: ["專案底下沒有任何布設時才能刪除。刪除後無法復原。"],
    confirmLabel: "確定刪除",
    danger: true,
  });
  if (ok) await run(() => api.deleteProject(props.project.id), () => emit("deleted"));
}
</script>

<template lang="pug">
  section(aria-label="基本資料" class="max-w-[560px]")
    form.flex.flex-col.gap-3(@submit.prevent="save")
      label.flex.flex-col.gap-1
        | 名稱
        NInput(v-model:value="form.name" :input-props="{ maxlength: 100, required: true }" placeholder="例如：2026 夏季樣區")
      label.flex.flex-col.gap-1
        | 說明（選填）
        NInput(v-model:value="form.description" placeholder="" :input-props="{ maxlength: 2000 }")
      div
        NButton(type="primary" attr-type="submit" :loading="busy" :disabled="busy || !form.name.trim()") 儲存變更
    .mt-6
      h3.m-0.mb-1(class="text-[1rem]") 刪除專案
      p.muted(class="my-1.5") 專案底下沒有任何布設時才能刪除。
      NButton(type="error" ghost :disabled="busy" @click="remove") 刪除專案
    p.text-danger(v-reveal v-if="error" role="alert") {{ error }}
    p.text-ok(v-reveal v-if="notice" role="status") {{ notice }}
</template>
