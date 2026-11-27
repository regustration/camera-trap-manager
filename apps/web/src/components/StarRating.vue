<script setup lang="ts">
// Five stars. Clicking the star that is already chosen clears the rating.
const props = defineProps<{ modelValue: number | null; readonly?: boolean; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [value: number | null] }>();
const pick = (n: number) => emit("update:modelValue", props.modelValue === n ? null : n);
</script>

<template>
  <span v-if="readonly" class="stars ro" role="img" :aria-label="modelValue ? `${modelValue} 顆星` : '未評星'">
    <span v-for="n in 5" :key="n" :class="{ on: n <= (modelValue ?? 0) }" aria-hidden="true">★</span>
  </span>
  <span v-else class="stars" role="radiogroup" aria-label="星等">
    <button
      v-for="n in 5"
      :key="n"
      type="button"
      role="radio"
      :aria-checked="n === modelValue"
      :aria-label="`${n} 顆星`"
      :title="n === modelValue ? '再按一次取消' : `${n} 顆星`"
      :class="{ on: n <= (modelValue ?? 0) }"
      :disabled="disabled"
      @click="pick(n)"
    >
      ★
    </button>
  </span>
</template>

<style scoped>
.stars {
  display: inline-flex;
  gap: 2px;
  line-height: 1;
}
.stars > * {
  color: var(--line);
}
.stars > .on {
  color: #e0a100;
}
button {
  border: none;
  background: none;
  padding: 0 2px;
  font-size: 1.5rem;
  line-height: 1;
  cursor: pointer;
}
button:hover:not(:disabled) {
  transform: scale(1.15);
}
.ro {
  font-size: 0.95rem;
}
</style>
