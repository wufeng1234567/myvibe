<template>
  <div
    v-if="visible && items.length > 0"
    class="practice-comp-popup"
    data-testid="practice-completion-popup"
    role="listbox"
    aria-label="代码快捷补全"
    :style="{ top: `${top}px`, left: `${left}px` }"
  >
    <button
      v-for="(item, idx) in items"
      :key="item.id"
      type="button"
      role="option"
      class="practice-comp-row"
      :class="{ 'is-active': idx === activeIndex }"
      :aria-selected="idx === activeIndex"
      @mousedown.prevent="emit('select', idx)"
      @mousemove="emit('hover', idx)"
    >
      <span class="practice-comp-badge" :class="`is-${item.kind}`">{{ KIND_BADGE[item.kind] }}</span>
      <span class="practice-comp-label">{{ item.label }}</span>
      <span class="practice-comp-detail">{{ item.detail }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
/**
 * 零 AI 零延迟本地代码补全浮层：
 * - 使用 `@mousedown.prevent` 防止鼠标点选时触发编辑框失焦中断插入
 * - 极简单行条目展示类型徽标、触发词与效果摘要（Tab / Enter 确认，↑ / ↓ 切换，Esc 关闭）
 */
import type { CompletionItem, CompletionKind } from "../../utils/codeCompletionEngine.js";

const KIND_BADGE: Record<CompletionKind, string> = {
  snippet: "片段",
  variable: "变量",
  function: "函数",
  param: "参数",
  type: "类型",
  property: "属性",
  method: "方法",
  keyword: "内置"
};

defineProps<{
  visible: boolean;
  items: readonly CompletionItem[];
  activeIndex: number;
  top: number;
  left: number;
}>();

const emit = defineEmits<{
  (e: "select", index: number): void;
  (e: "hover", index: number): void;
}>();
</script>

<style scoped>
.practice-comp-popup {
  position: absolute;
  z-index: 24;
  width: 272px;
  max-width: calc(100% - 12px);
  max-height: 236px;
  overflow-y: auto;
  padding: 4px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: var(--bg-canvas);
  box-shadow: 0 10px 26px rgba(18, 23, 33, 0.14);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.practice-comp-row {
  width: 100%;
  height: 27px;
  padding: 0 7px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-1);
  font-family: inherit;
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 7px;
  text-align: left;
  cursor: pointer;
}
.practice-comp-row:hover {
  background: var(--bg-hover);
}
.practice-comp-row.is-active {
  background: var(--btn-ink);
  color: #ffffff;
}
.practice-comp-badge {
  flex: none;
  font-size: 10px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--bg-sidebar);
  color: var(--text-2);
  border: 1px solid var(--border);
}
.practice-comp-badge.is-snippet {
  background: #eff6ff;
  color: #1d4ed8;
  border-color: #bfdbfe;
}
.practice-comp-badge.is-variable,
.practice-comp-badge.is-param {
  background: #f0fdf4;
  color: #15803d;
  border-color: #bbf7d0;
}
.practice-comp-badge.is-function,
.practice-comp-badge.is-method {
  background: #f5f3ff;
  color: #6d28d9;
  border-color: #ddd6fe;
}
.practice-comp-row.is-active .practice-comp-badge {
  background: rgba(255, 255, 255, 0.18);
  color: #ffffff;
  border-color: rgba(255, 255, 255, 0.28);
}
.practice-comp-label {
  flex: none;
  font-family: Consolas, "Cascadia Code", monospace;
  font-size: 12px;
  font-weight: 600;
}
.practice-comp-detail {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--text-3);
  text-align: right;
}
.practice-comp-row.is-active .practice-comp-detail {
  color: rgba(255, 255, 255, 0.82);
}
</style>
