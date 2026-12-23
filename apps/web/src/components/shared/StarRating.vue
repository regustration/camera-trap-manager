<script setup lang="ts">
import StarIcon from "./StarIcon.vue";
// Three stars. Clicking the star that is already chosen clears the rating.
const props = defineProps<{ modelValue: number | null; readonly?: boolean; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [value: number | null] }>();
const pick = (n: number) => emit("update:modelValue", props.modelValue === n ? null : n);
</script>

<template lang="pug">
  span.stars.ro(v-if="readonly" role="img" :aria-label="modelValue ? `${modelValue} 顆星` : '未評星'")
    span(v-for="n in 3" :key="n" :class="{ on: n <= (modelValue ?? 0) }" aria-hidden="true")
      StarIcon
  span.stars(v-else role="radiogroup" aria-label="星等")
    button(
      v-for="n in 3"
      :key="n"
      type="button"
      role="radio"
      :aria-checked="n === modelValue"
      :aria-label="`${n} 顆星`"
      :title="n === modelValue ? '再按一次取消' : `${n} 顆星`"
      :class="{ on: n <= (modelValue ?? 0) }"
      :disabled="disabled"
      @click="pick(n)"
    )
      StarIcon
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
  color: var(--star);
}
button {
  border: none;
  background: none;
  padding: 0 2px;
  font-size: 1.5rem;
  line-height: 1;
  cursor: pointer;
}
/* the global button:disabled rule used to win this (it comes later in the bundle); keep that now that it sits in a layer */
button:disabled {
  cursor: not-allowed;
}
button:hover:not(:disabled) {
  transform: scale(1.15);
}
.ro {
  font-size: 0.95rem;
}
</style>
