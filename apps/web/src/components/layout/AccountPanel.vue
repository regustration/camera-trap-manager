<script setup lang="ts">
import { nextTick, ref } from "vue";
import { NButton, NInput, type InputInst } from "naive-ui";
import { api, type MeResponse } from "@/api";

defineProps<{ me: MeResponse }>();

const current = ref("");
const next = ref("");
const again = ref("");
const error = ref<string | null>(null);
const done = ref(false);
const busy = ref(false);
const againEl = ref<InputInst | null>(null);
const currentEl = ref<InputInst | null>(null);
/** Which field the error belongs to: it is shown beside it and the cursor goes there. */
const errorField = ref<"current" | "again" | null>(null);

async function submit() {
  error.value = null;
  errorField.value = null;
  done.value = false;
  if (next.value.length < 10) {
    error.value = "新密碼至少需要 10 個字元";
    return;
  }
  if (next.value !== again.value) {
    error.value = "兩次輸入的新密碼不一致";
    errorField.value = "again";
    void nextTick(() => againEl.value?.focus());
    return;
  }
  busy.value = true;
  try {
    await api.changePassword(current.value, next.value);
    current.value = next.value = again.value = "";
    done.value = true;
  } catch (e) {
    error.value = (e as Error).message;
    // a wrong current password is the one error the server can tell apart by status; other errors stay at the bottom
    if ((e as { status?: number }).status === 401 || (e as { status?: number }).status === 403) {
      errorField.value = "current";
      void nextTick(() => currentEl.value?.focus());
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template lang="pug">
  section.mb-4(class="max-w-[460px]" aria-label="帳號")
    p.muted(class="my-1.5") {{ me.user.email }}
    form.flex.flex-col.mt-3(class="gap-2.5" @submit.prevent="submit")
      h3.m-0(class="text-[0.95rem]") 修改密碼
      label.flex.flex-col.gap-1(class="text-[0.9rem]")
        | 目前的密碼 
        NInput(
          ref="currentEl"
          v-model:value="current"
          placeholder=""
          :status="errorField === 'current' ? 'error' : undefined"
          :input-props="{ type: 'password', autocomplete: 'current-password', required: true, 'aria-invalid': errorField === 'current', 'aria-describedby': errorField === 'current' ? 'account-error' : undefined }"
        )
        span.text-danger(v-if="errorField === 'current'" id="account-error" class="text-[0.85rem]") {{ error }}
      label.flex.flex-col.gap-1(class="text-[0.9rem]")
        | 新密碼（至少 10 個字元） 
        NInput(placeholder="" v-model:value="next" :input-props="{ type: 'password', autocomplete: 'new-password', required: true, minlength: 10 }")
      label.flex.flex-col.gap-1(class="text-[0.9rem]")
        | 再輸入一次新密碼 
        NInput(
          ref="againEl"
          v-model:value="again"
          placeholder=""
          :status="errorField === 'again' ? 'error' : undefined"
          :input-props="{ type: 'password', autocomplete: 'new-password', required: true, minlength: 10, 'aria-invalid': errorField === 'again', 'aria-describedby': errorField === 'again' ? 'account-error' : undefined }"
        )
        span.text-danger(v-if="errorField === 'again'" id="account-error" class="text-[0.85rem]") {{ error }}
      p.text-danger(class="my-1.5" v-if="error && !errorField" role="alert") {{ error }}
      p.text-ok(class="my-1.5" v-if="done" role="status") 密碼已更新，其他裝置上的登入已被登出。
      div
        NButton(type="primary" attr-type="submit" :loading="busy" :disabled="busy") 更新密碼
</template>
