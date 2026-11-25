<script setup lang="ts">
import { ref } from "vue";
import { api, type MeResponse } from "../api";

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

<template>
  <section class="panel" aria-label="帳號">
    <header>
      <h2>帳號</h2>
      <button class="link" @click="emit('close')">關閉</button>
    </header>
    <p class="muted">{{ me.user.email }}</p>

    <form @submit.prevent="submit">
      <h3>修改密碼</h3>
      <label>
        目前的密碼
        <input v-model="current" type="password" autocomplete="current-password" required />
      </label>
      <label>
        新密碼（至少 10 個字元）
        <input v-model="next" type="password" autocomplete="new-password" required minlength="10" />
      </label>
      <label>
        再輸入一次新密碼
        <input v-model="again" type="password" autocomplete="new-password" required minlength="10" />
      </label>
      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <p v-if="done" class="ok" role="status">密碼已更新，其他裝置上的登入已被登出。</p>
      <button class="primary" type="submit" :disabled="busy">更新密碼</button>
    </form>
  </section>
</template>

<style scoped>
.panel {
  background: var(--surface);
  border: 1px solid var(--accent);
  border-radius: 8px;
  padding: 16px 20px;
  margin-bottom: 16px;
  max-width: 460px;
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
h2,
h3 {
  margin: 0;
  font-size: 1.05rem;
}
h3 {
  font-size: 0.95rem;
}
p {
  margin: 6px 0;
}
form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
}
.err {
  color: var(--danger);
}
.ok {
  color: var(--ok);
}
</style>
