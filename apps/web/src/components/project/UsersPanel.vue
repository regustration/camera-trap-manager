<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { api, type UserRow } from "@/api";
import { ROLE_LABEL } from "@/lib/format";

const props = defineProps<{ currentUserId: string }>();
const emit = defineEmits<{ close: [] }>();

const MIN_PASSWORD = 10;
const users = ref<UserRow[]>([]);
const loading = ref(true);
const busy = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);

/** One row at a time can be in an inline action: resetting a password or confirming a disable. */
const resetting = ref<string | null>(null);
const resetPassword = ref("");
const confirmDisable = ref<string | null>(null);
const create = reactive({ email: "", name: "", password: "" });

async function load() {
  users.value = await api.users();
}

async function act(fn: () => Promise<unknown>, done: string) {
  busy.value = true;
  error.value = null;
  notice.value = null;
  try {
    await fn();
    await load();
    notice.value = done;
  } catch (e) {
    error.value = (e as Error).message;
    await load().catch(() => {});
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  try {
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
});

function startReset(u: UserRow) {
  resetting.value = u.id;
  resetPassword.value = "";
  confirmDisable.value = null;
}

const doReset = (u: UserRow) =>
  act(async () => {
    await api.resetUserPassword(u.id, resetPassword.value);
    resetting.value = null;
    resetPassword.value = "";
  }, `已重設 ${u.email} 的密碼，對方已被登出。請私下把新密碼告訴對方，並請他登入後到「帳號」改密碼`);

const setDisabled = (u: UserRow, disabled: boolean) =>
  act(async () => {
    confirmDisable.value = null;
    await api.updateUser(u.id, { disabled });
  }, disabled ? `已停用 ${u.email}，對方已被登出` : `已啟用 ${u.email}`);

const setSuper = (u: UserRow, isSuperuser: boolean) =>
  act(() => api.updateUser(u.id, { isSuperuser }), isSuperuser ? `${u.email} 現在是系統管理員` : `${u.email} 不再是系統管理員`);

const doCreate = () =>
  act(async () => {
    await api.createUser(create.email.trim(), create.password, create.name.trim());
    create.email = create.name = create.password = "";
  }, "已建立帳號。請私下把初始密碼告訴對方，並到專案的「成員」把他加進專案");

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("zh-TW", { hour12: false }) : "從未登入");
</script>

<template lang="pug">
  section.panel(aria-label="使用者管理")
    header
      h2 使用者管理
      button.link(@click="emit('close')") 關閉
    p.muted.intro 只有系統管理員看得到這裡。帳號不會被刪除（操作紀錄與標記都會參照到它），不用時請「停用」：對方會立刻被登出，也不能再登入。 專案裡的角色（檢視者／編輯者／管理員）仍在各專案的「成員」設定。
    p.muted(v-if="loading") 載入中…
    .scroll(v-else)
      table
        thead
          tr
            th Email
            th 狀態
            th 專案
            th 最近登入
            th
        tbody
          template(v-for="u in users" :key="u.id")
            tr(:class="{ off: u.disabled }")
              td
                | {{ u.email }}
                span.muted(v-if="u.id === props.currentUserId") （你）
                .muted.small(v-if="u.name") {{ u.name }}
              td
                span.badge.off(v-if="u.disabled") 已停用
                span.badge.warn(v-else-if="!u.hasPassword") 尚未設定密碼
                span.badge.on(v-else) 使用中
                span.badge.sys(v-if="u.isSuperuser") 系統管理員
              td.small
                template(v-if="u.projects.length")
                  div(v-for="p in u.projects" :key="p.id")
                    | {{ p.name }} 
                    span.muted · {{ ROLE_LABEL[p.role] }}
                span.muted(v-else) 沒有加入任何專案
              td.small.nw {{ when(u.lastLoginAt) }}
              td.end
                template(v-if="confirmDisable === u.id")
                  button.danger(:disabled="busy" @click="setDisabled(u, true)") 確定停用
                  button.link(@click="confirmDisable = null") 取消
                template(v-else)
                  button.link(
                    :disabled="busy || u.id === props.currentUserId"
                    :title="u.id === props.currentUserId ? '改自己的密碼請用「帳號」' : ''"
                    @click="startReset(u)"
                  ) 重設密碼
                  button.link(v-if="u.disabled" :disabled="busy" @click="setDisabled(u, false)") 啟用
                  button.link(
                    v-else
                    :disabled="busy || u.id === props.currentUserId"
                    :title="u.id === props.currentUserId ? '不能停用自己' : ''"
                    @click="confirmDisable = u.id; resetting = null"
                  ) 停用
                  button.link(v-if="u.isSuperuser" :disabled="busy" @click="setSuper(u, false)") 取消系統管理員
                  button.link(v-else :disabled="busy || u.disabled" @click="setSuper(u, true)") 設為系統管理員
            tr.users-panel__reset-row(v-if="resetting === u.id")
              td(colspan="5")
                form.row(@submit.prevent="doReset(u)")
                  label
                    | {{ u.email }} 的新密碼（至少 {{ MIN_PASSWORD }} 個字元） 
                    input(
                      v-model="resetPassword"
                      type="password"
                      :minlength="MIN_PASSWORD"
                      maxlength="500"
                      required
                      autocomplete="new-password"
                    )
                  button.primary(type="submit" :disabled="busy || resetPassword.length < MIN_PASSWORD") 設定並登出對方
                  button(type="button" @click="resetting = null") 取消
    form.create(@submit.prevent="doCreate")
      h3 建立帳號
      .row
        label
          | Email 
          input(v-model="create.email" type="email" required placeholder="name@example.com" autocomplete="off")
        label
          | 名稱（選填） 
          input(v-model="create.name" type="text" maxlength="100" autocomplete="off")
        label
          | 初始密碼（至少 {{ MIN_PASSWORD }} 個字元） 
          input(
            v-model="create.password"
            type="password"
            :minlength="MIN_PASSWORD"
            maxlength="500"
            required
            autocomplete="new-password"
          )
        button.primary(type="submit" :disabled="busy || !create.email || create.password.length < MIN_PASSWORD") 建立
    p.err(v-if="error" role="alert") {{ error }}
    p.ok(v-if="notice" role="status") {{ notice }}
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
.scroll {
  overflow-x: auto;
  margin-bottom: 16px;
}
table {
  width: 100%;
  border-collapse: collapse;
  min-width: 760px;
}
th,
td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  vertical-align: top;
}
th {
  font-size: 0.8rem;
  color: var(--muted);
  font-weight: 600;
}
tr.off td {
  color: var(--muted);
}
tr.users-panel__reset-row td {
  background: var(--corrected-bg);
}
.small {
  font-size: 0.85rem;
}
.nw {
  white-space: nowrap;
}
.end {
  text-align: right;
  white-space: nowrap;
}
.badge {
  display: inline-block;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  margin-right: 4px;
}
.badge.on {
  background: var(--ok-bg);
  color: var(--ok);
}
.badge.off {
  background: var(--line);
  color: var(--muted);
}
.badge.warn {
  background: var(--suspect-bg);
  color: var(--suspect);
}
.badge.sys {
  background: var(--corrected-bg);
  color: var(--corrected);
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 16px;
  align-items: flex-end;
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
