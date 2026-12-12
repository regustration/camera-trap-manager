<script setup lang="ts">
// A plump star with blunt, rounded points: a wide inner radius (0.58 of the outer one, a classic star is 0.38) and
// every corner cut off by a small curve. Sized by the font (1em) and painted with the text colour, so it drops in
// where the ★ character used to be.
const CX = 12;
const CY = 12.8;
const OUTER = 11;
const INNER = OUTER * 0.58;
const CUT_OUTER = 0.34; // how far along each edge the rounding starts, as a share of the edge length
const CUT_INNER = 0.2;

const verts = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 === 0 ? OUTER : INNER;
  const a = (Math.PI / 5) * i - Math.PI / 2;
  return { x: CX + r * Math.cos(a), y: CY + r * Math.sin(a), cut: i % 2 === 0 ? CUT_OUTER : CUT_INNER };
});
const lerp = (a: { x: number; y: number }, b: { x: number; y: number }, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const f = (n: number) => n.toFixed(2);
// at each corner: run to a point short of it, bend through the corner (a quadratic curve), carry on from just past it
const path =
  verts
    .map((v, i) => {
      const prev = verts[(i + 9) % 10]!;
      const next = verts[(i + 1) % 10]!;
      const a = lerp(v, prev, v.cut);
      const b = lerp(v, next, v.cut);
      return `${i === 0 ? "M" : "L"}${f(a.x)} ${f(a.y)}Q${f(v.x)} ${f(v.y)} ${f(b.x)} ${f(b.y)}`;
    })
    .join("") + "Z";
</script>

<template>
  <svg class="star-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path :d="path" fill="currentColor" />
  </svg>
</template>

<style scoped>
.star-icon {
  display: block;
  width: 1em;
  height: 1em;
}
</style>
