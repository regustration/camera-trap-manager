<script setup lang="ts">
import { ref } from "vue";
import { api, type MeResponse } from "@/api";

defineProps<{ me: MeResponse }>();
const emit = defineEmits<{ close: [] }>();

const current = ref("");
const next = ref("");
const again = ref("");
const error = ref<string | null>(null);
const done = ref(false);
const busy = ref(false);

async function submit() {
  error.value = null;
  done.value = false;
  if (next.value !== again.value) {
    error.value = "兩次輸入的新密碼不一致";
    return;
  }
  busy.value = true;
  try {
    await api.changePassword(current.value, next.value);
    current.value = next.value = again.value = "";
    done.value = true;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template lang="pug">
  section.bg-surface.border.border-accent.rounded-lg.px-5.py-4.mb-4(class="max-w-[460px]" aria-label="帳號")
    header.flex.justify-between.items-center
      h2.m-0(class="text-[1.05rem]") 帳號
      button.link(@click="emit('close')") 關閉
    p.muted(class="my-1.5") {{ me.user.email }}
    form.flex.flex-col.mt-3(class="gap-2.5" @submit.prevent="submit")
      h3.m-0(class="text-[0.95rem]") 修改密碼
      label.flex.flex-col.gap-1(class="text-[0.9rem]")
        | 目前的密碼 
        input(v-model="current" type="password" autocomplete="current-password" required)
      label.flex.flex-col.gap-1(class="text-[0.9rem]")
        | 新密碼（至少 10 個字元） 
        input(v-model="next" type="password" autocomplete="new-password" required minlength="10")
      label.flex.flex-col.gap-1(class="text-[0.9rem]")
        | 再輸入一次新密碼 
        input(v-model="again" type="password" autocomplete="new-password" required minlength="10")
      p.text-danger(class="my-1.5" v-if="error" role="alert") {{ error }}
      p.text-ok(class="my-1.5" v-if="done" role="status") 密碼已更新，其他裝置上的登入已被登出。
      button.primary(type="submit" :disabled="busy") 更新密碼
</template>
