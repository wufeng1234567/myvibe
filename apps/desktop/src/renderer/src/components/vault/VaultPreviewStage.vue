<template>
  <div class="vault-content-section">
    <!-- 顶部轻量模式切换栏 -->
    <div class="section-bar">
      <div class="preview-meta-group">
        <span class="badge">{{ detail.asset.formatLabel }}</span>
        <span class="meta-line" style="margin-top: 0">
          {{ formatFileSize(detail.asset.fileSize) }}
        </span>
        <span
          v-if="detail.asset.indexStatus === 'scanned_no_text' && previewKind === 'pdf'"
          class="badge"
        >
          扫描件
        </span>
        <span
          v-else-if="detail.asset.indexStatus === 'error'"
          class="badge danger"
        >
          解析异常
        </span>
        <span
          v-if="previewKind === 'spreadsheet' && currentSheet"
          class="meta-line"
          style="margin-top: 0"
        >
          · {{ currentSheet.totalRows }} 行 × {{ currentSheet.totalCols }} 列
        </span>
        <span
          v-else-if="previewKind === 'archive' && detail.preview?.totalArchiveEntries"
          class="meta-line"
          style="margin-top: 0"
        >
          · 共 {{ detail.preview.totalArchiveEntries }} 项
        </span>
        <span
          v-else-if="(previewKind === 'code' || viewMode === 'source') && totalLineCount > 0"
          class="meta-line"
          style="margin-top: 0"
        >
          · 共 {{ totalLineCount }} 行
        </span>
      </div>

      <div class="preview-mode-group">
        <template v-if="hasRichAndChunksToggle">
          <div class="seg-group">
            <button
              type="button"
              class="seg-btn"
              :class="{ active: viewMode === 'rich' }"
              @click="viewMode = 'rich'"
            >
              {{ richTabLabel }}
            </button>
            <button
              v-if="previewKind === 'html' || isSvgAsset"
              type="button"
              class="seg-btn"
              :class="{ active: viewMode === 'source' }"
              @click="viewMode = 'source'"
            >
              源码
            </button>
            <button
              v-if="detail.chunks.length > 0 && !isSvgAsset"
              type="button"
              class="seg-btn"
              :class="{ active: viewMode === 'chunks' }"
              @click="viewMode = 'chunks'"
            >
              分段 ({{ detail.chunks.length }})
            </button>
          </div>
        </template>

        <template v-if="canInlineEdit">
          <button type="button" class="btn btn-sm" @click="$emit('toggle-editing')">
            <LineIcon :name="editingInline ? 'eye' : 'edit'" :size="14" />
            <span>{{ editingInline ? '预览' : '编辑' }}</span>
          </button>
          <button
            v-if="editingInline"
            type="button"
            class="btn btn-sm btn-primary"
            @click="$emit('save-inline')"
          >
            保存
          </button>
        </template>
      </div>
    </div>

    <!-- 0. 文件损坏或解析异常提示 -->
    <div v-if="detail.asset.indexStatus === 'error'" class="alert-box danger">
      文件结构损坏或格式异常，无法解析内容预览。
    </div>

    <!-- 1. 内联源码编辑态 -->
    <textarea
      v-else-if="canInlineEdit && editingInline"
      :value="inlineDraft"
      class="textarea code-editor-area"
      @input="$emit('update:inlineDraft', ($event.target as HTMLTextAreaElement).value)"
    />

    <!-- 2. 分段只读文本浏览态 -->
    <div v-else-if="viewMode === 'chunks'" class="chunk-scroll-box">
      <div
        v-for="chunk in detail.chunks"
        :key="chunk.chunkIndex"
        class="item-card"
        @click="$emit('load-chunk', chunk.chunkIndex)"
      >
        <div class="card-top">
          <span class="badge">{{ chunk.locator }}</span>
          <span class="meta-line" style="margin-top: 0">约 {{ chunk.tokenEstimate }} 词元</span>
        </div>
        <div class="meta-line chunk-text-line">
          {{ activeChunkIndex === chunk.chunkIndex ? activeChunkText : chunk.preview }}
        </div>
      </div>
    </div>

    <!-- 3. HTML / SVG 源码查看态 -->
    <div v-else-if="viewMode === 'source' && rawCodeSource" class="code-viewer-box">
      <div v-for="(line, idx) in visibleSourceLines" :key="idx" class="code-line">
        <span class="code-gutter">{{ idx + 1 }}</span>
        <span class="code-content">{{ line || ' ' }}</span>
      </div>
      <div v-if="hasMoreLines" class="code-more-bar">
        <span>已显示前 {{ visibleLineLimit }} / {{ totalLineCount }} 行</span>
        <button type="button" class="btn btn-sm" @click="visibleLineLimit += 1000">加载后续 1000 行</button>
      </div>
    </div>

    <!-- 4. PDF 内嵌阅读器 -->
    <div v-else-if="previewKind === 'pdf'" class="stage-frame-box">
      <iframe :src="`${streamUrl}#navpanes=0`" class="stage-iframe" title="PDF 文档预览" />
    </div>

    <!-- 5. Word (.docx / .doc / .rtf) 排版纸张视图 -->
    <div v-else-if="previewKind === 'word_html'" class="inline-preview-box doc-paper">
      <div v-if="detail.preview?.html" class="md-body word-body" v-html="detail.preview.html" />
      <div v-else class="empty-inline-hint">暂无可提取文本内容，可点击右上「打开」查看原件</div>
    </div>

    <!-- 6. Excel / CSV 多工作表数据网格 -->
    <div v-else-if="previewKind === 'spreadsheet'" class="sheet-stage">
      <div v-if="sheets.length > 1" class="file-tabs" style="margin-bottom: 8px">
        <button
          v-for="(sh, idx) in sheets"
          :key="sh.name"
          type="button"
          class="file-tab"
          :class="{ active: activeSheetIdx === idx }"
          @click="activeSheetIdx = idx"
        >
          {{ sh.name }}
        </button>
      </div>
      <div v-if="currentSheet && currentSheet.rows.length > 0" class="sheet-table-wrap">
        <table class="sheet-table">
          <thead>
            <tr>
              <th class="sheet-row-idx">#</th>
              <th v-for="(_, cIdx) in currentSheet.rows[0]" :key="cIdx">
                {{ toColumnLetters(cIdx) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, rIdx) in currentSheet.rows" :key="rIdx">
              <td class="sheet-row-idx">{{ rIdx + 1 }}</td>
              <td v-for="(cell, cIdx) in row" :key="cIdx">{{ cell }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="inline-preview-box empty-inline-hint">当前工作表为空</div>
    </div>

    <!-- 7. HTML 零脚本沙箱渲染 -->
    <div v-else-if="previewKind === 'html'" class="stage-frame-box">
      <iframe
        sandbox=""
        :srcdoc="detail.preview?.html || ''"
        class="stage-iframe html-sandbox-frame"
        title="HTML 网页预览"
      />
    </div>

    <!-- 8. Markdown 渲染 -->
    <div v-else-if="previewKind === 'markdown'" class="inline-preview-box md-body">
      <div v-if="markdownHtml.trim()" v-html="markdownHtml" />
      <div v-else class="empty-inline-hint">空文档</div>
    </div>

    <!-- 9. 代码 / 纯文本 / XML 带行号分段视图 -->
    <div v-else-if="previewKind === 'code'" class="code-viewer-box">
      <div v-if="detail.asset.fileSize === 0 && !rawCodeSource" class="empty-inline-hint">
        空文件（0 B）
      </div>
      <template v-else>
        <div v-for="(line, idx) in visibleSourceLines" :key="idx" class="code-line">
          <span class="code-gutter">{{ idx + 1 }}</span>
          <span class="code-content">{{ line || ' ' }}</span>
        </div>
        <div v-if="hasMoreLines" class="code-more-bar">
          <span>已显示前 {{ visibleLineLimit }} / {{ totalLineCount }} 行</span>
          <button type="button" class="btn btn-sm" @click="visibleLineLimit += 1000">加载后续 1000 行</button>
        </div>
      </template>
    </div>

    <!-- 10. 压缩包归档目录列表 -->
    <div v-else-if="previewKind === 'archive'" class="sheet-table-wrap">
      <table v-if="archiveEntries.length > 0" class="sheet-table">
        <thead>
          <tr>
            <th>归档内路径</th>
            <th style="width: 110px; text-align: right">原始大小</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(entry, idx) in archiveEntries" :key="idx">
            <td style="font-family: Consolas, monospace">
              <span style="display: inline-flex; align-items: center; gap: 6px">
                <LineIcon :name="entry.isDirectory ? 'folder' : 'file-text'" :size="13" />
                <span>{{ entry.path }}</span>
              </span>
            </td>
            <td style="text-align: right; color: var(--text-2)">
              {{ entry.isDirectory ? '目录' : formatFileSize(entry.size) }}
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else class="inline-preview-box empty-inline-hint">未读取到压缩包目录列表，可点击右上「打开」查看</div>
    </div>

    <!-- 11. 图片与 SVG 矢量图全高预览（SVG 采用净化 Data URI 保真渲染，彻底兼容桌面端与 Web 端） -->
    <div v-else-if="previewKind === 'image'" class="image-stage-box">
      <img :src="imagePreviewSrc" :alt="detail.asset.title" class="image-stage-img" />
    </div>

    <!-- 12. 兜底分段或二进制提示 -->
    <div v-else-if="detail.chunks.length > 0" class="chunk-scroll-box">
      <div
        v-for="chunk in detail.chunks"
        :key="chunk.chunkIndex"
        class="item-card"
        @click="$emit('load-chunk', chunk.chunkIndex)"
      >
        <div class="card-top">
          <span class="badge">{{ chunk.locator }}</span>
          <span class="meta-line" style="margin-top: 0">约 {{ chunk.tokenEstimate }} 词元</span>
        </div>
        <div class="meta-line chunk-text-line">
          {{ activeChunkIndex === chunk.chunkIndex ? activeChunkText : chunk.preview }}
        </div>
      </div>
    </div>
    <div v-else class="inline-preview-box empty-inline-hint">
      当前格式暂不支持直接渲染正文，可点击右上「打开」调用本地应用查看
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 文件台多格式全高富预览舞台：
 * - 所有容器自适应撑满 100% 视口高度
 * - SVG 采用净化内联 Data URI 实时保真渲染，并提供「图形视图 / 源码」切换
 */
import type { VaultFileDetail } from "@myvibe/core";
import { computed, ref, watch } from "vue";
import { formatFileSize } from "../../utils/i18nLabels.js";
import { renderMarkdown } from "../../utils/markdown.js";
import LineIcon from "../icons/LineIcon.vue";

const INITIAL_LINE_LIMIT = 800;

const props = defineProps<{
  detail: VaultFileDetail;
  editingInline: boolean;
  inlineDraft: string;
  activeChunkIndex: number | null;
  activeChunkText: string;
}>();

defineEmits<{
  (e: "toggle-editing"): void;
  (e: "save-inline"): void;
  (e: "load-chunk", chunkIndex: number): void;
  (e: "update:inlineDraft", value: string): void;
}>();

const viewMode = ref<"rich" | "source" | "chunks">("rich");
const activeSheetIdx = ref(0);
const visibleLineLimit = ref(INITIAL_LINE_LIMIT);

watch(
  () => props.detail.asset.id,
  () => {
    viewMode.value = "rich";
    activeSheetIdx.value = 0;
    visibleLineLimit.value = INITIAL_LINE_LIMIT;
  }
);

const previewKind = computed(() => props.detail.preview?.kind || "fallback");
const isSvgAsset = computed(() => props.detail.asset.ext.toLowerCase() === ".svg");

const canInlineEdit = computed(
  () => props.detail.asset.openMode === "inline_edit" && props.detail.asset.indexStatus !== "missing_source"
);

const hasRichAndChunksToggle = computed(
  () =>
    props.detail.asset.indexStatus !== "error" &&
    (previewKind.value === "html" ||
      isSvgAsset.value ||
      (["pdf", "word_html"].includes(previewKind.value) && props.detail.chunks.length > 0))
);

const richTabLabel = computed(() => {
  if (previewKind.value === "pdf") return "原版视图";
  if (previewKind.value === "html") return "网页预览";
  if (isSvgAsset.value) return "图形视图";
  return "排版视图";
});

const streamUrl = computed(() =>
  window.myvibe.getAssetStreamUrl(props.detail.asset.id, props.detail.asset.fileMtimeMs)
);

const rawCodeSource = computed(() =>
  canInlineEdit.value ? props.inlineDraft : props.detail.preview?.text || ""
);

/** 对 SVG 剥离危险标签后构造 Data URI，不依赖底层协议 MIME 且内联编辑实时刷新图形 */
const imagePreviewSrc = computed(() => {
  if (isSvgAsset.value && rawCodeSource.value.trim()) {
    const cleanSvg = rawCodeSource.value
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/\s(href|xlink:href)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, "");
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;
  }
  return streamUrl.value;
});

const sheets = computed(() => props.detail.preview?.sheets || []);
const currentSheet = computed(() => sheets.value[activeSheetIdx.value] || sheets.value[0] || null);
const archiveEntries = computed(() => props.detail.preview?.archiveEntries || []);

const markdownHtml = computed(() => renderMarkdown(props.inlineDraft || props.detail.preview?.text || ""));

const sourceLines = computed(() => rawCodeSource.value.replace(/\r\n/g, "\n").split("\n"));
const totalLineCount = computed(() => (rawCodeSource.value ? sourceLines.value.length : 0));
const visibleSourceLines = computed(() => sourceLines.value.slice(0, visibleLineLimit.value));
const hasMoreLines = computed(() => totalLineCount.value > visibleLineLimit.value);

function toColumnLetters(index: number): string {
  let n = index + 1;
  let letters = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}
</script>
