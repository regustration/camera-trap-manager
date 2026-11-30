import { describe, expect, it } from "vitest";
import { ALL_FEATURES, assertPublicModeSafe, importFeatures, isPublicMode, publicModeProblems } from "../src/features.ts";

const env = (o: Record<string, string>): NodeJS.ProcessEnv => o;

describe("importFeatures", () => {
  it("the inbox is on only when INBOX_DIR is set (blank counts as unset)", () => {
    expect(importFeatures(env({})).inbox).toBe(false);
    expect(importFeatures(env({ INBOX_DIR: "" })).inbox).toBe(false);
    expect(importFeatures(env({ INBOX_DIR: "   " })).inbox).toBe(false);
    expect(importFeatures(env({ INBOX_DIR: "P:\\inbox" })).inbox).toBe(true);
  });

  it("web upload is on unless UPLOAD_ENABLED says no", () => {
    expect(importFeatures(env({})).upload).toBe(true);
    for (const off of ["false", "FALSE", "0", "off", "No", " false "]) {
      expect(importFeatures(env({ UPLOAD_ENABLED: off })).upload, off).toBe(false);
    }
    expect(importFeatures(env({ UPLOAD_ENABLED: "true" })).upload).toBe(true);
  });

  it("an app built without options runs everything (what tests and unconfigured setups get)", () => {
    expect(ALL_FEATURES).toEqual({ inbox: true, upload: true });
  });
});

describe("PUBLIC_MODE guard", () => {
  it("is only in effect when PUBLIC_MODE is true", () => {
    expect(isPublicMode(env({}))).toBe(false);
    expect(isPublicMode(env({ PUBLIC_MODE: "false" }))).toBe(false);
    expect(isPublicMode(env({ PUBLIC_MODE: "TRUE" }))).toBe(true);
  });

  it("outside public mode nothing is refused, whatever is configured", () => {
    expect(publicModeProblems("api", env({ INBOX_DIR: "x" }))).toEqual([]);
    expect(() => assertPublicModeSafe("worker", env({ INBOX_DIR: "x" }))).not.toThrow();
  });

  it("public mode with the inbox configured is refused, for the API and the worker", () => {
    const e = env({ PUBLIC_MODE: "true", INBOX_DIR: "P:\\inbox", UPLOAD_ENABLED: "false" });
    expect(publicModeProblems("api", e)).toHaveLength(1);
    expect(() => assertPublicModeSafe("api", e)).toThrow(/INBOX_DIR/);
    expect(() => assertPublicModeSafe("worker", e)).toThrow(/INBOX_DIR/);
  });

  it("public mode with web upload left on is refused for the API only (the worker has no upload)", () => {
    const e = env({ PUBLIC_MODE: "true" });
    expect(() => assertPublicModeSafe("api", e)).toThrow(/UPLOAD_ENABLED=false/);
    expect(() => assertPublicModeSafe("worker", e)).not.toThrow();
  });

  it("lists every problem at once", () => {
    const e = env({ PUBLIC_MODE: "true", INBOX_DIR: "x" });
    expect(publicModeProblems("api", e)).toHaveLength(2);
  });

  it("public mode with both features off starts normally", () => {
    const e = env({ PUBLIC_MODE: "true", UPLOAD_ENABLED: "false" });
    expect(publicModeProblems("api", e)).toEqual([]);
    expect(() => assertPublicModeSafe("api", e)).not.toThrow();
    expect(() => assertPublicModeSafe("worker", e)).not.toThrow();
  });
});
