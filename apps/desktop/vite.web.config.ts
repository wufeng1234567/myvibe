/**
 * 浏览器实时调试专用 Vite 配置（`pnpm dev:web`）：
 * 仅启动纯前端渲染与 `/__myvibe_api/*` 本地桥接中间件，不拉起 Electron 窗口，
 * 便于在 Chrome/Edge 开发者工具中调试多视口响应式布局与视觉样式。
 */
import vue from "@vitejs/plugin-vue";
import path from "node:path";
import { defineConfig } from "vite";
import { myvibeDevApiPlugin } from "./src/shared/devApiPlugin.js";

export default defineConfig({
  root: path.resolve("src/renderer"),
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: false
  },
  resolve: {
    alias: {
      "@renderer": path.resolve("src/renderer/src")
    }
  },
  plugins: [vue(), myvibeDevApiPlugin()]
});
