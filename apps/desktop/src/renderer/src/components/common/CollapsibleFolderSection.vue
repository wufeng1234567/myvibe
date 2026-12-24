<template>
  <section
    class="cfs-section"
    :class="{
      'is-expanded': expanded,
      'is-drop-target': dropTarget,
      'is-drop-copy': dropTarget && dropMode === 'copy'
    }"
  >
    <!-- 悬浮吸顶公共折叠头（向下滚动时始终吸附于视口顶部，一眼可见「收起 / 展开」控件） -->
    <div
      class="cfs-header"
      :class="{ 'is-selected': selected }"
      role="button"
      tabindex="0"
      :title="hint || title"
      :style="{
        paddingLeft: 8 + (depth || 0) * 16 + 'px',
        top: Math.min(depth || 0, 2) * 30 + 'px',
        zIndex: Math.max(2, 8 - (depth || 0))
      }"
      @click="$emit('toggle')"
      @contextmenu.prevent="$emit('contextmenu', $event)"
      @dragover="$emit('header-dragover', $event)"
      @dragleave="$emit('header-dragleave', $event)"
      @drop="$emit('header-drop', $event)"
      @keydown.enter.prevent="$emit('toggle')"
      @keydown.space.prevent="$emit('toggle')"
    >
      <span class="cfs-chevron" aria-hidden="true">
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path v-if="expanded" d="M6 9l6 6 6-6" />
          <path v-else d="M9 6l6 6-6 6" />
        </svg>
      </span>
      <span v-if="$slots.icon" class="cfs-icon">
        <slot name="icon" />
      </span>
      <span class="cfs-title">{{ title }}</span>
      <span v-if="badgeText" class="cfs-badge" :class="`tone-${badgeTone}`">{{ badgeText }}</span>
      <span v-if="typeof count === 'number'" class="cfs-count">{{ count }}</span>
      <button
        v-if="creatable"
        type="button"
        class="cfs-create"
        title="在此文件夹新建文本文件"
        @click.stop="$emit('create')"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <path d="M14 3v5h5" />
          <path d="M12 12v5M9.5 14.5h5" />
        </svg>
      </button>
      <button
        v-if="creatable"
        type="button"
        class="cfs-create"
        title="在此文件夹新建子文件夹"
        @click.stop="$emit('create-folder')"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
          <path d="M12 11v5M9.5 13.5h5" />
        </svg>
      </button>
      <span class="cfs-toggle-pill">{{ expanded ? '收起' : '展开' }}</span>
    </div>

    <!-- 内部文件列表容器：多文件时限制最大高度并启用隐形悬停细滚动条 -->
    <div
      v-if="expanded"
      class="cfs-body"
      :class="{ 'is-constrained': constrainHeight }"
      :style="constrainHeight ? { maxHeight: `${maxBodyHeight}px` } : undefined"
    >
      <slot />
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 公共无边框悬浮吸顶折叠目录组件（CollapsibleFolderSection）：
 * - 去除外框卡片线条，自然融入侧栏背景
 * - 头部采用 `position: sticky; top: 0` 半透明毛玻璃吸顶，向下滚动列表时随时可一键「收起」
 * - 当目录内文件较多时自动启用限高与悬停渐显极细滚动条，避免单个大文件夹撑爆整个列表高度
 */
withDefaults(
  defineProps<{
    title: string;
    hint?: string;
    count?: number;
    badgeText?: string;
    badgeTone?: "solid" | "muted";
    expanded: boolean;
    constrainHeight?: boolean;
    maxBodyHeight?: number;
    creatable?: boolean;
    depth?: number;
    selected?: boolean;
    dropTarget?: boolean;
    dropMode?: "move" | "copy";
  }>(),
  {
    hint: "",
    count: undefined,
    badgeText: "",
    badgeTone: "muted",
    constrainHeight: false,
    maxBodyHeight: 288,
    creatable: false,
    depth: 0,
    selected: false,
    dropTarget: false,
    dropMode: "move"
  }
);

defineEmits<{
  (e: "toggle"): void;
  (e: "create"): void;
  (e: "create-folder"): void;
  (e: "contextmenu", ev: MouseEvent): void;
  (e: "header-dragover", ev: DragEvent): void;
  (e: "header-dragleave", ev: DragEvent): void;
  (e: "header-drop", ev: DragEvent): void;
}>();
</script>

<style scoped>
.cfs-section {
  position: relative;
  margin-bottom: 4px;
  border: none;
  background: transparent;
}

.cfs-header {
  position: sticky;
  top: 0;
  z-index: 6;
  width: 100%;
  height: 30px;
  padding: 0 6px 0 8px;
  border: none;
  border-radius: 7px;
  background: color-mix(in srgb, var(--bg-list, #fcfcfd) 94%, transparent);
  backdrop-filter: blur(8px);
  color: var(--text-1, #121721);
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 4px;
  text-align: left;
  transition: background 0.12s ease;
}

.cfs-header:hover {
  background: var(--bg-hover, #eceef1);
}

/* 文件夹选中态（与文件选中一致的强调底色） */
.cfs-header.is-selected {
  background: var(--bg-active, #e6e8ed);
}
.cfs-header.is-selected .cfs-title {
  color: var(--text-1, #121721);
}

.cfs-chevron,
.cfs-icon {
  width: 14px;
  height: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  color: var(--text-3, #8c929f);
}

.cfs-icon {
  color: var(--text-2, #585e6a);
  margin-right: 2px;
}

.cfs-title {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cfs-badge {
  flex: none;
  font-size: 10px;
  font-weight: 500;
  padding: 1px 5px;
  border-radius: 999px;
  line-height: 1.35;
}

.cfs-badge.tone-solid {
  background: var(--btn-ink, #161d29);
  color: #ffffff;
}

.cfs-badge.tone-muted {
  color: var(--text-3, #8c929f);
  background: rgba(22, 29, 41, 0.05);
}

.cfs-count {
  flex: none;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-3, #8c929f);
}

.cfs-create {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-3, #8c929f);
  cursor: pointer;
  padding: 0;
  transition: background 0.12s ease, color 0.12s ease;
}
.cfs-create:hover {
  background: rgba(22, 29, 41, 0.08);
  color: var(--text-1, #121721);
}

.cfs-toggle-pill {
  flex: none;
  font-size: 10.5px;
  font-weight: 500;
  color: var(--text-2, #585e6a);
  background: rgba(22, 29, 41, 0.04);
  padding: 1px 6px;
  border-radius: 4px;
  opacity: 0.88;
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.cfs-header:hover .cfs-toggle-pill {
  opacity: 1;
  color: var(--text-1, #121721);
  background: rgba(22, 29, 41, 0.09);
}

.cfs-body {
  padding: 2px 0 4px 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.cfs-body.is-constrained {
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 3px;
}

/* 默认完全隐形，仅鼠标移入目录内部时浮现 3.5px 半透明细滚动条 */
.cfs-body.is-constrained::-webkit-scrollbar {
  width: 3.5px;
}

.cfs-body.is-constrained::-webkit-scrollbar-track {
  background: transparent;
}

.cfs-body.is-constrained::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.cfs-body.is-constrained:hover::-webkit-scrollbar-thumb {
  background: rgba(22, 29, 41, 0.15);
}

.cfs-body.is-constrained::-webkit-scrollbar-thumb:hover {
  background: rgba(22, 29, 41, 0.28);
}
</style>
