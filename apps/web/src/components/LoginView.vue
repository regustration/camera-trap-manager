<script setup lang="ts">
import { ref } from "vue";
import { api, type MeResponse } from "../api";

const emit = defineEmits<{ loggedIn: [me: MeResponse] }>();

const email = ref("");
const password = ref("");
const error = ref<string | null>(null);
const busy = ref(false);

async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = null;
  try {
    emit("loggedIn", await api.login(email.value.trim(), password.value));
    password.value = "";
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <main class="login">
    <form @submit.prevent="submit" aria-labelledby="login-title">
      <h1 id="login-title">自動相機影片管理</h1>
      <p class="muted">請登入以繼續</p>

      <label>
        Email
        <input v-model="email" type="email" name="email" autocomplete="username" required autofocus />
      </label>
      <label>
        密碼
        <input v-model="password" type="password" name="password" autocomplete="current-password" required />
      </label>

      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <button class="primary" type="submit" :disabled="busy || !email || !password">
        {{ busy ? "登入中…" : "登入" }}
      </button>
      <p class="hint muted">還沒有帳號？請向專案管理員索取。</p>
    </form>
  </main>
</template>

<style scoped>
.login {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 20px;
}
form {
  width: min(380px, 100%);
  display: flex;
  flex-direction: column;
  gap: 14px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 28px;
}
h1 {
  margin: 0;
  font-size: 1.25rem;
}
p {
  margin: 0;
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
.hint {
  font-size: 0.85rem;
}
</style>
