<template>
  <!-- 统一分段只读文本浏览态（含多模态 Markdown 富渲染、一键复制全文与兜底分段） -->
  <div class="chunk-scroll-box">
    <div
      v-if="detail.asset.indexStatus === 'missing_source'"
      class="alert-box warn missing-source-banner"
    >
      <span>源文件已移动或被删除，当前仅展示缓存的索引分段。</span>
      <div class="missing-source-actions">
        <button type="button" class="btn btn-sm" @click="emit('relocate')">重新关联</button>
        <button type="button" class="btn btn-sm btn-danger" @click="emit('remove')">移除记录</button>
      </div>
    </div>
    <div
      v-for="chunk in detail.chunks"
      :key="chunk.chunkIndex"
      class="item-card"
      @click="emit('load-chunk', chunk.chunkIndex)"
    >
      <div class="card-top">
        <span class="badge">{{ chunk.locator }}</span>
        <div class="chunk-card-actions">
          <span class="meta-line" style="margin-top: 0">约 {{ chunk.tokenEstimate }} 词元</span>
          <button
            type="button"
            class="gateway-copy-btn"
            title="复制该段全文"
            @click.stop="copyChunkText(chunk)"
          >
            <LineIcon :name="copiedChunkIdx === chunk.chunkIndex ? 'check' : 'clipboard'" :size="12" />
            <span>{{ copiedChunkIdx === chunk.chunkIndex ? '已复制' : '复制全文' }}</span>
          </button>
        </div>
      </div>
      <div
        v-if="activeChunkIndex === chunk.chunkIndex && chunk.locator.startsWith('多模态解析')"
        class="md-body chunk-md-body"
        v-html="renderMarkdown(activeChunkText)"
      />
      <div v-else class="meta-line chunk-text-line">
        {{ activeChunkIndex === chunk.chunkIndex ? activeChunkText : chunk.preview }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 文件台分段查看器：
 * - 源文件失联提示条（重新关联 / 移除记录）
 * - 分段卡片列表，点击加载全文；多模态解析分段按 Markdown 富渲染
 * - 单段「复制全文」（必要时经 IPC 拉取完整文本）并通过 `notify` 上抛提示
 * 根节点即高亮宿主（`.chunk-scroll-box`），父组件通过函数 ref 取其 `$el` 做 DOM 高亮。
 */
import type { VaultFileDetail } from "@myvibe/core";
import { onBeforeUnmount, ref } from "vue";
import { renderMarkdown } from "../../utils/markdown.js";
import LineIcon from "../icons/LineIcon.vue";

const props = defineProps<{
  detail: VaultFileDetail;
  activeChunkIndex: number | null;
  activeChunkText: string;
}>();

const emit = defineEmits<{
  (e: "relocate"): void;
  (e: "remove"): void;
  (e: "load-chunk", chunkIndex: number): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const copiedChunkIdx = ref<number | null>(null);
let chunkCopyTimer: number | undefined;

async function copyChunkText(chunk: { chunkIndex: number; preview: string }) {
  try {
    let text =
      props.activeChunkIndex === chunk.chunkIndex && props.activeChunkText
        ? props.activeChunkText
        : "";
    if (!text) {
      const full = await window.myvibe.readFileChunk(props.detail.asset.id, chunk.chunkIndex);
      text = full.rawText || chunk.preview;
    }
    await navigator.clipboard.writeText(text);
    copiedChunkIdx.value = chunk.chunkIndex;
    if (chunkCopyTimer) window.clearTimeout(chunkCopyTimer);
    chunkCopyTimer = window.setTimeout(() => {
      copiedChunkIdx.value = null;
    }, 1500);
    emit("notify", "已复制分段全文");
  } catch {
    emit("notify", "剪贴板写入失败", true);
  }
}

onBeforeUnmount(() => {
  if (chunkCopyTimer) window.clearTimeout(chunkCopyTimer);
});
</script>
