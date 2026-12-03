<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.65"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <!-- 文件夹（文件台） -->
    <path v-if="name === 'folder'" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />

    <!-- 代码积木块（代码轮子） -->
    <template v-else-if="name === 'blocks'">
      <rect x="3" y="3" width="8" height="8" rx="1.5" />
      <rect x="13" y="3" width="8" height="8" rx="1.5" />
      <rect x="3" y="13" width="8" height="8" rx="1.5" />
      <path d="M13 17h8M17 13v8" />
    </template>

    <!-- 笔记书本（经验笔记） -->
    <template v-else-if="name === 'book'">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      <path d="M9 7h7M9 11h5" />
    </template>

    <!-- 盾牌（导入导出与红灯自检） -->
    <template v-else-if="name === 'shield'">
      <path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z" />
      <path d="M9.5 12l1.8 1.8L15 10" />
    </template>

    <!-- 搜索 -->
    <template v-else-if="name === 'search'">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </template>

    <!-- 刷新 -->
    <template v-else-if="name === 'refresh'">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 4v5h-5" />
    </template>

    <!-- 加号 -->
    <path v-else-if="name === 'plus'" d="M12 5v14M5 12h14" />

    <!-- 上传 / 拖入文件 -->
    <template v-else-if="name === 'upload'">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M17 8l-5-5-5 5M12 3v12" />
    </template>

    <!-- 外部程序打开 -->
    <template v-else-if="name === 'external'">
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <path d="M15 3h6v6M10 14L21 3" />
    </template>

    <!-- 打开所在文件夹 -->
    <template v-else-if="name === 'folder-open'">
      <path d="M3 18l2.2-7.5A2 2 0 0 1 7.1 9H20a1.5 1.5 0 0 1 1.4 2l-2 6.5A2 2 0 0 1 17.5 19H5a2 2 0 0 1-2-1z" />
      <path d="M3 16V6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v1" />
    </template>

    <!-- 删除 -->
    <template v-else-if="name === 'trash'">
      <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </template>

    <!-- 勾选 / 绿灯通过 -->
    <template v-else-if="name === 'check'">
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 12.2l2.3 2.3L15.8 9.5" />
    </template>

    <!-- 告警 -->
    <template v-else-if="name === 'alert'">
      <path d="M10.3 3.8L2.6 17.5A1.8 1.8 0 0 0 4.2 20h15.6a1.8 1.8 0 0 0 1.6-2.5L13.7 3.8a1.9 1.9 0 0 0-3.4 0z" />
      <path d="M12 9v4M12 16.5h.01" />
    </template>

    <!-- 编辑 -->
    <template v-else-if="name === 'edit'">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
    </template>

    <!-- 预览 -->
    <template v-else-if="name === 'eye'">
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" />
      <circle cx="12" cy="12" r="2.5" />
    </template>

    <!-- 返回箭头（移动端主从视图回退列表） -->
    <path v-else-if="name === 'arrow-left'" d="M19 12H5M12 19l-7-7 7-7" />

    <!-- 修复断链 / 巡检 -->
    <path
      v-else-if="name === 'wrench'"
      d="M14.7 6.3a4 4 0 0 0-5.4 5.4l-5.6 5.6a1.4 1.4 0 0 0 2 2l5.6-5.6a4 4 0 0 0 5.4-5.4l-2.3 2.3-1.7-1.7 2.3-2.3z"
    />
  </svg>
</template>

<script setup lang="ts">
/**
 * 统一单色线性 SVG 图标组件（1.65px 细描边，继承父元素文字色），
 * 替代零散 Emoji，维持全界面一致的黑白灰极简视觉语言。
 */
export type LineIconName =
  | "folder"
  | "blocks"
  | "book"
  | "shield"
  | "search"
  | "refresh"
  | "plus"
  | "upload"
  | "external"
  | "folder-open"
  | "trash"
  | "check"
  | "alert"
  | "edit"
  | "eye"
  | "wrench"
  | "arrow-left";

withDefaults(
  defineProps<{
    name: LineIconName;
    size?: number;
  }>(),
  { size: 16 }
);
</script>
