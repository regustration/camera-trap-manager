<script setup lang="ts">
// Deterministic silhouettes so the preview doesn't need external images or camera data.
const rows = [
  { color: "#94ad9c", shape: "M0 132 94 98 113 100 165 70 189 77 231 57 268 69 318 40 336 46 367 27 402 49 420 51 519 88 595 49 624 52 700 11V175H0Z" },
  { color: "#608a78", shape: "M0 142 95 122 176 93 234 101 271 82 302 87 325 81 366 99 404 103 456 67 500 77 551 47 594 63 654 39 700 49V175H0Z" },
  { color: "#386957", shape: "M0 156 95 143 174 110 200 116 227 106 342 139 386 128 428 104 473 112 501 97 556 104 640 84 700 57V175H0Z" },
];
</script>
<template>
  <svg viewBox="0 0 700 160" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <path id="fir" d="M0 0-5 17-2 16-9 31-5 29-12 46-7 44-15 60-3 59-2 71H2L3 59 15 60 7 44 12 46 5 29 9 31 2 16 5 17Z"/>
    </defs>
    <circle cx="492" cy="49" r="32" fill="#efb057"/>
    <path v-for="row in rows" :key="row.color" :d="row.shape" :fill="row.color"/>
    <path d="M0 160Q208 131 338 151T700 88V160Z" fill="#153f34"/>
    <g v-for="j in 2" :key="j" :fill="j === 1 ? '#2e5a4b' : '#153f34'">
      <use v-for="i in 102" :key="i" href="#fir"
        :transform="'translate(' + (i*7) + ',' + (166 - Math.pow(i / 102, 4)*68 - (i%4)*3) + ') scale(' + ((i*17*j%23)/44 + 0.14 + (i/102)**8 * 0.7) + ') translate(0,-62)'"/>
    </g>
    <path d="M224 32q8 0 12 6 4-7 12-8M258 22q6 0 9 4 2-5 8-6M247 43q4-1 9 3 2-5 8-6" fill="none" stroke="#365848" stroke-width="2" stroke-linecap="round"/>
  </svg>
</template>
