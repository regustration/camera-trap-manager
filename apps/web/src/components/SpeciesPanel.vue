<script setup lang="ts">
import { ref } from "vue";
import { api, type Species } from "../api";

const props = defineProps<{ projectId: string; projectName: string; species: Species[]; canEdit: boolean }>();
const emit = defineEmits<{ close: []; changed: [] }>();

const newCommon = ref("");
const newScientific = ref("");
const newRare = ref(false);
const editingId = ref<string | null>(null);
const editCommon = ref("");
const editScientific = ref("");
const editRare = ref(false);
const confirmDelete = ref<string | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);

async function run(fn: () => Promise<void>) {
  busy.value = true;
  error.value = null;
  try {
    await fn();
    emit("changed");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

const add = () =>
  run(async () => {
    await api.addSpecies(props.projectId, newCommon.value.trim(), newScientific.value.trim(), newRare.value);
    newCommon.value = newScientific.value = "";
    newRare.value = false;
  });

function startEdit(s: Species) {
  editingId.value = s.id;
  editCommon.value = s.commonName;
  editScientific.value = s.scientificName ?? "";
  editRare.value = s.rare;
}
const saveEdit = (s: Species) =>
  run(async () => {
    await api.updateSpecies(s.id, editCommon.value.trim(), editScientific.value.trim(), editRare.value);
    editingId.value = null;
  });
const remove = (s: Species) =>
  run(async () => {
    confirmDelete.value = null;
    await api.deleteSpecies(s.id);
  });
</script>

<template>
  <section class="panel" aria-label="物種清單">
    <header>
      <h2>物種清單 <span class="muted">· {{ projectName }}</span></h2>
      <button class="link" @click="emit('close')">關閉</button>
    </header>
    <p class="muted intro">
      這個專案可以標記的物種。<strong>學名</strong>會寫進 Camtrap DP 匯出（沒有學名的動物匯出時會被提醒）。已被標記使用的物種不能刪除。<strong>稀有</strong>只是提示：標記到稀有物種時，事件上會建議你備份影片，不會自動備份。
    </p>

    <table>
      <thead>
        <tr><th>名稱</th><th>學名</th><th>稀有</th><th>使用次數</th><th v-if="canEdit"></th></tr>
      </thead>
      <tbody>
        <tr v-for="s in species" :key="s.id">
          <template v-if="editingId === s.id">
            <td><input v-model="editCommon" type="text" maxlength="100" :aria-label="`${s.commonName} 的名稱`" /></td>
            <td><input v-model="editScientific" type="text" maxlength="200" :aria-label="`${s.commonName} 的學名`" /></td>
            <td><input v-model="editRare" type="checkbox" :aria-label="`${s.commonName} 是稀有物種`" /></td>
            <td>{{ s.usageCount }}</td>
            <td class="end">
              <button class="primary" :disabled="busy || !editCommon.trim()" @click="saveEdit(s)">儲存</button>
              <button class="link" @click="editingId = null">取消</button>
            </td>
          </template>
          <template v-else>
            <td>{{ s.commonName }}</td>
            <td><i v-if="s.scientificName">{{ s.scientificName }}</i><span v-else class="muted">—</span></td>
            <td>{{ s.rare ? "稀有" : "" }}</td>
            <td>{{ s.usageCount }}</td>
            <td v-if="canEdit" class="end">
              <template v-if="confirmDelete === s.id">
                <button class="danger" :disabled="busy" @click="remove(s)">確定刪除</button>
                <button class="link" @click="confirmDelete = null">取消</button>
              </template>
              <template v-else>
                <button class="link" @click="startEdit(s)">編輯</button>
                <button class="link" :disabled="s.usageCount > 0" :title="s.usageCount > 0 ? '已被標記使用' : ''" @click="confirmDelete = s.id">刪除</button>
              </template>
            </td>
          </template>
        </tr>
        <tr v-if="!species.length"><td colspan="5" class="muted empty">還沒有物種。標記事件時也可以直接新增。</td></tr>
      </tbody>
    </table>

    <form v-if="canEdit" class="add" @submit.prevent="add">
      <label>
        中文名稱
        <input v-model="newCommon" type="text" maxlength="100" required placeholder="例如：山羌" />
      </label>
      <label>
        學名
        <input v-model="newScientific" type="text" maxlength="200" placeholder="例如：Muntiacus reevesi" />
      </label>
      <label class="check">
        <input v-model="newRare" type="checkbox" />
        稀有物種（標記時提示備份）
      </label>
      <button class="primary" type="submit" :disabled="busy || !newCommon.trim()">新增物種</button>
    </form>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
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
.empty {
  text-align: center;
  padding: 20px;
}
.check {
  flex-direction: row;
  align-items: center;
  gap: 6px;
  padding-bottom: 6px;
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
.err {
  color: var(--danger);
}
</style>
