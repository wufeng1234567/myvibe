import vue from "@vitejs/plugin-vue";
import { defineConfig } from "electron-vite";
import path from "node:path";
import { myvibeDevApiPlugin } from "./src/shared/devApiPlugin.js";

const MAIN_EXTERNAL = [/^node:/, "electron", "electron-updater", "@myvibe/core", "mammoth", "unpdf", "htmlparser2", "domutils", "zod", "typescript"];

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
    server: {
      host: "127.0.0.1",
      port: 5173
    },
    resolve: {
      alias: {
        "@renderer": path.resolve("src/renderer/src")
      }
    },
    plugins: [vue(), myvibeDevApiPlugin()]
  }
});
