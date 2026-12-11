import { describe, expect, it } from "vitest";
import { nextTheme, parseTheme } from "@/lib/theme";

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
