<template>
  <div ref="scrollEl" class="tray-list tray-scroll" role="listbox" :aria-activedescendant="activeKey || undefined">
    <section v-for="group in groups" :key="group.id" class="tray-group">
      <header v-if="group.label" class="tray-group-head">
        <span>{{ group.label }}</span>
        <span v-if="group.id === 'pinned'" class="tray-group-icon"><LineIcon name="pin" :size="11" /></span>
      </header>
      <div
        v-for="item in group.items"
        :id="item.key"
        :key="item.key"
        :data-key="item.key"
        class="tray-row"
        :class="{ 'is-active': item.key === activeKey, 'is-action': item.kind === 'action', 'has-snippet': !!item.snippet }"
        role="option"
        :aria-selected="item.key === activeKey"
        @mousemove="emit('hover', item.key)"
        @click="emit('activate', item, $event.shiftKey)"
      >
        <span class="tray-row-icon" :class="`kind-${item.kind}`">
          <LineIcon :name="item.icon" :size="15" />
        </span>
        <span class="tray-row-text">
          <span v-if="item.kind === 'action'" class="tray-row-title">
            {{ item.title }}<span v-if="query" class="tray-row-query">「{{ query }}」</span>
          </span>
          <span v-else class="tray-row-title" v-html="highlight(item.title)" />
          <span v-if="item.snippet" class="tray-row-snippet" v-html="highlight(item.snippet)" />
          <span v-else-if="item.meta" class="tray-row-meta">{{ item.meta }}</span>
        </span>
        <span class="tray-row-tail" @click.stop>
          <template v-if="item.kind === 'file'">
            <button
              type="button"
              class="tray-icon-btn"
              :class="{ 'is-on': item.pinned }"
              :data-tip="item.pinned ? '取消置顶' : '置顶'"
              @click="emit('togglePin', item)"
            >
              <LineIcon name="pin" :size="13" />
            </button>
            <button type="button" class="tray-icon-btn" data-tip="打开所在文件夹" @click="emit('reveal', item)">
              <LineIcon name="folder-open" :size="13" />
            </button>
          </template>
          <button
            v-if="item.kind !== 'action'"
            type="button"
            class="tray-icon-btn"
            data-tip="在主窗口查看 · Shift+Enter"
            @click="emit('openInMain', item)"
          >
            <LineIcon name="chevron-right" :size="14" />
          </button>
          <span v-else class="tray-kbd">↵</span>
        </span>
      </div>
    </section>
    <slot />
  </div>
</template>

<script setup lang="ts">
/** 托盘小窗分组结果列表：键盘高亮行自动滚入可视区，悬停/高亮时展开行内快捷操作 */
import { nextTick, ref, watch } from "vue";
import LineIcon from "../icons/LineIcon.vue";
import { escapeHtml, highlightPlainTextToHtml } from "../../utils/highlight.js";
import type { TrayGroup, TrayItem } from "./trayModel.js";

const props = defineProps<{
  groups: TrayGroup[];
  activeKey: string;
  query: string;
}>();

const emit = defineEmits<{
  (e: "hover", key: string): void;
  (e: "activate", item: TrayItem, alt: boolean): void;
  (e: "togglePin", item: TrayItem): void;
  (e: "reveal", item: TrayItem): void;
  (e: "openInMain", item: TrayItem): void;
}>();

const scrollEl = ref<HTMLElement | null>(null);

function highlight(text: string): string {
  const q = props.query.trim();
  return q ? highlightPlainTextToHtml(text, q) : escapeHtml(text);
}

function scrollActiveIntoView(): void {
  const root = scrollEl.value;
  if (!root || !props.activeKey) return;
  const row = root.querySelector<HTMLElement>(`[data-key="${CSS.escape(props.activeKey)}"]`);
  if (!row) return;
  const top = row.offsetTop;
  const bottom = top + row.offsetHeight;
  const pad = 28;
  if (top - pad < root.scrollTop) root.scrollTop = Math.max(0, top - pad);
  else if (bottom > root.scrollTop + root.clientHeight) root.scrollTop = bottom - root.clientHeight + 6;
}

watch(
  () => props.activeKey,
  () => void nextTick(scrollActiveIntoView)
);

defineExpose({
  scrollToTop: () => {
    if (scrollEl.value) scrollEl.value.scrollTop = 0;
  }
});
</script>

<style scoped>
.tray-list {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 2px 0 8px;
}

.tray-group + .tray-group {
  margin-top: 2px;
}

.tray-group-head {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 8px 16px 0;
  font-size: 11.5px;
  font-weight: 500;
  color: #8c929f;
  letter-spacing: 0.02em;
  user-select: none;
}

.tray-group-icon {
  display: inline-flex;
  color: #a3a8b3;
}

.tray-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  margin: 0 6px;
  padding: 5px 8px 5px 10px;
  border-radius: 7px;
  cursor: default;
  user-select: none;
}

.tray-row.is-active {
  background: #f1f2f4;
}

.tray-row.is-action {
  min-height: 38px;
}

.tray-row-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: 1px solid #e4e7ec;
  background: #ffffff;
  color: #4a505c;
}

.tray-row.is-active .tray-row-icon {
  border-color: #d8dbe2;
}

.tray-row-icon.kind-action {
  border-style: dashed;
  color: #6b7280;
}

.tray-row-text {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tray-row-title {
  font-size: 13px;
  line-height: 18px;
  color: #121721;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tray-row.is-action .tray-row-title {
  color: #3b414d;
}

.tray-row-query {
  color: #121721;
  font-weight: 500;
}

.tray-row-meta,
.tray-row-snippet {
  font-size: 11.5px;
  line-height: 16px;
  color: #8c929f;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tray-row-snippet {
  color: #6b7280;
}

.tray-row :deep(mark) {
  background: #fdf0c4;
  color: inherit;
  border-radius: 2px;
  padding: 0 1px;
}

.tray-row-tail {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.12s ease;
}

.tray-row.is-active .tray-row-tail,
.tray-row:hover .tray-row-tail {
  opacity: 1;
}

.tray-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #6b7280;
  cursor: pointer;
}

.tray-icon-btn:hover {
  background: #e4e7ec;
  color: #161d29;
}

.tray-icon-btn.is-on {
  color: #161d29;
}

.tray-kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 20px;
  padding: 0 5px;
  border: 1px solid #e4e7ec;
  border-radius: 5px;
  background: #ffffff;
  font-size: 11px;
  color: #8c929f;
}
</style>
