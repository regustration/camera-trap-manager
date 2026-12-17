<script setup lang="ts">
import { vReveal } from "@/lib/reveal";
import { onMounted, ref, watch } from "vue";
import { api, type Member, type Role } from "@/api";
import { ROLE_ABILITY, ROLE_LABEL } from "@/lib/format";

const props = defineProps<{ projectId: string; projectName: string; currentUserId: string }>();
const emit = defineEmits<{ close: [] }>();

const ROLES: Role[] = ["VIEWER", "EDITOR", "ADMIN"];
const members = ref<Member[]>([]);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const newEmail = ref("");
const newRole = ref<Role>("VIEWER");
const confirmRemove = ref<string | null>(null);
const busy = ref(false);

async function load() {
  members.value = await api.members(props.projectId);
}

async function act(fn: () => Promise<unknown>, done?: string) {
  busy.value = true;
  error.value = null;
  notice.value = null;
  try {
    await fn();
    await load();
    if (done) notice.value = done;
  } catch (e) {
    error.value = (e as Error).message;
    await load().catch(() => {}); // re-sync selects after a rejected change
  } finally {
    busy.value = false;
  }
}

const createAccount = ref(false);
const newName = ref("");
const newPassword = ref("");

const add = () =>
  act(async () => {
    const email = newEmail.value.trim();
    await api.addMember(
      props.projectId,
      email,
      newRole.value,
      createAccount.value ? { password: newPassword.value, name: newName.value.trim() || undefined } : undefined,
    );
    newEmail.value = "";
    newName.value = "";
    newPassword.value = "";
    createAccount.value = false;
  }, createAccount.value ? "已建立帳號並加入專案，請把初始密碼私下告訴對方，並請他登入後改密碼" : "已加入成員");
const setRole = (m: Member, role: Role) => act(() => api.setMemberRole(props.projectId, m.userId, role), "已更新角色");
const remove = (m: Member) =>
  act(async () => {
    confirmRemove.value = null;
    await api.removeMember(props.projectId, m.userId);
  }, "已移除成員");

onMounted(() => act(async () => {}));
watch(() => props.projectId, () => act(async () => {}));
</script>

<template lang="pug">
  section.panel(aria-label="成員管理")
    header
      h2
        | 成員管理 
        span.muted · {{ projectName }}
      button.link(@click="emit('close')") 關閉
    p.muted.intro 以下角色只適用於「{{ projectName }}」這個專案。系統管理員（可管理所有使用者）是另一回事，在「使用者」頁設定。對方已有帳號就直接輸入 Email；還沒有的話勾選「幫他建立」並設定初始密碼。
    dl.members-panel__roles(aria-label="各角色可以做的事")
      div(v-for="r in ROLES" :key="r")
        dt {{ ROLE_LABEL[r] }}
        dd {{ ROLE_ABILITY[r]!.join("；") }}
    table
      thead
        tr
          th Email
          th 名稱
          th 角色
          th
      tbody
        tr(v-for="m in members" :key="m.userId")
          td
            | {{ m.email }}
            span.muted(v-if="m.userId === currentUserId") （你）
          td {{ m.name ?? "—" }}
          td
            select(
              :value="m.role"
              :disabled="busy"
              :aria-label="`${m.email} 的角色`"
              @change="setRole(m, ($event.target as HTMLSelectElement).value as Role)"
            )
              option(v-for="r in ROLES" :key="r" :value="r") {{ ROLE_LABEL[r] }}
          td.end
            template(v-if="confirmRemove === m.userId")
              button.danger(:disabled="busy" @click="remove(m)") 確定移除
              button.link(@click="confirmRemove = null") 取消
            button(v-else :disabled="busy" @click="confirmRemove = m.userId") 移除
    form.add(@submit.prevent="add")
      label
        | 加入成員（Email） 
        input(v-model="newEmail" type="email" required placeholder="name@example.com")
      label
        | 角色 
        select(v-model="newRole")
          option(v-for="r in ROLES" :key="r" :value="r") {{ ROLE_LABEL[r] }}
      label.check
        input(v-model="createAccount" type="checkbox")
        |  對方還沒有帳號，幫他建立
      template(v-if="createAccount")
        label
          | 名稱（選填） 
          input(v-model="newName" type="text" maxlength="100" autocomplete="off")
        label
          | 初始密碼（至少 10 個字元） 
          input(
            v-model="newPassword"
            type="password"
            minlength="10"
            maxlength="500"
            required
            autocomplete="new-password"
          )
      button.primary(type="submit" :disabled="busy || !newEmail || (createAccount && newPassword.length < 10)") {{ createAccount ? "建立並加入" : "加入" }}
    p.err(v-reveal v-if="error" role="alert") {{ error }}
    p.ok(v-reveal v-if="notice" role="status") {{ notice }}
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
.intro {
  margin: 8px 0 12px;
  max-width: 70ch;
}
table {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 14px;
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
.end {
  white-space: nowrap;
  text-align: right;
}
.add {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-end;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
}
label.check {
  flex-direction: row;
  align-items: center;
  gap: 6px;
  align-self: center;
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
.members-panel__roles {
  display: grid;
  gap: 4px;
  margin: 0 0 14px;
  font-size: 0.85rem;
}
.members-panel__roles div {
  display: flex;
  gap: 10px;
}
.members-panel__roles dt {
  flex: none;
  min-width: 4em;
  font-weight: 600;
}
.members-panel__roles dd {
  margin: 0;
  color: var(--muted);
}
</style>
