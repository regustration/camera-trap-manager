<script setup lang="ts">
// A date and time on one line of text: the year over a larger MM/DD on the left, HH:mm (larger) and :ss (small) on the
// right. The slot sits under the date, for tags. Colour is inherited, so a warning colour on the parent carries over.
import { computed } from "vue";
import { splitInstant } from "@/lib/format";

const props = defineProps<{ at: string; tz: string }>();
const p = computed(() => splitInstant(props.at, props.tz));
</script>

<template lang="pug">
  .stamp.relative
    .date.relative
      .yr {{ p.year }}
      .md {{ p.md }}
      slot(name="date")
    .time.relative
      span.hm {{ p.hm }}
      span.sec :{{ p.second }}
      slot(name="time")
    slot
</template>

<style scoped>
.stamp {
  display: flex;
  align-items: flex-end;
  gap: 12px;
}
.yr {
  font-size: 0.75rem;
  opacity: 0.7;
  line-height: 1.2;
}
.md,
.hm {
  font-size: 1.15rem;
  font-weight: 600;
}
.md {
  line-height: 1.25;
}
.time {
  line-height: 1.25;
  padding-top: 1px;
}
.sec {
  font-size: 0.75rem;
  opacity: 0.7;
}
</style>
