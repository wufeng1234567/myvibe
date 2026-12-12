<template>
  <aside class="doc-toc-rail" aria-label="文档大纲">
    <div class="doc-toc-title">文档目录</div>
    <button
      v-for="item in items"
      :key="item.idx"
      type="button"
      class="doc-toc-item"
      :class="[`is-l${item.level}`, { active: activeIdx === item.idx }]"
      :title="item.text"
      @click="emit('jump', item.idx)"
    >
      {{ item.text }}
    </button>
  </aside>
</template>

<script setup lang="ts">
/**
 * 文件台文档大纲侧栏（Word / PPT / Markdown 共用）：纯展示，点击上抛 `jump` 由父组件滚动定位。
 */
import type { DocTocItem } from "./useStageHighlightAndToc.js";

defineProps<{
  items: DocTocItem[];
  activeIdx: number;
}>();

const emit = defineEmits<{
  (e: "jump", idx: number): void;
}>();
</script>
