<script setup lang="ts">
import { nextTick, ref } from "vue";
import { NButton, NInput, type InputInst } from "naive-ui";
import { api, type MeResponse } from "@/api";

const emit = defineEmits<{ loggedIn: [me: MeResponse] }>();

const email = ref("");
const password = ref("");
const error = ref<string | null>(null);
const busy = ref(false);
const passwordEl = ref<InputInst | null>(null);

async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = null;
  try {
    emit("loggedIn", await api.login(email.value.trim(), password.value));
    password.value = "";
  } catch (e) {
    error.value = (e as Error).message;
    password.value = ""; // the Email stays; the cursor goes to the password to try again
    void nextTick(() => passwordEl.value?.focus());
  } finally {
    busy.value = false;
  }
}
</script>

<template lang="pug">
  main.grid.place-items-center.min-h-screen.p-5
    form.flex.flex-col.bg-surface.border.border-line.p-7(class="w-[min(380px,100%)] gap-3.5 rounded-[10px]" @submit.prevent="submit" aria-labelledby="login-title")
      h1#login-title.m-0(class="text-[1.25rem]") 自動相機影片管理
      p.muted.m-0 請登入以繼續
      label.flex.flex-col.gap-1(class="text-[0.9rem]")
        | Email 
        NInput(
          v-model:value="email"
          placeholder=""
          autofocus
          :input-props="{ type: 'email', name: 'email', autocomplete: 'username', required: true }"
        )
      label.flex.flex-col.gap-1(class="text-[0.9rem]")
        | 密碼 
        NInput(
          ref="passwordEl"
          v-model:value="password"
          placeholder=""
          :status="error ? 'error' : undefined"
          :input-props="{ type: 'password', name: 'password', autocomplete: 'current-password', required: true, 'aria-invalid': !!error, 'aria-describedby': error ? 'login-error' : undefined }"
        )
      p.m-0.text-danger#login-error(v-if="error" role="alert") {{ error }}
      NButton(type="primary" attr-type="submit" :loading="busy" :disabled="busy || !email || !password") {{ busy ? "登入中…" : "登入" }}
      p.muted.m-0(class="text-[0.85rem]") 還沒有帳號？請向專案管理員索取。
</template>
