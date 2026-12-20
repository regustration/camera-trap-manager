import { defineConfig } from "vite";

// Fixed file names: the deploy script copies index.html, viewer.js, viewer.css and config.json into the pCloud public folder.
export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    cssCodeSplit: false,
    rollupOptions: {
      output: { entryFileNames: "viewer.js", chunkFileNames: "viewer-[name].js", assetFileNames: "viewer[extname]" },
    },
  },
});
