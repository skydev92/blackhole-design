import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

const shared = { "@shared": resolve("src/shared") };

export default defineConfig({
  main: {
    resolve: { alias: shared },
    build: { license: { fileName: "licenses.md" }, rollupOptions: { input: resolve("src/main/index.ts") } },
  },
  preload: {
    resolve: { alias: shared },
    build: {
      rollupOptions: {
        input: { shell: resolve("src/preload/shell.ts"), editor: resolve("src/preload/editor.ts") },
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    root: resolve("src/renderer"),
    resolve: { alias: { ...shared, "@": resolve("src/renderer") } },
    plugins: [react(), tailwindcss()],
    build: { license: { fileName: "licenses.md" }, rollupOptions: { input: resolve("src/renderer/index.html") } },
  },
});
