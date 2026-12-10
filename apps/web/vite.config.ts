import vue from "@vitejs/plugin-vue";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// /api is proxied to the API on localhost. changeOrigin must stay false: the API rejects
// state-changing requests whose Origin host differs from the Host header (CSRF defence), and
// rewriting Host to 127.0.0.1:3000 would make every browser POST look cross-origin.
export default defineConfig({
  // doctype html: pug otherwise renders bare attributes as v-else="v-else" and breaks Vue directives.
  plugins: [vue({ template: { preprocessOptions: { doctype: "html" } } })],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    port: 5173,
    proxy: { "/api": { target: "http://127.0.0.1:3000", changeOrigin: false } },
  },
});
