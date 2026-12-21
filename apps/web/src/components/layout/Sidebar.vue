<script setup lang="ts">
// The app's main navigation: which project you are in, and which task you are doing.
// Presentational only: App.vue owns the state and reacts to the events.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { DeploymentSummary, MeResponse, ProjectBatch } from "@/api";
import { ALL_BATCHES, CURATION_LABEL, batchTitle } from "@/lib/batches";
import { floatNextTo } from "@/lib/floating";
import { ROLE_LABEL } from "@/lib/format";

const batchOption = (b: ProjectBatch) =>
  `${batchTitle(b)}${b.curation === "IN_PROGRESS" ? "" : `（${CURATION_LABEL[b.curation]}）`}${b.untaggedEventCount ? ` · 待標 ${b.untaggedEventCount}` : ""}`;

export type PageKey =
  | "overview"
  | "dashboard"
  | "files"
  | "events"
  | "upload"
  | "inbox"
  | "trips"
  | "batches"
  | "search"
  | "stats"
  | "map"
  | "report"
  | "species"
  | "export"
  | "manage"
  | "members"
  | "projects"
  | "users"
  | "account"
  | "settings";

type ProjectRow = MeResponse["projects"][number];

const props = defineProps<{
  me: MeResponse;
  activeProject: ProjectRow | null;
  /** Deployments of the active project only. */
  deployments: DeploymentSummary[];
  deploymentId: string;
  /** Batches (SD cards) of the selected deployment, oldest first. */
  batches: ProjectBatch[];
  /** "" = all batches. */
  batchId: string;
  page: PageKey;
  collapsed: boolean;
  /** Mobile drawer state. */
  open: boolean;
  /** A closed phone drawer takes no keyboard focus. */
  inert?: boolean;
  hasDeployment: boolean;
  /** Inbox / web upload: project administrators on a server that runs them. */
  canInbox: boolean;
  canUpload: boolean;
  isAdmin: boolean;
  /** 製作報告: editors and above (the server also refuses anything but this machine). */
  canReport: boolean;
  /** Small numbers beside an item (e.g. events still to tag). */
  badges: Partial<Record<PageKey, number>>;
}>();
const emit = defineEmits<{
  go: [page: PageKey];
  "switch-project": [id: string];
  "select-deployment": [id: string];
  "select-batch": [id: string];
  toggle: [];
  close: [];
  logout: [];
  "exit-settings": [];
}>();

// Monochrome line icons (Lucide-style paths). They inherit currentColor, so the
// whole nav follows the theme instead of the emoji's own colours.
const ICONS: Record<string, string[]> = {
  home: ["M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"],
  dashboard: ["M3 3v18h18", "m19 9-5 5-4-4-3 3"],
  folder: ["M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  tag: ["M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z", "M7.5 7.5h.01"],
  inbox: ["M22 12h-6l-2 3h-4l-2-3H2", "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"],
  upload: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m17 8-5-5-5 5", "M12 3v12"],
  search: ["M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z", "m21 21-4.3-4.3"],
  stats: ["M3 3v18h18", "M18 17V9", "M13 17V5", "M8 17v-3"],
  report: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M8 13h8", "M8 17h5"],
  map: ["M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z", "M9 4v14", "M15 6v14"],
  leaf: ["M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10z", "M2 21c0-3 1.9-5.5 6-7"],
  camera: ["M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z", "M15 13a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"],
  users: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z", "M22 21v-2a4 4 0 0 0-3-3.9", "M16 3.1a4 4 0 0 1 0 7.8"],
  package: ["M21 8v8a2 2 0 0 1-1 1.7l-7 4a2 2 0 0 1-2 0l-7-4A2 2 0 0 1 3 16V8a2 2 0 0 1 1-1.7l7-4a2 2 0 0 1 2 0l7 4A2 2 0 0 1 21 8z", "m3.3 7 8.7 5 8.7-5", "M12 22V12"],
  calendar: ["M8 2v4", "M16 2v4", "M3 10h18", "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"],
  layers: ["m12 2 10 5-10 5L2 7z", "m2 17 10 5 10-5", "m2 12 10 5 10-5"],
  shield: ["M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"],
  settings: ["M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.3a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.2a2 2 0 0 1 1 1.7v.5a2 2 0 0 1-1 1.8l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.3a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.3a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.8v-.5a2 2 0 0 1 1-1.7l.2-.2a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.3a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2z", "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"],
  user: ["M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2", "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z"],
  logout: ["M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "m16 17 5-5-5-5", "M21 12H9"],
};

interface Item {
  key: PageKey;
  label: string;
  icon: string;
  show: boolean;
  /** Needs a deployment to be selected (the page shows that deployment's data). */
  needsDeployment?: boolean;
}
const groups = computed<Array<{ label: string; items: Item[] }>>(() => [
  {
    label: "總覽",
    items: [
      { key: "overview", label: "所有專案", icon: "home", show: true },
      { key: "dashboard", label: "專案儀表板", icon: "dashboard", show: !!props.activeProject },
    ],
  },
  {
    label: "工作",
    items: [
      { key: "trips", label: "回收管理", icon: "calendar", show: !!props.activeProject },
      { key: "batches", label: "批次整理", icon: "layers", show: !!props.activeProject },
      { key: "files", label: "檔案與時間", icon: "folder", show: true, needsDeployment: true },
      { key: "events", label: "標記事件", icon: "tag", show: true, needsDeployment: true },
      { key: "upload", label: "匯入", icon: "upload", show: props.canUpload, needsDeployment: true },
      { key: "inbox", label: "收件匣", icon: "inbox", show: props.canInbox && !!props.activeProject },
    ],
  },
  {
    label: "分析",
    items: [
      { key: "search", label: "搜尋全專案", icon: "search", show: true, needsDeployment: true },
      { key: "stats", label: "統計", icon: "stats", show: true, needsDeployment: true },
      { key: "map", label: "地圖", icon: "map", show: true, needsDeployment: true },
      { key: "report", label: "製作報告", icon: "report", show: props.canReport },
    ],
  },
]);

/** Pages that live under 設定: the one sidebar item stays lit while any of them is open. */
const SETTINGS_PAGES: PageKey[] = ["settings", "account", "species", "manage", "members", "export", "projects", "users"];
const inSettings = computed(() => SETTINGS_PAGES.includes(props.page));

// While a settings page is open the whole sidebar turns into the settings menu.
interface SettingsTab {
  key: PageKey;
  label: string;
  show: boolean;
}
const settingsGroups = computed<Array<{ label: string; hint?: string; tabs: SettingsTab[] }>>(() => [
  {
    label: "專案設定",
    hint: props.activeProject?.name,
    tabs: [
      { key: "species", label: "物種清單", show: !!props.activeProject },
      { key: "manage", label: "相機與布設", show: props.me.projects.length > 0 },
      { key: "members", label: "成員", show: props.isAdmin },
      { key: "export", label: "匯出", show: !!props.activeProject },
    ],
  },
  {
    label: "全域設定",
    tabs: [
      { key: "settings", label: "外觀", show: true },
      { key: "account", label: "帳號", show: true },
      { key: "projects", label: "專案管理", show: true },
      { key: "users", label: "使用者", show: props.me.user.isSuperuser },
    ],
  },
]);

function pick(item: { key: PageKey }) {
  emit("go", item.key);
  emit("close");
}

// ---- project switcher
const menuOpen = ref(false);
const switcherEl = ref<HTMLElement | null>(null);
const switcherBtn = ref<HTMLElement | null>(null);
const projectMenu = ref<HTMLElement | null>(null);
// the list is placed by Floating UI: under the button, or above it / narrower when the window has no room below
let stopFloat: (() => void) | null = null;
watch(projectMenu, (el) => {
  stopFloat?.();
  stopFloat = el && switcherBtn.value ? floatNextTo(switcherBtn.value, el, { placement: "bottom-start", onHidden: () => (menuOpen.value = false) }) : null;
});
onBeforeUnmount(() => stopFloat?.());
const initial = computed(() => (props.activeProject?.name.trim()[0] ?? "?").toUpperCase());

function choose(id: string) {
  menuOpen.value = false;
  if (id !== props.activeProject?.id) emit("switch-project", id);
  emit("close");
}
function onDocClick(e: MouseEvent) {
  if (menuOpen.value && switcherEl.value && !switcherEl.value.contains(e.target as Node)) menuOpen.value = false;
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && menuOpen.value) menuOpen.value = false;
}
onMounted(() => {
  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  document.removeEventListener("click", onDocClick);
  document.removeEventListener("keydown", onKey);
});
</script>

<template lang="pug">
  .backdrop(v-if="open" @click="emit('close')")
  aside.sidebar(:class="{ collapsed, open }" :inert="inert" aria-label="主導覽")
    .brand
      svg.logo(viewBox="0 0 24 24" aria-hidden="true")
        path(v-for="d in ICONS.camera" :key="d" :d="d")
      span.app-name(v-if="!collapsed") 自動相機
      button.toggle(
        v-if="!inSettings"
        type="button"
        :title="collapsed ? '展開側邊欄' : '收合側邊欄'"
        :aria-label="collapsed ? '展開側邊欄' : '收合側邊欄'"
        @click="emit('toggle')"
      ) {{ collapsed ? "»" : "«" }}
    nav.nav.settings(v-if="inSettings" aria-label="設定")
      button.item(type="button" @click="emit('exit-settings'); emit('close')")
        span.back(aria-hidden="true") ‹
        span.lbl 返回
      template(v-for="g in settingsGroups" :key="g.label")
        section.group(v-if="g.tabs.some((t) => t.show)" :aria-label="g.label")
          h2 {{ g.label }}{{ g.hint ? `：${g.hint}` : "" }}
          template(v-for="t in g.tabs" :key="t.key")
            button.item(
              v-if="t.show"
              type="button"
              :class="{ on: page === t.key }"
              :aria-current="page === t.key ? 'page' : undefined"
              @click="pick(t)"
            )
              span.lbl {{ t.label }}
    template(v-else)
      .switcher(ref="switcherEl")
        button.sw-btn(
          ref="switcherBtn"
          type="button"
          aria-haspopup="listbox"
          :aria-expanded="menuOpen"
          :title="activeProject ? `目前專案：${activeProject.name}（點一下切換）` : '尚無專案'"
          @click="menuOpen = !menuOpen"
        )
          span.avatar(aria-hidden="true") {{ initial }}
          span.sw-text(v-if="!collapsed")
            span.sw-label 目前專案
            span.sw-name {{ activeProject?.name ?? "尚無專案" }}
          span.chev(v-if="!collapsed" aria-hidden="true") ▾
        ul.menu(v-if="menuOpen" ref="projectMenu" role="listbox" aria-label="切換專案")
          li(v-for="p in me.projects" :key="p.id" role="none")
            button(
              type="button"
              role="option"
              :aria-selected="p.id === activeProject?.id"
              :class="{ on: p.id === activeProject?.id }"
              @click="choose(p.id)"
            )
              span.mark(aria-hidden="true") {{ p.id === activeProject?.id ? "✓" : "" }}
              span.p-name {{ p.name }}
              span.p-role {{ ROLE_LABEL[p.role] }}
          li.none.muted(v-if="!me.projects.length") 你還不屬於任何專案
          li.sep(role="separator")
          li(role="none")
            button(
              type="button"
              @click=`
                  menuOpen = false;
                  emit('go', 'projects');
                  emit('close');
                `
            )
              span.mark(aria-hidden="true")
              |  管理所有專案…
      label.dep(v-if="!collapsed && deployments.length")
        span.sw-label 布設
        select(
          :value="deploymentId"
          @change="emit('select-deployment', ($event.target as HTMLSelectElement).value)"
        )
          option(v-for="d in deployments" :key="d.id" :value="d.id") {{ d.cameraName }}{{ d.locationName ? ` · ${d.locationName}` : "" }}（{{ d.mediaCount }}）
      label.dep(v-if="!collapsed && batches.length")
        span.sw-label 批次（SD 卡）
        select(
          :value="batchId"
          aria-label="批次"
          @change="emit('select-batch', ($event.target as HTMLSelectElement).value)"
        )
          option(:value="ALL_BATCHES") 全部批次（{{ batches.length }}）
          option(v-for="b in batches" :key="b.id" :value="b.id") {{ batchOption(b) }}
      nav.nav
        template(v-for="g in groups" :key="g.label")
          section.group(v-if="g.items.some((i) => i.show)" :aria-label="g.label")
            h2(v-if="!collapsed") {{ g.label }}
            hr(v-else)
            template(v-for="it in g.items" :key="it.key")
              button.item(
                v-if="it.show"
                type="button"
                :class="{ on: page === it.key }"
                :aria-current="page === it.key ? 'page' : undefined"
                :disabled="!!it.needsDeployment && !hasDeployment"
                :title="collapsed ? it.label : !hasDeployment && it.needsDeployment ? '這個專案還沒有布設' : ''"
                @click="pick(it)"
              )
                svg.ico(viewBox="0 0 24 24" aria-hidden="true")
                  path(v-for="d in ICONS[it.icon]" :key="d" :d="d")
                span.lbl(v-if="!collapsed") {{ it.label }}
                span.count(v-if="badges[it.key]" :class="{ dot: collapsed }") {{ collapsed ? "" : badges[it.key] }}
      .foot
        button.item(
          type="button"
          :class="{ on: inSettings }"
          :aria-current="inSettings ? 'page' : undefined"
          :title="collapsed ? '設定' : me.user.email"
          @click="pick({ key: 'settings' })"
        )
          svg.ico(viewBox="0 0 24 24" aria-hidden="true")
            path(v-for="d in ICONS.settings" :key="d" :d="d")
          span.lbl.who(v-if="!collapsed")
            | 設定
            span.role {{ me.user.name ?? me.user.email }}{{ activeProject ? ` · ${ROLE_LABEL[activeProject.role]}` : "" }}
        button.item(type="button" :title="collapsed ? '登出' : ''" @click="emit('logout')")
          svg.ico(viewBox="0 0 24 24" aria-hidden="true")
            path(v-for="d in ICONS.logout" :key="d" :d="d")
          span.lbl(v-if="!collapsed") 登出
</template>

<style scoped>
.sidebar {
  position: sticky;
  top: 0;
  flex: none;
  width: 236px;
  height: 100vh;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 10px;
  background: var(--surface);
  border-right: 1px solid var(--line);
  z-index: var(--z-nav);
}
.sidebar.collapsed {
  width: 64px;
  align-items: stretch;
}
.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  padding: 0 4px;
}
.sidebar.collapsed .brand {
  flex-direction: column;
  gap: 6px;
}
.logo,
.ico {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.logo {
  flex: none;
  width: 22px;
  height: 22px;
  color: var(--accent);
}
.app-name {
  flex: 1;
  font-weight: 700;
}
.toggle {
  padding: 2px 8px;
  line-height: 1.2;
  color: var(--muted);
}

/* ---- project switcher */
.switcher {
  position: relative;
}
.sw-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px;
  text-align: left;
  background: var(--ok-bg);
  border-color: transparent;
}
.sw-btn:hover:not(:disabled),
.sw-btn[aria-expanded="true"] {
  border-color: var(--accent);
}
.avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--accent);
  color: var(--accent-text);
  font-weight: 700;
}
.sidebar.collapsed .sw-btn {
  padding: 6px;
  justify-content: center;
}
.sw-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.sw-label {
  font-size: 0.7rem;
  color: var(--muted);
  letter-spacing: 0.04em;
}
.sw-name {
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chev {
  color: var(--muted);
}
.menu {
  position: fixed;
  top: 0;
  left: 0;
  min-width: 260px;
  max-width: 340px;
  max-height: min(60vh, var(--float-max-h, 60vh));
  overflow-y: auto;
  margin: 0;
  padding: 6px;
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
  z-index: var(--z-menu);
}
.menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: none;
  background: none;
  text-align: left;
  padding: 7px 8px;
}
.menu button:hover,
.menu button.on {
  background: var(--ok-bg);
}
.mark {
  flex: none;
  width: 1em;
  color: var(--accent);
}
.p-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.p-role {
  font-size: 0.75rem;
  color: var(--muted);
}
.sep {
  height: 1px;
  margin: 6px 0;
  background: var(--line);
}
.none {
  padding: 8px;
  font-size: 0.9rem;
}

.dep {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0 2px;
}
.dep select {
  width: 100%;
  min-width: 0;
}

/* ---- navigation */
.nav {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.group h2 {
  margin: 10px 8px 2px;
  font-size: 0.7rem;
  font-weight: 600;
  color: var(--muted);
  letter-spacing: 0.06em;
}
.back {
  flex: none;
  width: 18px;
  text-align: center;
  font-size: 1.2rem;
  line-height: 1;
  color: var(--muted);
}
.group hr {
  width: 60%;
  margin: 6px auto;
  border: none;
  border-top: 1px solid var(--line);
}
.item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 7px 10px;
  border: none;
  background: none;
  text-align: left;
  border-radius: 8px;
  position: relative;
}
.sidebar.collapsed .item {
  justify-content: center;
  padding: 8px 0;
}
.item:hover:not(:disabled) {
  background: var(--bg);
}
.item.on {
  background: var(--ok-bg);
  color: var(--accent);
  font-weight: 600;
}
.ico {
  flex: none;
  width: 18px;
  height: 18px;
  color: var(--muted);
}
.item:hover:not(:disabled) .ico,
.item.on .ico {
  color: var(--accent);
}
.lbl {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.count {
  flex: none;
  min-width: 1.6em;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--suspect-bg);
  color: var(--suspect);
  font-size: 0.75rem;
  font-weight: 700;
  text-align: center;
}
.count.dot {
  position: absolute;
  top: 6px;
  right: 12px;
  min-width: 0;
  width: 8px;
  height: 8px;
  padding: 0;
  background: var(--suspect);
}
.foot {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
}
.who {
  display: flex;
  flex-direction: column;
  font-size: 0.85rem;
}
.role {
  font-size: 0.7rem;
  color: var(--corrected);
  font-weight: 600;
}
.backdrop {
  display: none;
}

/* ---- narrow screens: the sidebar becomes a drawer opened from the page header */
@media (max-width: 900px) {
  .sidebar,
  .sidebar.collapsed {
    position: fixed;
    left: 0;
    top: 0;
    width: 260px;
    transform: translateX(-102%);
    transition: transform 0.18s ease;
    box-shadow: 0 0 24px rgb(0 0 0 / 0.25);
  }
  .sidebar.open {
    transform: none;
  }
  .toggle {
    display: none;
  }
  .backdrop {
    display: block;
    position: fixed;
    inset: 0;
    background: rgb(0 0 0 / 0.35);
    z-index: var(--z-nav-backdrop);
  }
}
</style>
