<script setup lang="ts">
// How much an event holds, on the bottom-right of its picture. One file: only how long it is; several: a stack
// icon with the file count, then the total length. Nothing to say, nothing drawn.
import { computed } from "vue";
import { formatDuration } from "@/lib/format";

const props = defineProps<{
  files: number;
  seconds: number | null;
  /** What the icon and number mean, e.g. "2 個檔案": for the tooltip and screen readers. */
  filesLabel: string;
}>();

const several = computed(() => props.files > 1);
/** "41 秒" becomes the number plus a tiny "SEC" tag (one full-width character wide); "3:03" has no unit. */
const length = computed(() => {
  if (!props.seconds) return null;
  const text = formatDuration(props.seconds);
  return text.endsWith(" 秒") ? { value: text.slice(0, -2), unit: true } : { value: text, unit: false };
});
</script>

<template>
  <span v-if="several || length" class="len" :title="several ? filesLabel : undefined">
    <template v-if="several">
      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">
        <rect x="8" y="8" width="13" height="13" rx="2" />
        <path d="M16 4H5a1 1 0 0 0-1 1v11" />
      </svg>
      <span class="len__sr">{{ filesLabel }}</span>
      <span aria-hidden="true">{{ files }}</span>
    </template>
    <span v-if="several && length" aria-hidden="true">·</span>
    <template v-if="length">
      <span>{{ length.value }}</span>
      <!-- vector text squeezed to one character width (textLength): stays sharp, unlike a CSS transform -->
      <svg v-if="length.unit" class="len__unit" viewBox="0 0 12 9" role="img" aria-label="秒">
        <title>秒</title>
        <text x="0" y="8.4" font-size="9.5" font-weight="700" fill="currentColor" textLength="12" lengthAdjust="spacingAndGlyphs">SEC</text>
      </svg>
    </template>
  </span>
</template>

<style scoped>
.len {
  display: flex;
  align-items: center;
  gap: 4px;
  position: absolute;
  right: 6px;
  bottom: 6px;
  padding: 1px 6px;
  font-size: 0.9rem;
  line-height: 1.3;
  color: #fff;
  background: rgba(0, 0, 0, 0.7);
  border-radius: 4px;
}
.len__unit {
  display: inline-block;
  width: 1em; /* as wide as one full-width character such as 秒 */
  height: 0.75em;
  margin-left: -1px;
  overflow: visible;
}
.len__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
