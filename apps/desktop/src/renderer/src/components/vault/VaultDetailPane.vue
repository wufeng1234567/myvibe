<template>
  <div class="panel">
    <template v-if="detail">
      <div class="panel-head" style="justify-content: space-between">
        <div style="min-width: 0">
          <div style="font-weight: 700; font-size: 14.5px">{{ detail.asset.title }}</div>
          <div class="meta-line">{{ detail.asset.resolvedPath }}</div>
        </div>
        <div style="display: flex; gap: 6px; flex-wrap: wrap">
          <button
            v-if="detail.asset.indexStatus === 'missing_source'"
            class="btn btn-warn"
            @click="$emit('relocate')"
          >
            重新定位原件
          </button>
          <button
            v-if="detail.asset.openMode === 'external_app' && detail.asset.indexStatus !== 'missing_source'"
            class="btn btn-primary"
            @click="$emit('open-asset', detail.asset.id)"
          >
            用系统默认程序打开
          </button>
          <button
            v-if="detail.asset.indexStatus !== 'missing_source'"
            class="btn"
            @click="$emit('reveal-asset', detail.asset.id)"
          >
            在文件夹中定位
          </button>
          <button class="btn btn-danger" @click="$emit('remove')">移除记录</button>
        </div>
      </div>

      <div class="panel-scroll" style="display: grid; grid-template-rows: minmax(220px, 1fr) auto; gap: 14px">
        <div style="min-height: 0; display: flex; flex-direction: column">
          <template v-if="detail.asset.openMode === 'inline_edit' && detail.asset.indexStatus !== 'missing_source'">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px">
              <span class="meta-line">轻文本模式：可直接在拾叶内阅读并实时编辑原文件</span>
              <div style="display: flex; gap: 6px">
                <button class="btn" @click="$emit('toggle-editing')">
                  {{ editingInline ? '切换阅读预览' : '切换编辑源码' }}
                </button>
                <button v-if="editingInline" class="btn btn-primary" @click="$emit('save-inline')">
                  保存文件内容
                </button>
              </div>
            </div>
            <textarea
              v-if="editingInline"
              :value="inlineDraft"
              class="textarea"
              style="flex: 1; min-height: 240px; font-family: Consolas, monospace"
              @input="$emit('update:inlineDraft', ($event.target as HTMLTextAreaElement).value)"
            />
            <div
              v-else
              class="md-body"
              style="flex: 1; overflow-y: auto; border: 1px solid var(--border); border-radius: 8px; padding: 12px"
              v-html="inlinePreviewHtml"
            />
          </template>

          <template v-else>
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px">
              <span class="meta-line">
                重格式只读检索索引（状态：{{ detail.asset.indexStatus }} · 点击上方按钮用 WPS/阅读器/浏览器保真打开）
              </span>
            </div>
            <div v-if="detail.chunks.length === 0" class="alert-box warn" style="margin-top: 4px">
              未提取到可检索纯文本（可能是扫描件或二进制格式），你依然可以通过下方「伴生便签」与标签检索定位它。
            </div>
            <div v-else style="display: flex; flex-direction: column; gap: 8px; overflow-y: auto">
              <div
                v-for="chunk in detail.chunks"
                :key="chunk.chunkIndex"
                class="item-card"
                style="margin-bottom: 0"
                @click="$emit('load-chunk', chunk.chunkIndex)"
              >
                <div class="card-top">
                  <span class="badge accent">{{ chunk.locator }}</span>
                  <span class="meta-line">~{{ chunk.tokenEstimate }} tokens（点击查看完整分段）</span>
                </div>
                <div class="meta-line">
                  {{ activeChunkIndex === chunk.chunkIndex ? activeChunkText : chunk.preview }}
                </div>
              </div>
            </div>
          </template>
        </div>

        <div style="border-top: 1px solid var(--border); padding-top: 10px">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px">
            <strong>伴生便签卡片 & 标签（独立存放在拾叶数据区，不修改外部原目录）</strong>
            <button class="btn btn-primary" @click="$emit('save-companion')">保存便签与标签</button>
          </div>
          <input
            :value="companionTagsText"
            class="input"
            style="margin-bottom: 6px"
            placeholder="逗号分隔标签，例如：合同, 架构评审, PDF"
            @input="$emit('update:companionTagsText', ($event.target as HTMLInputElement).value)"
          />
          <textarea
            :value="companionDraft"
            class="textarea"
            rows="4"
            placeholder="在此记录该文件的摘要、核心结论或个人批注（支持 Markdown）..."
            @input="$emit('update:companionDraft', ($event.target as HTMLTextAreaElement).value)"
          />
        </div>
      </div>
    </template>

    <div v-else class="panel-scroll" style="display: grid; place-items: center; color: var(--text-3)">
      从左侧选择一个文件，或直接把文件拖入拾叶工作台
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 文件台右侧分级详情子面板：
 * 轻文本支持内嵌阅读与源码编辑，重格式提供系统打开/定位、按段只读切片浏览与独立伴生便签卡片。
 */
import type { VaultFileDetail } from "@myvibe/core";
import { computed } from "vue";
import { renderMarkdown } from "../../utils/markdown.js";

const props = defineProps<{
  detail: VaultFileDetail | null;
  editingInline: boolean;
  inlineDraft: string;
  companionDraft: string;
  companionTagsText: string;
  activeChunkIndex: number | null;
  activeChunkText: string;
}>();

defineEmits<{
  (e: "open-asset", id: string): void;
  (e: "reveal-asset", id: string): void;
  (e: "relocate"): void;
  (e: "remove"): void;
  (e: "toggle-editing"): void;
  (e: "save-inline"): void;
  (e: "save-companion"): void;
  (e: "load-chunk", chunkIndex: number): void;
  (e: "update:inlineDraft", value: string): void;
  (e: "update:companionDraft", value: string): void;
  (e: "update:companionTagsText", value: string): void;
}>();

const inlinePreviewHtml = computed(() => {
  if (!props.detail) return "";
  const content = props.inlineDraft;
  if ([".md", ".markdown"].includes(props.detail.asset.ext)) {
    return renderMarkdown(content);
  }
  return renderMarkdown(`\`\`\`\n${content}\n\`\`\``);
});
</script>
