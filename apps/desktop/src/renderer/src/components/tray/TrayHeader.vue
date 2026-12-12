<template>
  <header class="tray-head">
    <div class="tray-seg" role="tablist">
      <button
        v-for="seg in SEGMENTS"
        :key="seg.mode"
        type="button"
        role="tab"
        class="tray-seg-btn"
        :class="{ 'is-on': mode === seg.mode }"
        :aria-selected="mode === seg.mode"
        data-tip="Tab 切换"
        @click="emit('setMode', seg.mode)"
      >
        <LineIcon :name="seg.icon" :size="13" />
        <span>{{ seg.label }}</span>
      </button>
    </div>

    <nav class="tray-nav">
      <button
        v-for="nav in NAV_ITEMS"
        :key="nav.tab"
        type="button"
        class="tray-nav-btn"
        :data-tip="nav.label"
        @click="emit('open', { tab: nav.tab })"
      >
        <LineIcon :name="nav.icon" :size="15" />
      </button>
      <span class="tray-nav-sep" />
      <button type="button" class="tray-nav-btn" data-tip="打开主窗口" @click="emit('open', undefined)">
        <LineIcon name="app-window" :size="15" />
      </button>
    </nav>
  </header>
</template>

<script setup lang="ts">
/** 托盘小窗顶栏：左侧「搜索 / 速记」分段切换，右侧主窗口各页面直达 */
import type { TrayOpenMainPayload } from "../../../../shared/ipcContract.js";
import LineIcon from "../icons/LineIcon.vue";
import type { LineIconName } from "../../utils/i18nLabels.js";
import type { TrayMode } from "./trayModel.js";

type NavTab = NonNullable<TrayOpenMainPayload["tab"]>;

const SEGMENTS: Array<{ mode: TrayMode; icon: LineIconName; label: string }> = [
  { mode: "search", icon: "search", label: "搜索" },
  { mode: "capture", icon: "edit", label: "速记" }
];

const NAV_ITEMS: Array<{ tab: NavTab; icon: LineIconName; label: string }> = [
  { tab: "vault", icon: "folder", label: "文件台" },
  { tab: "notes", icon: "book", label: "笔记" },
  { tab: "bricks", icon: "blocks", label: "积木" },
  { tab: "persona", icon: "user", label: "开发画像" }
];

defineProps<{ mode: TrayMode }>();

const emit = defineEmits<{
  (e: "setMode", mode: TrayMode): void;
  (e: "open", payload: TrayOpenMainPayload | undefined): void;
}>();
</script>

<style scoped>
.tray-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 48px;
  padding: 0 10px 0 12px;
  border-bottom: 1px solid #e4e7ec;
  background: #f7f7f8;
}

.tray-seg {
  display: inline-flex;
  padding: 2px;
  border: 1px solid #e4e7ec;
  border-radius: 8px;
  background: #ffffff;
}

.tray-seg-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 11px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #6b7280;
  font: inherit;
  font-size: 12.5px;
  white-space: nowrap;
  cursor: pointer;
}

.tray-seg-btn:hover:not(.is-on) {
  color: #161d29;
}

.tray-seg-btn.is-on {
  background: #161d29;
  color: #ffffff;
  font-weight: 500;
}

.tray-nav {
  display: inline-flex;
  align-items: center;
  gap: 1px;
}

.tray-nav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #585e6a;
  cursor: pointer;
}

.tray-nav-btn:hover {
  background: #eceef1;
  color: #161d29;
}

.tray-nav-sep {
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: #e4e7ec;
}
</style>
