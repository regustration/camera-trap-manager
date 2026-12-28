<script setup lang="ts">
// The full tagging form (species, count, age, sex, notes…). It only holds the form's own state; saving is the
// parent's job: it gets the values through `submit` and calls `reset()` once they are stored.
import { computed, nextTick, reactive, ref, defineAsyncComponent } from "vue";
import type { Observation, ObservationType, Species } from "@/api";
import SpeciesCombobox from "@/components/species/SpeciesCombobox.vue";
import { LIFE_STAGE_LABEL, OBS_TYPE_LABEL, SEX_LABEL } from "@/lib/format";
import { NEW_SPECIES, type TagFormValues } from "@/lib/tagging/tagging";
const UiSelect = defineAsyncComponent(() => import("@/components/shared/UiSelect.vue"));

defineProps<{
  species: Species[];
  projectId: string;
  busy: boolean;
  error: string | null;
  /** An existing observation is being edited (instead of adding a new one). */
  editing: boolean;
}>();
const emit = defineEmits<{
  submit: [values: TagFormValues];
  /** Leave edit mode. */
  cancel: [];
  /** A species was created from the dropdown: reload. */
  changed: [];
}>();

const TYPES: ObservationType[] = ["animal", "blank", "human", "vehicle", "unknown", "unclassified"];
const typeOptions = TYPES.map((t) => ({ value: t, label: OBS_TYPE_LABEL[t] ?? t }));
const lifeStageOptions = [{ value: "", label: "未記錄" }, ...Object.entries(LIFE_STAGE_LABEL).map(([value, label]) => ({ value, label }))];

const blankForm = (): TagFormValues => ({
  type: "animal",
  speciesId: "",
  newCommonName: "",
  newScientificName: "",
  count: 1,
  lifeStage: "",
  sex: "",
  behavior: "",
  comments: "",
});
const form = reactive(blankForm());

/** The − and + buttons beside the count; an emptied field counts as 0. */
function stepCount(delta: number) {
  form.count = Math.min(9999, Math.max(1, (Number(form.count) || 0) + delta));
}

const isAnimal = computed(() => form.type === "animal");
const canSave = computed(() => {
  if (!isAnimal.value) return true;
  return form.speciesId === NEW_SPECIES ? form.newCommonName.trim() !== "" : form.speciesId !== "";
});

const saveBtn = ref<HTMLButtonElement | null>(null);
const formEl = ref<HTMLFormElement | null>(null);
/** After a species is chosen, Enter or Space on the focused button adds the tag. */
const focusSave = () => nextTick(() => saveBtn.value?.focus());

// What the form held when it was last emptied or filled from a saved tag: anything else is an unsaved draft.
let baseline = JSON.stringify(blankForm());
function reset() {
  Object.assign(form, blankForm());
  baseline = JSON.stringify({ ...form });
}
/** True while the person has typed or picked something that is not stored yet. */
const hasDraft = () => JSON.stringify({ ...form }) !== baseline;
function load(o: Observation) {
  Object.assign(form, {
    type: o.type,
    speciesId: o.speciesId ?? "",
    newCommonName: "",
    newScientificName: "",
    count: o.count ?? 1,
    lifeStage: o.lifeStage ?? "",
    sex: o.sex ?? "",
    behavior: o.behavior ?? "",
    comments: o.comments ?? "",
  });
  baseline = JSON.stringify({ ...form });
  void nextTick(() => formEl.value?.scrollIntoView({ block: "nearest", behavior: "smooth" })); // the list is below the form
}
defineExpose({ reset, load, hasDraft });
</script>

<template lang="pug">
  form.card(ref="formEl" aria-label="新增標記" @submit.prevent="emit('submit', { ...form })")
    h3 {{ editing ? "編輯標記" : "標記" }}
    .top
      label.type
        | 類型
        UiSelect(v-model="form.type" label="類型" :options="typeOptions")
      .species-field(v-if="isAnimal")
        label(for="species-pick") 物種
        SpeciesCombobox#species-pick(
          v-model="form.speciesId"
          :species="species"
          :project-id="projectId"
          :manual-value="NEW_SPECIES"
          @created="emit('changed')"
          @manual="(text) => (form.newCommonName = text)"
          @picked="focusSave"
        )
    .top(v-if="isAnimal && form.speciesId === NEW_SPECIES")
      label.tag-form__fill
        | 中文名稱
        input(v-model="form.newCommonName" type="text" maxlength="100" required placeholder="例如：山羌")
      label.tag-form__fill
        | 學名
        input(v-model="form.newScientificName" type="text" maxlength="200" placeholder="匯出時需要")
    .three(v-if="isAnimal")
      .count
        label(for="obs-count") 數量
        .stepper
          input#obs-count(v-model.number="form.count" type="number" min="1" max="9999" step="1")
          button(type="button" aria-label="數量減一" :disabled="Number(form.count) <= 1" @click="stepCount(-1)") −
          button(type="button" aria-label="數量加一" :disabled="Number(form.count) >= 9999" @click="stepCount(1)") +
      .sex
        span.lbl#sex-label 性別
        //- two toggle buttons; pressing the chosen one again goes back to 未記錄
        .seg(role="group" aria-labelledby="sex-label")
          button(
            v-for="(label, k) in SEX_LABEL"
            :key="k"
            type="button"
            :class="{ on: form.sex === k }"
            :aria-pressed="form.sex === k"
            @click="form.sex = form.sex === k ? '' : k"
          ) {{ label }}
      label
        | 年齡階段
        UiSelect(v-model="form.lifeStage" label="年齡階段" :options="lifeStageOptions")
    details.more(:open="!!(form.behavior || form.comments)")
      summary 行為、這筆標記的備註
      .top
        label.tag-form__fill(v-if="isAnimal")
          | 行為
          input(v-model="form.behavior" type="text" maxlength="200" placeholder="例如：覓食、行走")
        label.tag-form__fill
          | 備註
          input(v-model="form.comments" type="text" maxlength="1000")
    p.err(v-if="error" role="alert") {{ error }}
    .actions
      button.primary(ref="saveBtn" type="submit" :disabled="busy || !canSave") {{ editing ? "儲存變更" : "加入標記" }}
      button(v-if="editing" type="button" @click="emit('cancel')") 取消編輯
      //- hidden while editing: finish or cancel the change before moving on
      slot(v-if="!editing" name="actions")
</template>

<style scoped>
h3 {
  margin: 0 0 8px;
  font-size: 1rem;
}
.card {
  border-top: 1px solid var(--line);
  padding: 10px 0 12px;
}
.top {
  display: flex;
  gap: 10px;
  margin-bottom: 10px;
  align-items: flex-start;
}
.top .type {
  flex: 0 0 7.5rem;
}
/* the columns here are narrower than UiSelect's default 160px min-width */
.card :deep(.ui-select) {
  min-width: 0;
}
.top .tag-form__fill {
  flex: 1 1 0;
  min-width: 0;
}
.three {
  display: grid;
  grid-template-columns: 8.5rem 1fr 1fr;
  gap: 10px;
  margin-bottom: 10px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.93rem;
  min-width: 0;
}
label input,
label select {
  width: 100%;
}
.count,
.sex {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.93rem;
}
/* one box: the number, then − and + filling its full height on the right */
.stepper {
  display: flex;
  height: var(--control-h);
  border: 1px solid var(--line);
  border-radius: 6px;
  overflow: hidden;
}
.stepper:focus-within {
  border-color: var(--accent);
}
.stepper input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  border-radius: 0;
  appearance: textfield; /* no native spin buttons */
}
.stepper input::-webkit-inner-spin-button,
.stepper input::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}
.stepper button {
  flex: none;
  align-self: stretch;
  width: 32px;
  padding: 0;
  border: 0;
  border-left: 1px solid var(--line);
  border-radius: 0;
  font-size: 1.15rem;
  line-height: 1;
}
.seg {
  display: flex;
}
.seg button {
  flex: 1;
  border-radius: 0;
  padding: 6px 8px;
  height: var(--control-h); /* same height as the selects beside it */
}
.seg button:first-child {
  border-radius: 6px 0 0 6px;
}
.seg button:last-child {
  border-radius: 0 6px 6px 0;
}
.seg button.on {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-text);
}
.species-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1 1 0;
  min-width: 0;
  font-size: 0.93rem;
}
.more {
  margin-bottom: 10px;
}
.more summary {
  cursor: pointer;
  font-size: 0.93rem;
  color: var(--muted);
  margin-bottom: 8px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
/* a divider between the save button and the navigation beside it. */
.actions :deep(.nav)::before {
  content: "";
  display: block;
  margin-inline: 2px;
  height: 90%;
  width: 1px;
  background-color: var(--line);
}
.err {
  color: var(--danger);
  margin: 0 0 8px;
}
</style>
