import type { MyVibeBridge } from "../../preload/index.js";

declare global {
  interface Window {
    myvibe: MyVibeBridge;
  }
}
