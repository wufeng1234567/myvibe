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
    style="display: block; flex: none"
    aria-hidden="true"
  >
    <!-- 文件夹（文件台） -->
    <path v-if="name === 'folder'" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />

    <!-- 新建/导入文件夹 -->
    <template v-else-if="name === 'folder-plus'">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
      <path d="M12 11v6M9 14h6" />
    </template>

    <!-- 代码轮子 -->
    <template v-else-if="name === 'blocks'">
      <rect x="3" y="3" width="8" height="8" rx="1.5" />
      <rect x="13" y="3" width="8" height="8" rx="1.5" />
      <rect x="3" y="13" width="8" height="8" rx="1.5" />
      <path d="M13 17h8M17 13v8" />
    </template>

    <!-- 笔记书本 -->
    <template v-else-if="name === 'book'">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      <path d="M9 7h7M9 11h5" />
    </template>

    <!-- 盾牌 -->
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

    <!-- 上传 -->
    <template v-else-if="name === 'upload'">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M17 8l-5-5-5 5M12 3v12" />
    </template>

    <!-- 剪贴板粘贴 -->
    <template v-else-if="name === 'clipboard'">
      <rect x="8" y="2" width="8" height="4" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="M9 12h6M9 16h4" />
    </template>

    <!-- 应用窗口 / 打开方式 -->
    <template v-else-if="name === 'app-window'">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M7 6.5h.01M10 6.5h.01" />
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

    <!-- PDF / 文档 -->
    <template v-else-if="name === 'file-pdf'">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M8 13h3a1.5 1.5 0 0 1 0 3H8v-3zm0 3v2" />
    </template>

    <!-- Word / 富文本 -->
    <template v-else-if="name === 'file-word'">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M8 13l1.5 5 2.5-4 2.5 4L16 13" />
    </template>

    <!-- Excel / 电子表格 -->
    <template v-else-if="name === 'file-sheet'">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
    </template>

    <!-- PPT / 演示文稿 -->
    <template v-else-if="name === 'file-slides'">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M12 16v4M8 20h8M7.5 9h9M7.5 12h6" />
    </template>

    <!-- 源码 / XML -->
    <template v-else-if="name === 'file-code'">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M10 13l-2 2 2 2M14 13l2 2-2 2" />
    </template>

    <!-- 压缩包 ZIP / RAR -->
    <template v-else-if="name === 'file-archive'">
      <path d="M21 8v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8" />
      <rect x="2" y="4" width="20" height="4" rx="1" />
      <path d="M10 12h4" />
    </template>

    <!-- 网页 HTML -->
    <template v-else-if="name === 'file-globe'">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14.5 14.5 0 0 1 0 18 14.5 14.5 0 0 1 0-18z" />
    </template>

    <!-- 图片 -->
    <template v-else-if="name === 'file-image'">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <path d="M21 15l-5-5L5 21" />
    </template>

    <!-- 通用文本 / Markdown -->
    <template v-else-if="name === 'file-text'">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M8 13h8M8 17h5" />
    </template>

    <!-- 删除 -->
    <template v-else-if="name === 'trash'">
      <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </template>

    <!-- 勾选 -->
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

    <!-- 返回箭头 -->
    <path v-else-if="name === 'arrow-left'" d="M19 12H5M12 19l-7-7 7-7" />

    <!-- 左切换箭头 -->
    <path v-else-if="name === 'chevron-left'" d="M15 18l-6-6 6-6" />

    <!-- 折叠右箭头 -->
    <path v-else-if="name === 'chevron-right'" d="M9 6l6 6-6 6" />

    <!-- 展开下箭头 -->
    <path v-else-if="name === 'chevron-down'" d="M6 9l6 6 6-6" />

    <!-- 上箭头 -->
    <path v-else-if="name === 'chevron-up'" d="M18 15l-6-6-6 6" />

    <!-- 更多菜单三点 -->
    <template v-else-if="name === 'more'">
      <circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </template>

    <!-- 关闭叉号 -->
    <path v-else-if="name === 'x'" d="M18 6L6 18M6 6l12 12" />

    <!-- 目录分组树切换 -->
    <template v-else-if="name === 'list-tree'">
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </template>

    <!-- 全屏展开阅读 -->
    <template v-else-if="name === 'maximize'">
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </template>

    <!-- 退出全屏 -->
    <template v-else-if="name === 'minimize'">
      <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
    </template>

    <!-- 标签 / 备注 -->
    <template v-else-if="name === 'tag'">
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <circle cx="7" cy="7" r="1.2" />
    </template>

    <!-- 修复断链 / 巡检 / 网关配置 -->
    <path
      v-else-if="name === 'wrench'"
      d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"
    />

    <!-- 多模态 / AI 模型网关 -->
    <template v-else-if="name === 'sparkles'">
      <path d="M12 3l1.9 4.7L18.5 9.5l-4.6 1.8L12 16l-1.9-4.7L5.5 9.5l4.6-1.8L12 3z" />
      <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
      <path d="M5 16l.7 1.5L7.2 18l-1.5.7L5 20.2l-.7-1.5L2.8 18l1.5-.7L5 16z" />
    </template>

    <!-- 各端 Agent 终端与规则 -->
    <template v-else-if="name === 'terminal'">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7.5 10l3 2.5-3 2.5M12.5 15h4" />
    </template>

    <!-- 开发者画像 -->
    <template v-else-if="name === 'user'">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
    </template>

    <!-- 历史回滚 -->
    <template v-else-if="name === 'history'">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </template>

    <!-- Git 分支同步 -->
    <template v-else-if="name === 'git-branch'">
      <line x1="6" y1="3" x2="6" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </template>

    <!-- 双栏对照编辑 -->
    <template v-else-if="name === 'columns'">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M12 4v16" />
    </template>

    <!-- 古法编程代码 -->
    <template v-else-if="name === 'code'">
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </template>

    <!-- 置顶图钉 -->
    <template v-else-if="name === 'pin'">
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6a1 1 0 0 1 1-1V4H8v1a1 1 0 0 1 1 1z" />
    </template>

    <!-- 浅色太阳 / 深色月亮 -->
    <template v-else-if="name === 'sun'">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </template>
    <path v-else-if="name === 'moon'" d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />

    <!-- 设置齿轮 -->
    <template v-else-if="name === 'settings'">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.79 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </template>
  </svg>
</template>

<script setup lang="ts">
/**
 * 统一单色线性 SVG 图标组件（1.65px 细描边，继承父元素文字色），
 * 覆盖导航、操作与全类型文档格式专属图标。
 */
import type { LineIconName } from "../../utils/i18nLabels.js";

export type { LineIconName };

withDefaults(
  defineProps<{
    name: LineIconName;
    size?: number;
  }>(),
  { size: 16 }
);
</script>
