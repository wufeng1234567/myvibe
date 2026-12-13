/** 桌面与浏览器通用挂载入口（支持 `?window=tray` 托盘快捷小窗与 `?window=quick-note` 独立随手记小窗） */
import { createApp } from "vue";
import App from "./App.vue";
import QuickNoteApp from "./components/quick-note/QuickNoteApp.vue";
import TrayPopoverApp from "./components/tray/TrayPopoverApp.vue";
import "./styles.css";
import { ensureBrowserBridge } from "./utils/browserBridge.js";
import { initDesktopTheme } from "./utils/themeStore.js";

ensureBrowserBridge();
initDesktopTheme();

const windowMode =
  typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("window") : null;
const isTrayPopover = windowMode === "tray";
const isQuickNote = windowMode === "quick-note";

if (typeof document !== "undefined") {
  if (isTrayPopover) document.documentElement.classList.add("is-tray-popover");
  if (isQuickNote) document.documentElement.classList.add("is-quick-note-window");
}

const rootComponent = isTrayPopover ? TrayPopoverApp : isQuickNote ? QuickNoteApp : App;
createApp(rootComponent).mount("#app");
