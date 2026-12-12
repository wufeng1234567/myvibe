<template>
  <div ref="anchorRef" class="dir-popover-anchor">
    <!-- 触发按钮由父组件通过默认插槽提供 -->
    <slot />

    <div v-if="open" class="dir-popover" :class="direction === 'up' ? 'dir-popover-up' : 'dir-popover-down'">
      <div class="dir-pop-list">
        <div class="dir-pop-head">{{ heading }}</div>
        <div v-if="loading && candidates.length === 0" class="dir-pop-empty">正在扫描候选目录…</div>
        <template v-else-if="candidates.length > 0">
          <button
            v-for="repo in candidates"
            :key="repo.path"
            type="button"
            class="dir-pop-item"
            :title="repo.path"
            @click="emit('select', repo.path)"
          >
            <LineIcon name="folder" :size="13" />
            <span class="dir-pop-name">{{ repo.name }}</span>
            <span class="dir-pop-path">{{ repo.path }}</span>
            <span v-if="isWatched(repo.path)" class="dir-watched-pill">已监听</span>
          </button>
        </template>
        <div v-else class="dir-pop-empty">未发现候选项目目录</div>
      </div>
      <div class="dir-pop-foot">
        <button type="button" class="dir-pop-other" @click="emit('pick-other')">选择其他文件夹…</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 候选目录 Popover：包裹触发按钮（默认插槽）并在其下/上方展开本机候选目录列表。
 * - 展开状态由父组件持有（`open`），本组件仅负责渲染与「点击外部关闭」。
 * - 点击外部监听通过 useActiveDomListeners 绑定，KeepAlive 后台页不会响应。
 */
import type { DiscoveredGitRepo } from "@myvibe/core";
import { ref } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import LineIcon from "../icons/LineIcon.vue";

const props = withDefaults(
  defineProps<{
    open: boolean;
    heading: string;
    candidates: DiscoveredGitRepo[];
    loading: boolean;
    isWatched: (dirPath: string) => boolean;
    direction?: "down" | "up";
  }>(),
  { direction: "down" }
);

const emit = defineEmits<{
  (e: "select", dirPath: string): void;
  (e: "pick-other"): void;
  (e: "close"): void;
}>();

const anchorRef = ref<HTMLElement | null>(null);

function handleOutsideMouseDown(e: MouseEvent) {
  if (!props.open) return;
  const wrap = anchorRef.value;
  if (wrap && !wrap.contains(e.target as Node)) emit("close");
}

useActiveDomListeners(() => {
  document.addEventListener("mousedown", handleOutsideMouseDown, true);
  return () => document.removeEventListener("mousedown", handleOutsideMouseDown, true);
});
</script>

<style scoped>
.dir-popover-anchor {
  position: relative;
  display: flex;
  width: 100%;
  min-width: 0;
}

.dir-popover-anchor > :slotted(.btn) {
  width: 100%;
  justify-content: center;
}

.dir-popover {
  position: absolute;
  left: 0;
  z-index: 65;
  width: 320px;
  max-width: min(360px, 85vw);
  border: none;
  border-radius: 10px;
  background: var(--bg-canvas);
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14), 0 0 0 1px rgba(15, 23, 42, 0.06);
  overflow: hidden;
}

.dir-popover-down {
  top: calc(100% + 6px);
}

.dir-popover-up {
  left: auto;
  right: 0;
  bottom: calc(100% + 6px);
}

.dir-pop-list {
  max-height: 220px;
  overflow-y: auto;
  padding: 0 4px 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dir-pop-list::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}

.dir-pop-list::-webkit-scrollbar-track {
  background: transparent;
}

.dir-pop-list::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.dir-pop-list:hover::-webkit-scrollbar-thumb {
  background: rgba(22, 29, 41, 0.16);
}

.dir-pop-list::-webkit-scrollbar-thumb:hover {
  background: rgba(22, 29, 41, 0.28);
}

.dir-pop-head {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--bg-canvas);
  margin: 0 -4px 4px;
  padding: 8px 11px 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-3);
  border-bottom: 1px solid var(--border);
}

.dir-pop-item {
  width: 100%;
  border: none;
  background: transparent;
  padding: 7px 9px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  color: var(--text-1);
  text-align: left;
  font-family: inherit;
  transition: background 0.12s ease;
}

.dir-pop-item:hover {
  background: var(--bg-hover);
}

.dir-pop-name {
  font-size: 12.5px;
  font-weight: 600;
  flex: none;
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dir-pop-path {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dir-watched-pill {
  flex: none;
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ok-bg);
  border: 1px solid var(--ok-border);
  color: var(--ok-text);
}

.dir-pop-empty {
  padding: 14px 10px;
  font-size: 12px;
  color: var(--text-3);
  text-align: center;
}

.dir-pop-foot {
  border-top: 1px solid var(--border);
  padding: 4px;
  background: var(--bg-canvas);
}

.dir-pop-other {
  width: 100%;
  border: none;
  background: transparent;
  padding: 7px 9px;
  border-radius: 7px;
  text-align: left;
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  color: var(--text-2);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.dir-pop-other:hover {
  background: var(--bg-hover);
  color: var(--text-1);
}

@media (max-width: 820px) {
  .dir-popover {
    width: 280px;
  }
  .dir-popover-up {
    left: 0;
    right: auto;
  }
}
</style>
