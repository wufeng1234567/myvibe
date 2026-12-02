import vue from "@vitejs/plugin-vue";
import { defineConfig } from "electron-vite";
import path from "node:path";

const MAIN_EXTERNAL = [/^node:/, "electron", "@myvibe/core", "mammoth", "unpdf", "htmlparser2", "domutils", "zod"];

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        external: MAIN_EXTERNAL
      }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        external: [/^node:/, "electron"]
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        "@renderer": path.resolve("src/renderer/src")
      }
    },
    plugins: [vue()]
  }
});
