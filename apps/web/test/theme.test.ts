import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTheme, parseTheme } from "@/lib/theme";
import { createUiTheme } from "@/lib/uiTheme";

describe("theme", () => {
  it("falls back to system for anything unknown", () => {
    expect(parseTheme(null)).toBe("system");
    expect(parseTheme("blue")).toBe("system");
    expect(parseTheme("dark")).toBe("dark");
  });
  it("cycles system -> light -> dark -> system", () => {
    expect(nextTheme("system")).toBe("light");
    expect(nextTheme("light")).toBe("dark");
    expect(nextTheme("dark")).toBe("system");
  });
});

describe("shared UI theme", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each([
    [false, "#21694e", "#f5f6f1"],
    [true, "#79d2ad", "#111915"],
  ] as const)("keeps P7 colours and control sizes in sync (dark=%s)", (dark, primary, canvas) => {
    const { css, overrides } = createUiTheme(dark);
    expect(css["--ui-canvas"]).toBe(canvas);
    expect(css["--ui-primary"]).toBe(primary);
    expect(overrides.common.primaryColor).toBe(primary);
    expect(overrides.Radio.buttonColorActive).toBe(css["--ui-accent"]);
    expect(css["--ui-control-h"]).toBe("40px");
    expect(overrides.common.heightMedium).toBe(css["--ui-control-h"]);
    expect(overrides.Card.borderRadius).toBe("16px");
  });

  it("restores manual preferences and follows live OS changes only in automatic mode", async () => {
    const dataset: { theme?: string } = {};
    const storage = { getItem: () => "light", setItem: vi.fn() };
    let change!: (event: { matches: boolean }) => void;
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: (_type: string, fn: typeof change) => { change = fn; },
    }));
    vi.stubGlobal("document", { documentElement: { dataset } });
    vi.stubGlobal("localStorage", storage);
    vi.resetModules();
    const { isDark, setTheme } = await import("@/lib/theme");
    expect(dataset.theme).toBe("light");
    expect(isDark.value).toBe(false);
    setTheme("system");
    expect(dataset.theme).toBeUndefined();
    expect(isDark.value).toBe(true);
    change({ matches: false });
    expect(isDark.value).toBe(false);
    setTheme("dark");
    change({ matches: true });
    change({ matches: false });
    expect(isDark.value).toBe(true);
    expect(dataset.theme).toBe("dark");
    expect(storage.setItem).toHaveBeenLastCalledWith("theme", "dark");
    setTheme("system");
    expect(isDark.value).toBe(false);
  });
});

describe("style.css dark palette", () => {
  it("lists the same values for the OS-dark block and the forced-dark block", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    const vars = (block: string) => [...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => `${m[1]}:${m[2]!.trim()}`);
    const os = css.match(/prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{([^}]*)\}/)?.[1] ?? "";
    const forced = css.match(/:root\[data-theme="dark"\] \{([^}]*--bg[^}]*)\}/)?.[1] ?? "";
    expect(vars(os).length).toBeGreaterThan(10);
    expect(vars(forced)).toEqual(vars(os));
  });
});
