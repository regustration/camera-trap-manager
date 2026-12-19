<script setup lang="ts">
// Edit one species: its name, scientific name, and whether it is rare or alien. Opens under its row, like the list / GBIF block.
import { computed, ref } from "vue";
import { api, type Species } from "@/api";

const props = defineProps<{ species: Species }>();
const emit = defineEmits<{ changed: []; close: [] }>();

const common = ref(props.species.commonName);
const scientific = ref(props.species.scientificName ?? "");
const rare = ref(props.species.rare);
const alien = ref(props.species.alien === true);
const busy = ref(false);
const error = ref<string | null>(null);
const dirty = computed(
  () =>
    common.value.trim() !== props.species.commonName ||
    scientific.value.trim() !== (props.species.scientificName ?? "") ||
    rare.value !== props.species.rare ||
    alien.value !== (props.species.alien === true),
);

async function save() {
  busy.value = true;
  error.value = null;
  try {
    await api.updateSpecies(props.species.id, common.value.trim(), scientific.value.trim(), rare.value, alien.value);
    emit("changed");
    emit("close");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template lang="pug">
form.edit(role="group" :aria-label="`編輯 ${species.commonName}`" @submit.prevent="save")
  header
    h3 編輯物種 · {{ species.commonName }}
    button.link(type="button" @click="emit('close')") 收合
  .fields
    label
      | 中文名稱&#32;
      input(v-model="common" type="text" maxlength="100" required)
    label
      | 學名&#32;
      input(v-model="scientific" type="text" maxlength="200" placeholder="例如：Muntiacus reevesi")
  .checks
    label.check
      input(v-model="rare" type="checkbox")
      |  稀有物種（標記時提示備份）
    label.check
      input(v-model="alien" type="checkbox")
      |  外來種
  p.err(v-if="error" role="alert") {{ error }}
  .actions
    button.primary(type="submit" :disabled="busy || !common.trim() || !dirty") 儲存
    button(type="button" @click="emit('close')") 取消
</template>

<style scoped lang="scss">
.edit {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 4px;

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h3 {
    margin: 0;
    font-size: 0.9rem;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 12px 16px;
    max-width: 640px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 0.9rem;

    input[type="text"] {
      width: 100%;
    }
  }
  .checks {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .check {
    flex-direction: row;
    align-items: center;
    gap: 6px;
  }
  .actions {
    display: flex;
    gap: 8px;
  }
  .err {
    margin: 0;
    color: var(--danger);
  }
}
</style>
