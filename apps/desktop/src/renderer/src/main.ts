/** 桌面与浏览器通用挂载入口（支持 `?window=tray` 独立挂载托盘快捷小窗，非 Electron 环境自动补齐 Dev API 代理桥） */
import { createApp } from "vue";
import App from "./App.vue";
import TrayPopoverApp from "./components/tray/TrayPopoverApp.vue";
import "./styles.css";
import { ensureBrowserBridge } from "./utils/browserBridge.js";

ensureBrowserBridge();

const isTrayPopover =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("window") === "tray";

if (isTrayPopover && typeof document !== "undefined") {
  document.documentElement.classList.add("is-tray-popover");
}

createApp(isTrayPopover ? TrayPopoverApp : App).mount("#app");
