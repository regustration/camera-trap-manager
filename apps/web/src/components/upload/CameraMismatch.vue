<script setup lang="ts">
// 這張卡其實是另一台相機拍的: the picture shows another camera's name than the batch is registered on. Offers the one
// fix that keeps the files right: move the batch to that camera (registering it first when the project has none).
import { ref } from "vue";
import { ApiError, api, type ProjectBatch } from "@/api";

const props = defineProps<{ batch: ProjectBatch; canEdit: boolean }>();
const emit = defineEmits<{ changed: [message: string] }>();

const BRANDS = ["BUSHNELL", "BROWNING"];
const adding = ref(false);
const name = ref("");
const brand = ref(BRANDS[0]!);
const busy = ref(false);
const error = ref<string | null>(null);

function openAdd() {
  name.value = props.batch.otherCamera!.read;
  error.value = null;
  adding.value = true;
}

async function run(fn: () => Promise<string>) {
  if (busy.value) return;
  busy.value = true;
  error.value = null;
  try {
    const cameraName = await fn();
    adding.value = false;
    emit("changed", `已把這個批次的相機改成 ${cameraName}。`);
  } catch (e) {
    error.value = e instanceof ApiError || e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}

const use = () =>
  run(async () => {
    const other = props.batch.otherCamera!;
    await api.updateBatch(props.batch.id, { cameraId: other.cameraId! });
    return other.cameraName!;
  });

const addAndUse = () =>
  run(async () => {
    const dep = (await api.deployments()).find((d) => d.id === props.batch.deploymentId)!;
    const camera = await api.addCamera(dep.projectId, { name: name.value.trim(), brand: brand.value.trim(), overlayName: props.batch.otherCamera!.read });
    await api.updateBatch(props.batch.id, { cameraId: camera.id });
    return name.value.trim();
  });
</script>

<template lang="pug">
  .swap.small(v-if="batch.otherCamera")
    p
      | 影片畫面上是 
      strong.mono {{ batch.otherCamera.read }}
      | ，但這個批次登記的相機是 {{ batch.cameraName }}。
    p.muted(v-if="batch.curation === 'ARCHIVED'") 批次已歸檔，解鎖後才能更換相機。
    template(v-else-if="canEdit")
      button(v-if="batch.otherCamera.cameraId" type="button" :disabled="busy" @click="use") 改成 {{ batch.otherCamera.cameraName }}
      button(v-else-if="!adding" type="button" @click="openAdd") 新增這台相機並套用
      form.add(v-else @submit.prevent="addAndUse")
        label
          | 相機名稱 
          input(v-model="name" type="text" maxlength="100" required)
        label
          | 品牌 
          input(v-model="brand" type="text" list="swap-brands" maxlength="50" required)
          datalist#swap-brands
            option(v-for="b in BRANDS" :key="b" :value="b")
        button.primary(type="submit" :disabled="busy || !name.trim() || !brand.trim()") 新增並套用
        button(type="button" @click="adding = false") 取消
    p.err(v-if="error" role="alert") {{ error }}
</template>

<style scoped>
.swap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-top: 8px;
  padding: 8px 10px;
  color: var(--suspect);
  background: var(--suspect-bg);
  border-radius: 8px;
}
.swap p {
  margin: 0;
}
.add {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 8px;
  width: 100%;
}
.add label {
  display: grid;
  gap: 2px;
}
</style>
