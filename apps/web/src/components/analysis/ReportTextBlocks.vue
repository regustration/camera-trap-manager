<script setup lang="ts">
// 摘要與重點發現 as blocks, worked like Notion: each "### " heading of the report text is one block; ＋ inserts below,
// ⠿ drags it (or opens its menu), "/" on an empty line offers the templates.
// The text stays one string (modelValue), so saving, publishing and the preview work as before.
import { computed, defineAsyncComponent, h, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { NDropdown, type DropdownOption } from "naive-ui";
import { joinTextBlocks, moveTextBlock, splitTextBlocks, type ReportSection, type ReportTextBlock } from "@ctm/core/report";
import { textHtml } from "@ctm/report-view";
import { askConfirm } from "@/lib/confirm";
import { toast } from "@/lib/toast";
const UiSelect = defineAsyncComponent(() => import("@/components/shared/UiSelect.vue"));

const MAX = 20_000;
const props = defineProps<{ modelValue: string; sections: ReportSection[]; busy: boolean }>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

type Block = ReportTextBlock & { id: number };
let lastId = 0;
const withId = (b: ReportTextBlock): Block => ({ ...b, id: ++lastId });
const blocks = ref<Block[]>([]);
const editing = ref<number | null>(null);
const root = ref<HTMLElement | null>(null);

// Read the text again only when it was changed from outside (opening a report, new statistics, discard).
watch(
  () => props.modelValue,
  (value) => {
    if (value === joinTextBlocks(blocks.value)) return;
    blocks.value = splitTextBlocks(value).map(withId);
    editing.value = null;
  },
  { immediate: true },
);

function commit(next: Block[]): boolean {
  const value = joinTextBlocks(next);
  if (value.length > MAX) {
    toast(`內文最多 ${MAX} 字，放不下`, "error");
    return false;
  }
  blocks.value = next;
  emit("update:modelValue", value);
  return true;
}
const change = (id: number, patch: Partial<ReportTextBlock>) => commit(blocks.value.map((b) => (b.id === id ? { ...b, ...patch } : b)));

/** The templates of each block's topic, with the block text each one would give. */
const templates = computed(() =>
  new Map(props.sections.map((s) => [s.label, s.variants.map((v) => ({ label: v.label, text: splitTextBlocks(v.text)[0]?.text ?? "" }))])),
);
const variantsOf = (b: Block) => templates.value.get(b.title) ?? [];
const matched = (b: Block) => variantsOf(b).find((v) => v.text === b.text.trimEnd());
const handWritten = (b: Block) => !!b.text.trim() && !matched(b);
const optionsOf = (b: Block) => [
  ...(matched(b) ? [] : [{ value: "", label: "自訂內容" }]),
  ...variantsOf(b).map((v) => ({ value: v.label, label: v.label })),
];

async function pickVariant(b: Block, label: string) {
  const v = variantsOf(b).find((x) => x.label === label);
  if (!v) return;
  if (handWritten(b) && !(await askConfirm({ title: "換成範本文字？", message: ["這個區塊改寫過的內容會被取代。"], confirmLabel: "取代", cancelLabel: "保留", danger: true }))) return;
  change(b.id, { text: v.text });
}

async function remove(b: Block) {
  if (handWritten(b) && !(await askConfirm({ title: "移除這個區塊？", message: [`「${b.title || "未命名段落"}」的內容會一併移除。`], confirmLabel: "移除", cancelLabel: "取消", danger: true }))) return;
  commit(blocks.value.filter((x) => x.id !== b.id));
}

function move(from: number, to: number) {
  if (to >= 0 && to < blocks.value.length && to !== from) commit(moveTextBlock(blocks.value, from, to));
}

function edit(id: number) {
  if (props.busy) return;
  editing.value = id;
  void nextTick(() => {
    const box = root.value?.querySelector<HTMLTextAreaElement>(".block.is-editing textarea");
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  });
}

function addAt(at: number, title: string, text: string) {
  const block = withId({ title, text });
  const next = [...blocks.value];
  next.splice(at, 0, block);
  if (!commit(next)) return;
  edit(block.id);
  // A new empty block: its heading is selected, ready to be typed over.
  if (!text) void nextTick(() => root.value?.querySelector<HTMLInputElement>(".block.is-editing .block__title")?.select());
}

// ---------- the one menu: templates to insert, or what can be done with a block ----------
/** `at` is where a new block goes; `slash` is the block whose "/" opened the menu. */
const menu = ref<{ x: number; y: number; at: number; block: number | null; slash: number | null } | null>(null);
const templateOptions = computed<DropdownOption[]>(() => [
  ...props.sections.map((s) => ({ key: "add:" + s.key, label: () => h("span", { title: s.variants.map((v) => v.label).join("／") }, s.label) })),
  { key: "add:", label: "空白段落" },
]);
const menuOptions = computed<DropdownOption[]>(() => {
  const m = menu.value;
  if (!m || m.block === null) return templateOptions.value;
  const i = blocks.value.findIndex((b) => b.id === m.block);
  return [
    { key: "up", label: "上移", disabled: i <= 0 },
    { key: "down", label: "下移", disabled: i === blocks.value.length - 1 },
    { key: "above", label: "在上方插入", children: templateOptions.value.map((o) => ({ ...o, key: "above:" + String(o.key).slice(4) })) },
    { key: "remove", label: "移除" },
  ];
});

function openMenu(el: EventTarget | null, at: number, block: number | null = null, slash: number | null = null) {
  if (props.busy) return;
  const r = (el as Element).getBoundingClientRect();
  menu.value = { x: r.left, y: r.bottom + 4, at, block, slash };
}

const dismiss = () => {
  menu.value = null;
};
const onMenuShow = (show: boolean) => {
  if (!show) dismiss();
};

function pick(key: string) {
  const m = menu.value;
  menu.value = null;
  if (!m) return;
  const i = blocks.value.findIndex((b) => b.id === m.block);
  if (key === "up") return move(i, i - 1);
  if (key === "down") return move(i, i + 1);
  if (key === "remove") return void remove(blocks.value[i]!);
  const [kind, name] = key.split(":");
  const section = props.sections.find((s) => s.key === name);
  const title = section ? section.label : "小標";
  const text = section ? (splitTextBlocks(section.variants[0]?.text ?? "")[0]?.text ?? "") : "";
  let at = kind === "above" ? i : m.at;
  const typed = blocks.value.find((b) => b.id === m.slash);
  if (typed) {
    // Take the "/" back out; a block that held nothing else is replaced by the choice.
    const rest = typed.text.replace(/(^|\n)\/$/, "$1").replace(/\n+$/, "");
    if (rest) change(typed.id, { text: rest });
    else if (!typed.title || typed.title === "小標") {
      at -= 1;
      blocks.value = blocks.value.filter((b) => b.id !== typed.id);
    } else change(typed.id, { text: "" });
  }
  addAt(at, title, text);
}

function onInput(e: Event, b: Block, i: number) {
  const box = e.target as HTMLTextAreaElement;
  change(b.id, { text: box.value });
  const before = box.value.slice(0, box.selectionStart);
  if (/(^|\n)\/$/.test(before) && box.selectionStart === box.value.length) openMenu(box, i + 1, null, b.id);
  else menu.value = null;
}
function onKeydown(e: KeyboardEvent) {
  // The open menu takes the arrows and Enter (it listens on the document); Escape leaves the block.
  if (menu.value && ["ArrowUp", "ArrowDown", "Enter"].includes(e.key)) e.preventDefault();
  else if (e.key === "Escape" && !menu.value) editing.value = null;
}

/**
 * A press outside the block being edited ends the editing; the dropdowns it opens live outside it in the page.
 * The other blocks' buttons are left alone: closing the editor under the pointer would move them before the click.
 */
function onPressOutside(e: PointerEvent) {
  const t = e.target as Element;
  if (editing.value !== null && !t.closest(".block.is-editing, .block__gutter, .block__remove, .blocks__add, .n-base-select-menu, .n-dropdown-menu, .n-modal-container")) editing.value = null;
}
const closeMenu = (e: Event) => {
  if (!(e.target instanceof Element && e.target.closest(".n-dropdown-menu"))) menu.value = null;
};

// ---------- dragging by the handle (pointer events, so it works by touch too) ----------
/** `to` is the gap the block would drop into: 0 is above the first block. */
const drag = ref<{ from: number; to: number; y: number; moved: boolean } | null>(null);
function dragStart(e: PointerEvent, from: number) {
  if (props.busy || e.button !== 0) return;
  (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  drag.value = { from, to: from, y: e.clientY, moved: false };
}
function dragMove(e: PointerEvent) {
  const d = drag.value;
  if (!d || (!d.moved && Math.abs(e.clientY - d.y) < 5)) return;
  d.moved = true;
  menu.value = null;
  editing.value = null;
  const boxes = [...(root.value?.querySelectorAll(".block") ?? [])].map((el) => el.getBoundingClientRect());
  d.to = boxes.filter((r) => e.clientY > r.top + r.height / 2).length;
  if (e.clientY < 80) window.scrollBy(0, -16);
  else if (e.clientY > window.innerHeight - 80) window.scrollBy(0, 16);
}
function dragEnd(e: PointerEvent, b: Block, i: number) {
  const d = drag.value;
  drag.value = null;
  if (!d) return;
  if (d.moved) move(d.from, d.to > d.from ? d.to - 1 : d.to);
  else openMenu(e.currentTarget as Element, i + 1, b.id);
}
function onHandleKey(e: KeyboardEvent, b: Block, i: number) {
  if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    move(i, i + (e.key === "ArrowUp" ? -1 : 1));
  } else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    openMenu(e.currentTarget as Element, i + 1, b.id);
  }
}
const onEscDrag = (e: KeyboardEvent) => {
  if (e.key === "Escape") drag.value = null;
};
onMounted(() => {
  document.addEventListener("pointerdown", onPressOutside, true);
  document.addEventListener("keydown", onEscDrag);
  window.addEventListener("scroll", closeMenu, true);
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onPressOutside, true);
  document.removeEventListener("keydown", onEscDrag);
  window.removeEventListener("scroll", closeMenu, true);
});
const valueOf = (e: Event) => (e.target as HTMLInputElement | HTMLTextAreaElement).value;
const rows = (text: string) => Math.min(18, Math.max(4, text.split("\n").reduce((n, l) => n + Math.ceil((l.length + 1) / 40), 1)));
</script>

<template lang="pug">
.blocks(ref="root" :class="{ 'is-dragging': drag?.moved }")
  section.block(
    v-for="(b, i) in blocks" :key="b.id" :aria-label="b.title || '未命名段落'"
    :class="{ 'is-editing': editing === b.id, 'is-moving': drag?.moved && drag.from === i, 'drop-before': drag?.moved && drag.to === i, 'drop-after': drag?.moved && drag.to === blocks.length && i === blocks.length - 1 }"
  )
    .block__gutter
      button.block__handle(type="button" :disabled="busy" aria-label="在下方插入區塊" title="在下方插入" @click="openMenu($event.currentTarget, i + 1)") ＋
      button.block__handle.block__drag(
        type="button" :disabled="busy" aria-label="移動區塊" aria-haspopup="menu" title="拖曳移動，點一下開選單（Alt＋↑↓ 也可移動）"
        @pointerdown="dragStart($event, i)" @pointermove="dragMove" @pointerup="dragEnd($event, b, i)" @pointercancel="drag = null" @keydown="onHandleKey($event, b, i)"
      ) ⠿
    button.block__remove(type="button" :disabled="busy" :aria-label="'移除' + (b.title || '未命名段落')" title="移除區塊" @click="remove(b)")
      svg(width="16" height="16" viewBox="0 0 24 24" aria-hidden="true")
        path(d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7")
    template(v-if="editing === b.id")
      input.block__title(:value="b.title" maxlength="60" aria-label="區塊標題" placeholder="小標（可留白）" :readonly="busy" @change="change(b.id, { title: valueOf($event).trim() })" @keydown.esc="editing = null")
      label.block__variant(v-if="variantsOf(b).length")
        | 寫法
        UiSelect(:model-value="matched(b)?.label ?? ''" label="寫法" :options="optionsOf(b)" :disabled="busy" @update:model-value="pickVariant(b, String($event))")
      textarea(:value="b.text" :rows="rows(b.text)" :aria-label="(b.title || '未命名段落') + '的內文'" placeholder="輸入文字，或在空行打「/」插入範本" :readonly="busy" @input="onInput($event, b, i)" @keydown="onKeydown")
    .block__view(v-else tabindex="0" role="button" :aria-label="'編輯' + (b.title || '未命名段落')" @click="edit(b.id)" @keydown.enter.prevent="edit(b.id)")
      h3(v-if="b.title") {{ b.title }}
      //- Markdown is rendered with raw HTML switched off (textHtml), so the report text cannot add markup.
      .block__body(v-if="b.text.trim()" v-html="textHtml(b.text)")
      p.muted.small(v-else) 空白區塊，點一下開始寫。
  button.blocks__add(type="button" :disabled="busy" aria-haspopup="menu" @click="openMenu($event.currentTarget, blocks.length)") ＋ 新增區塊
NDropdown(
  trigger="manual" placement="bottom-start" :show="!!menu" :x="menu?.x ?? 0" :y="menu?.y ?? 0" :options="menuOptions"
  @select="pick" @clickoutside="dismiss" @update:show="onMenuShow"
)
p.small.muted 點文字直接編輯；左側「＋」插入區塊，「⠿」拖曳移動，右上角垃圾桶移除。「・」開頭的行是清單，**兩個星號** 包起來是粗體。
</template>

<style scoped>
.blocks { display: flex; flex-direction: column; gap: 2px; margin-bottom: 10px; }
.block { position: relative; margin-left: 56px; border: 1px solid transparent; border-radius: 8px; padding: 6px 40px 6px 10px; }
.block:hover, .block:focus-within { border-color: var(--line); }
.block.is-editing { border-color: var(--accent); }
.block.is-moving { opacity: .4; }
.block.drop-before::before, .block.drop-after::after { content: ""; position: absolute; left: 0; right: 0; height: 3px; border-radius: 2px; background: var(--accent); }
.block.drop-before::before { top: -3px; }
.block.drop-after::after { bottom: -3px; }
.block__gutter { position: absolute; top: 4px; right: 100%; display: flex; padding-right: 4px; opacity: 0; }
.block:hover .block__gutter, .block:focus-within .block__gutter { opacity: 1; }
.block__remove { position: absolute; top: 4px; right: 4px; display: grid; place-items: center; width: 28px; height: 28px; min-height: 0; padding: 0; border: 0; background: none; color: var(--muted); opacity: 0; }
.block__remove svg { fill: none; stroke: currentColor; stroke-width: 1.8; }
.block__remove:hover { color: var(--danger); }
.block:hover .block__remove, .block:focus-within .block__remove, .block.is-editing .block__remove { opacity: 1; }
/* No hover to reveal them on a touch screen. */
@media (hover: none) { .block__gutter, .block__remove { opacity: 1; } }
.block__handle { display: grid; place-items: center; width: 26px; height: 28px; min-height: 0; padding: 0; border: 0; background: none; color: var(--muted); }
.block__drag { cursor: grab; touch-action: none; }
.is-dragging, .is-dragging .block__drag { cursor: grabbing; user-select: none; }
.block__view { cursor: text; }
.block__view h3 { font-size: 1.05rem; margin-bottom: 4px; }
.block__body { line-height: 1.6; overflow-wrap: anywhere; }
.block__body :deep(p) { margin: 0 0 6px; }
.block__body :deep(ul), .block__body :deep(ol) { margin: 0; padding-left: 1.3em; }
.block__title { width: 100%; font-weight: 600; }
.block__variant { display: flex; flex-direction: row; align-items: center; gap: 8px; margin-top: 8px; white-space: nowrap; max-width: 320px; }
textarea { display: block; margin-top: 8px; width: 100%; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; padding: 8px; resize: vertical; }
.blocks__add { align-self: flex-start; margin-left: 56px; border: 0; background: none; color: var(--muted); }
</style>
