// Manual colour theme: "system" follows the OS (prefers-color-scheme), "light"/"dark" force one.
// The choice lives in localStorage and as data-theme on <html>; style.css reads the attribute.
// index.html applies the stored value before the first paint (keep THEME_KEY there in step).
import { computed, ref } from "vue";

export type ThemeMode = "system" | "light" | "dark";

export const THEME_KEY = "theme";
export const THEME_MODES: readonly ThemeMode[] = ["system", "light", "dark"];
export const THEME_LABEL: Record<ThemeMode, string> = { system: "自動", light: "淺色", dark: "深色" };

export function parseTheme(raw: string | null): ThemeMode {
  return THEME_MODES.includes(raw as ThemeMode) ? (raw as ThemeMode) : "system";
}

export function nextTheme(mode: ThemeMode): ThemeMode {
  return THEME_MODES[(THEME_MODES.indexOf(mode) + 1) % THEME_MODES.length]!;
}

function read(): ThemeMode {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY));
  } catch {
    return "system"; // storage can be blocked
  }
}

function apply(mode: ThemeMode) {
  if (typeof document === "undefined") return; // unit tests run without a DOM
  if (mode === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
}

export const themeMode = ref<ThemeMode>(read());
apply(themeMode.value);

// CSS follows the same media query when data-theme is absent. Share the resolved
// value between the Naive UI provider and the appearance settings.
const scheme = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
const systemDark = ref(scheme?.matches ?? false);
function updateScheme(event: MediaQueryListEvent) {
  systemDark.value = event.matches;
}
scheme?.addEventListener("change", updateScheme);
import.meta.hot?.dispose(() => scheme?.removeEventListener("change", updateScheme));

export const isDark = computed(() => themeMode.value === "system" ? systemDark.value : themeMode.value === "dark");

export function cycleTheme() {
  setTheme(nextTheme(themeMode.value));
}

export function setTheme(mode: ThemeMode) {
  themeMode.value = mode;
  apply(themeMode.value);
  try {
    localStorage.setItem(THEME_KEY, themeMode.value);
  } catch {
    /* the choice just will not survive a reload */
  }
}
