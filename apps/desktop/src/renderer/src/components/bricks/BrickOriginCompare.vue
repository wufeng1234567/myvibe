<template>
  <div class="origin-compare">
    <!-- 吸顶操作条：置于全宽容器内，边框可铺满 .detail-scroll 的整个宽度 -->
    <div class="origin-compare-bar">
      <div class="origin-compare-info">
        <span class="origin-compare-title">源项目改动</span>
        <span class="origin-compare-sub" :title="status.repoPath">{{ status.repoName || status.repoPath }}</span>
      </div>
      <div class="origin-compare-actions">
        <button type="button" class="btn btn-sm" @click="emit('collapse')">收起对比</button>
        <button
          type="button"
          class="btn btn-sm btn-primary"
          :disabled="pulling || status.changedFiles.length === 0"
          data-tip="用源项目最新代码覆盖并升版"
          @click="emit('pull')"
        >
          {{ pulling ? "同步中…" : "同步并升版" }}
        </button>
      </div>
    </div>
    <div class="origin-compare-body">
      <InlineDiffViewer
        v-for="f in status.changedFiles"
        :key="f.brickPath"
        :title="f.brickPath"
        :subtitle="f.repoRelPath"
        :before-text="f.brickContent"
        :after-text="f.repoContent"
        before-label="当前轮子"
        after-label="源项目最新"
        removed-label="旧版将被替换"
        added-label="源项目新内容"
        full-view-label="源项目全文"
        max-height="320px"
      />
      <div v-if="status.missingRepoFiles.length > 0" class="alert-box warn origin-missing">
        <div class="origin-missing-title">源项目中已不存在 ({{ status.missingRepoFiles.length }})</div>
        <div v-for="mp in status.missingRepoFiles" :key="mp" class="origin-missing-path">{{ mp }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 「对比源项目」视图：展示本机源码仓相对当前代码轮子的文件级差异（InlineDiffViewer），
 * 并提供「收起对比 / 同步并升版」操作（均通过事件交给父级处理）。
 */
import type { BrickOriginStatus } from "@myvibe/core";
import InlineDiffViewer from "../common/InlineDiffViewer.vue";

defineProps<{
  status: BrickOriginStatus;
  pulling: boolean;
}>();

const emit = defineEmits<{
  (e: "collapse"): void;
  (e: "pull"): void;
}>();
</script>

<style scoped>
.origin-compare {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 吸顶条抵消 .detail-scroll 的 22px 28px 内边距后贴边；容器本身不限宽，避免宽屏下底边框被截断 */
.origin-compare-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  position: sticky;
  top: 0;
  z-index: 2;
  margin: -22px -28px 0;
  padding: 10px 28px;
  background: var(--bg-canvas);
  border-bottom: 1px solid var(--border);
}

/* 内容区仍限制可读宽度 */
.origin-compare-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-width: 980px;
}

.origin-compare-info {
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.origin-compare-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
  white-space: nowrap;
}

.origin-compare-sub {
  font-size: 11.5px;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.origin-compare-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.origin-missing-title {
  font-weight: 600;
  margin-bottom: 4px;
}

.origin-missing-path {
  font-family: Consolas, monospace;
  font-size: 12px;
  word-break: break-all;
}
</style>
