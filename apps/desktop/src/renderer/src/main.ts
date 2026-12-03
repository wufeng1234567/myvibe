/** 桌面与浏览器通用挂载入口（非 Electron 环境自动补齐 Dev API 代理桥） */
import { createApp } from "vue";
import App from "./App.vue";
import "./styles.css";
import { ensureBrowserBridge } from "./utils/browserBridge.js";

ensureBrowserBridge();
createApp(App).mount("#app");
