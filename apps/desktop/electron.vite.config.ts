import vue from "@vitejs/plugin-vue";
import { defineConfig } from "electron-vite";
import path from "node:path";
import { myvibeDevApiPlugin } from "./src/shared/devApiPlugin.js";

const MAIN_EXTERNAL = [/^node:/, "electron", "electron-updater", "@myvibe/core", "mammoth", "unpdf", "htmlparser2", "domutils", "zod", "typescript"];

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // 以引导入口先行启用 V8 编译缓存，再动态加载主进程业务入口，产物仍为 out/main/index.js
        input: { index: path.resolve(__dirname, "src/main/bootstrap.ts") },
        output: {
          // 防止动态分包落入 chunks/ 子目录导致 mainDir 相对路径偏移（../preload、../renderer）
          chunkFileNames: "[name]-[hash].js"
        },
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
