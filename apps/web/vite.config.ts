import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath } from "node:url";
import { defineConfig, transformWithOxc } from "vite";
import type { Plugin } from "vite";

// A pug template is not inlined into the component's module in dev, so plugin-vue serves it as a separate
// `...&type=template&lang.js` module whose expressions keep their TypeScript syntax (`x as T`, `x!`). Vite only
// strips types from .ts ids, so run those modules through the TS transform ourselves.
function stripTypesInPugTemplates(): Plugin {
  return {
    name: "strip-types-in-pug-templates",
    enforce: "post",
    transform(code, id) {
      if (!id.includes("type=template") || !id.endsWith("lang.js")) return null;
      return transformWithOxc(code, id.replace(/lang\.js$/, "lang.ts"), { lang: "ts" });
    },
  };
}

// /api is proxied to the API on localhost. changeOrigin must stay false: the API rejects
// state-changing requests whose Origin host differs from the Host header (CSRF defence), and
// rewriting Host to 127.0.0.1:3000 would make every browser POST look cross-origin.
export default defineConfig({
  plugins: [
    // doctype html: pug otherwise renders bare attributes as v-else="v-else" and breaks Vue directives.
    vue({ template: { preprocessOptions: { doctype: "html" } } }),
    stripTypesInPugTemplates(),
    tailwindcss(),
  ],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    port: 5173,
    proxy: { "/api": { target: process.env.API_PROXY_TARGET ?? "http://127.0.0.1:3000", changeOrigin: false } },
  },
});
