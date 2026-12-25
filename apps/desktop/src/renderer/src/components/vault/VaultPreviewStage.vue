<template>
  <div ref="stageRootRef" class="vault-content-section">
    <VaultStageToolbar
      ref="toolbarRef"
      v-model:view-mode="viewMode"
      v-model:toc-open="tocOpen"
      :detail="detail"
      :preview-kind="previewKind"
      :current-sheet="currentSheet"
      :total-line-count="totalLineCount"
      :effective-query="effectiveQuery"
      :local-find-query="localFindQuery"
      :match-count="matchMarks.length"
      :active-match-idx="activeMatchIdx"
      :pdf-hit-pages="pdfHitPages"
      :active-pdf-page="activePdfPage"
      :supports-text-find="supportsTextFind"
      :editing-inline="editingInline"
      :is-direct-text="isDirectText"
      :can-inline-edit="canInlineEdit"
      :has-rich-and-chunks-toggle="hasRichAndChunksToggle"
      :rich-tab-label="richTabLabel"
      :is-svg-asset="isSvgAsset"
      :can-multimodal-analyze="canMultimodalAnalyze"
      :vision-models="visionModels"
      :default-vision-model="defaultVisionModel"
      :analyzing-multimodal="analyzingMultimodal"
      :has-doc-toc="hasDocToc"
      :toc-count="tocItems.length"
      :save-state="saveState"
      :is-dirty="isDirty"
      :md-edit-mode="mdEditMode"
      @open-chunks="openChunksView"
      @jump-pdf-page="jumpToPdfPage"
      @jump-pdf-chunks="jumpToPdfHighlightedChunks"
      @find-input="setFindQuery"
      @step-match="stepMatch"
      @clear-find="clearLocalFind"
      @toggle-editing="emit('toggle-editing')"
      @save-inline="emit('save-inline')"
      @set-md-edit-mode="setMdEditMode"
      @analyze-multimodal="(modelId) => emit('analyze-multimodal', modelId)"
    />

    <!-- 0. 文件损坏或解析异常提示 -->
    <div v-if="detail.asset.indexStatus === 'error'" class="alert-box danger">
      文件结构损坏或格式异常，无法解析内容预览。
    </div>

    <!-- 1a. Markdown 编辑态：无损折叠超长 base64 插图 + 顶部缩略图条 + 编辑/分屏切换 -->
    <div
      v-else-if="canInlineEdit && editingInline && previewKind === 'markdown'"
      class="vault-md-editor-shell"
    >
      <MarkdownImageBar
        :images="mdEditorImages"
        @locate="locateImageInMdEditor"
        @remove="removeImageFromMdEditor"
      />
      <div v-if="mdEditMode === 'split'" class="vault-md-split-grid">
        <textarea
          ref="mdEditorRef"
          :value="foldedMarkdownDraft"
          class="textarea code-editor-area vault-md-textarea"
          placeholder="在此输入或编辑 Markdown 内容（Ctrl+S 保存，长内嵌图片已折叠为单行占位符）..."
          @input="onMdTextareaInput"
        />
        <div class="inline-preview-box md-body vault-md-split-preview">
          <div v-if="markdownHtml.trim()" v-html="markdownHtml" />
          <div v-else class="empty-inline-hint">空文档</div>
        </div>
      </div>
      <textarea
        v-else
        ref="mdEditorRef"
        :value="foldedMarkdownDraft"
        class="textarea code-editor-area vault-md-textarea"
        placeholder="在此输入或编辑 Markdown 内容（Ctrl+S 保存，长内嵌图片已折叠为单行占位符）..."
        @input="onMdTextareaInput"
      />
    </div>

    <!-- 1b. 普通内联源码编辑态（纯文本等可直编文件打开即直接进入可编辑状态） -->
    <textarea
      v-else-if="(canInlineEdit && editingInline) || showDirectEditor"
      :value="inlineDraft"
      class="textarea code-editor-area"
      placeholder="在此直接输入或编辑文本内容，停顿即自动保存（Ctrl+S 立即保存）..."
      @input="emit('update:inlineDraft', ($event.target as HTMLTextAreaElement).value)"
    />

    <!-- 2. 统一分段只读文本浏览态 -->
    <VaultChunksViewer
      v-else-if="showChunksStage"
      :ref="bindHighlightHost"
      :detail="detail"
      :active-chunk-index="activeChunkIndex"
      :active-chunk-text="activeChunkText"
      @relocate="emit('relocate')"
      @remove="emit('remove')"
      @load-chunk="(idx) => emit('load-chunk', idx)"
      @notify="(msg, isError) => emit('notify', msg, isError)"
    />

    <!-- 3. HTML / SVG 源码查看态 -->
    <div v-else-if="viewMode === 'source' && rawCodeSource" :ref="bindHighlightHost" class="code-viewer-box">
      <div v-for="(line, idx) in visibleSourceLines" :key="idx" class="code-line">
        <span class="code-gutter">{{ idx + 1 }}</span>
        <span class="code-content">{{ line || ' ' }}</span>
      </div>
      <div v-if="hasMoreLines" class="code-more-bar">
        <span>已显示前 {{ visibleLineLimit }} / {{ totalLineCount }} 行</span>
        <button type="button" class="btn btn-sm" @click="visibleLineLimit += 1000">加载后续 1000 行</button>
      </div>
    </div>

    <!-- 4. PDF 内嵌阅读器（支持按搜索命中自动直达第 N 页） -->
    <div v-else-if="previewKind === 'pdf'" class="stage-frame-box">
      <iframe
        :key="`${detail.asset.id}-p${activePdfPage}`"
        :src="`${streamUrl}#page=${activePdfPage}&navpanes=0`"
        class="stage-iframe"
        title="PDF 文档预览"
      />
    </div>

    <!-- 5. Word (.docx / .doc / .rtf / .odt / .epub / .eml) 与演示文稿 (.pptx / .ppt / .odp) 富排版视图 -->
    <div v-else-if="previewKind === 'word_html' || previewKind === 'presentation'" class="doc-stage-with-toc">
      <div
        :ref="bindHighlightHost"
        class="inline-preview-box doc-paper"
        @scroll.passive="onDocScroll"
      >
        <div
          v-if="detail.preview?.html"
          class="md-body"
          :class="previewKind === 'presentation' ? 'ppt-deck-body' : 'word-body'"
          v-html="detail.preview.html"
        />
        <div v-else class="empty-inline-hint">暂无可提取文本内容，可点击右上「打开」查看原件</div>
      </div>
      <VaultDocTocRail
        v-if="tocItems.length >= 2 && tocOpen"
        :items="tocItems"
        :active-idx="activeTocIdx"
        @jump="scrollToTocHeading"
      />
    </div>

    <!-- 6. Excel / CSV 多工作表数据网格（自动切至命中工作表并高亮单元格） -->
    <VaultSpreadsheetViewer
      v-else-if="previewKind === 'spreadsheet'"
      :ref="bindHighlightHost"
      v-model:active-sheet-idx="activeSheetIdx"
      :sheets="sheets"
    />

    <!-- 7. HTML 零脚本沙箱渲染（注入纯静态文本高亮样式，零脚本风险） -->
    <div v-else-if="previewKind === 'html'" class="stage-frame-box">
      <iframe
        sandbox=""
        :srcdoc="highlightedHtmlSrcdoc"
        class="stage-iframe html-sandbox-frame"
        title="HTML 网页预览"
      />
    </div>

    <!-- 8. Markdown 渲染（长文档支持章节大纲联动跳转） -->
    <div v-else-if="previewKind === 'markdown'" class="doc-stage-with-toc">
      <div
        :ref="bindHighlightHost"
        class="inline-preview-box md-body"
        @scroll.passive="onDocScroll"
      >
        <div v-if="markdownHtml.trim()" v-html="markdownHtml" />
        <div v-else class="empty-inline-hint">空文档</div>
      </div>
      <VaultDocTocRail
        v-if="tocItems.length >= 2 && tocOpen"
        :items="tocItems"
        :active-idx="activeTocIdx"
        @jump="scrollToTocHeading"
      />
    </div>

    <!-- 9. 代码 / 纯文本 / XML 带行号分段视图 -->
    <div v-else-if="previewKind === 'code'" :ref="bindHighlightHost" class="code-viewer-box">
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
    <div v-else-if="previewKind === 'archive'" :ref="bindHighlightHost" class="sheet-table-wrap">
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

    <!-- 11. 图片与 SVG 矢量图全高预览 -->
    <div v-else-if="previewKind === 'image'" class="image-stage-box">
      <img
        :src="imagePreviewSrc"
        :alt="detail.asset.title"
        class="image-stage-img"
        data-tip="点击放大查看原图"
        @click="openImageLightbox"
      />
    </div>

    <!-- 12. 源文件失联且无索引分段 -->
    <div
      v-else-if="detail.asset.indexStatus === 'missing_source'"
      class="empty-state missing-source-empty"
    >
      <div class="empty-icon-well"><LineIcon name="alert" :size="22" /></div>
      <div>源文件已移动或被删除</div>
      <div class="missing-source-path">{{ detail.asset.resolvedPath }}</div>
      <div class="missing-source-actions">
        <button type="button" class="btn btn-sm btn-primary" @click="emit('relocate')">重新关联原件</button>
        <button type="button" class="btn btn-sm btn-danger" @click="emit('remove')">移除记录</button>
      </div>
    </div>

    <!-- 13. 兜底空预览提示 -->
    <div v-else class="inline-preview-box empty-inline-hint">
      当前格式暂不支持直接渲染正文，可点击右上「打开」调用本地应用查看
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 文件台多格式全高富预览舞台（分发器）：
 * - 顶部工具栏、电子表格、分段查看分别拆至 `VaultStageToolbar` / `VaultSpreadsheetViewer` / `VaultChunksViewer`
 * - 文内高亮、查找步进、标题大纲与滚动联动在 `useStageHighlightAndToc` 中
 * - 本组件负责按预览类型分发，并内置 Markdown / 代码 / PDF / HTML / 图片 / 归档的渲染与 Markdown 内联编辑
 * - 内置全局联动的文内关键词查找（Ctrl+F）、Ctrl+S 保存，对 PDF 提供高亮原文分段直达
 */
import type { GatewayModelInfo, VaultFileDetail } from "@myvibe/core";
import { computed, nextTick, ref, watch } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import { buildSearchRegex, extractSearchTerms } from "../../utils/highlight.js";
import { formatFileSize } from "../../utils/i18nLabels.js";
import { openGlobalLightbox, type LightboxImageItem } from "../../utils/lightboxBus.js";
import { getUiSessionState, patchUiSessionState } from "../../utils/uiSessionStore.js";
import { useScrollAnchor } from "../../utils/useScrollAnchor.js";
import MarkdownImageBar from "../common/MarkdownImageBar.vue";
import LineIcon from "../icons/LineIcon.vue";
import VaultChunksViewer from "./VaultChunksViewer.vue";
import VaultDocTocRail from "./VaultDocTocRail.vue";
import VaultSpreadsheetViewer from "./VaultSpreadsheetViewer.vue";
import VaultStageToolbar from "./VaultStageToolbar.vue";
import { useStageHighlightAndToc } from "./useStageHighlightAndToc.js";
import { useStageMarkdownEditor } from "./useStageMarkdownEditor.js";

const INITIAL_LINE_LIMIT = 800;

const props = withDefaults(
  defineProps<{
    detail: VaultFileDetail;
    searchQuery?: string;
    matchedLocator?: string;
    editingInline: boolean;
    isDirectText?: boolean;
    saveState?: "idle" | "saving" | "saved";
    isDirty?: boolean;
    analyzingMultimodal?: boolean;
    multimodalDoneSeq?: number;
    visionModels?: GatewayModelInfo[];
    defaultVisionModel?: string;
    inlineDraft: string;
    activeChunkIndex: number | null;
    activeChunkText: string;
    galleryImages?: LightboxImageItem[];
  }>(),
  {
    searchQuery: "",
    matchedLocator: "",
    isDirectText: false,
    saveState: "idle",
    isDirty: false,
    analyzingMultimodal: false,
    multimodalDoneSeq: 0,
    visionModels: () => [],
    defaultVisionModel: "",
    galleryImages: () => []
  }
);

const emit = defineEmits<{
  (e: "toggle-editing"): void;
  (e: "save-inline"): void;
  (e: "relocate"): void;
  (e: "remove"): void;
  (e: "load-chunk", chunkIndex: number): void;
  (e: "analyze-multimodal", modelId?: string): void;
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "update:inlineDraft", value: string): void;
}>();

const stageRootRef = ref<HTMLElement | null>(null);
const savedVault = getUiSessionState().vault;
const toolbarRef = ref<InstanceType<typeof VaultStageToolbar> | null>(null);

const {
  mdEditorRef,
  mdEditMode,
  setMdEditMode,
  foldedMarkdownDraft,
  mdEditorImages,
  markdownHtml,
  onMdTextareaInput,
  locateImageInMdEditor,
  removeImageFromMdEditor,
  resetImageVault
} = useStageMarkdownEditor({
  assetId: () => props.detail.asset.id,
  fileMtimeMs: () => props.detail.asset.fileMtimeMs,
  inlineDraft: () => props.inlineDraft,
  previewText: () => props.detail.preview?.text || "",
  updateDraft: (value) => emit("update:inlineDraft", value)
});

const viewMode = ref<"rich" | "source" | "chunks">("rich");
const activeSheetIdx = ref(0);
const activePdfPage = ref(savedVault?.activePdfPage || 1);
const visibleLineLimit = ref(INITIAL_LINE_LIMIT);

const previewKind = computed(() => props.detail.preview?.kind || "fallback");
const showChunksStage = computed(
  () =>
    viewMode.value === "chunks" ||
    (previewKind.value === "fallback" && props.detail.chunks.length > 0)
);
const isSvgAsset = computed(() => props.detail.asset.ext.toLowerCase() === ".svg");

const previewScrollRef = ref<HTMLElement | null>(null);
useScrollAnchor(
  () => `vault:preview:${props.detail.asset?.id || ""}`,
  previewScrollRef
);

/** 主预览/分段滚动容器随预览分支重建，挂载与切换后同步绑定实际滚动元素 */
watch(
  [stageRootRef, previewKind, viewMode, showChunksStage, () => props.detail.asset.id],
  async () => {
    await nextTick();
    previewScrollRef.value =
      stageRootRef.value?.querySelector<HTMLElement>(
        ".chunk-scroll-box, .inline-preview-box, .code-viewer-box, .sheet-table-wrap"
      ) || null;
  },
  { immediate: true }
);

watch(activePdfPage, (page) => {
  if (previewKind.value === "pdf") {
    patchUiSessionState({ vault: { activePdfPage: page } });
  }
});

const canInlineEdit = computed(
  () => props.detail.asset.openMode === "inline_edit" && props.detail.asset.indexStatus !== "missing_source"
);

const canMultimodalAnalyze = computed(() => {
  if (props.detail.asset.indexStatus === "missing_source" || props.detail.asset.indexStatus === "error") {
    return false;
  }
  const isPptxVisionCapable = [".pptx", ".ppsx", ".potx"].includes(
    props.detail.asset.ext.toLowerCase()
  );
  return (
    (previewKind.value === "image" && !isSvgAsset.value) ||
    previewKind.value === "pdf" ||
    isPptxVisionCapable
  );
});

const hasRichAndChunksToggle = computed(
  () =>
    props.detail.asset.indexStatus !== "error" &&
    (previewKind.value === "html" ||
      isSvgAsset.value ||
      (previewKind.value === "image" && !isSvgAsset.value && props.detail.chunks.length > 0) ||
      (["pdf", "word_html", "presentation"].includes(previewKind.value) && props.detail.chunks.length > 0))
);

const richTabLabel = computed(() => {
  if (previewKind.value === "pdf") return "原版视图";
  if (previewKind.value === "presentation") return "幻灯片视图";
  if (previewKind.value === "html") return "网页预览";
  if (isSvgAsset.value) return "图形视图";
  if (previewKind.value === "image") return "图片视图";
  return "排版视图";
});

const streamUrl = computed(() =>
  window.myvibe.getAssetStreamUrl(props.detail.asset.id, props.detail.asset.fileMtimeMs)
);

const rawCodeSource = computed(() =>
  canInlineEdit.value ? props.inlineDraft : props.detail.preview?.text || ""
);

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

const sourceLines = computed(() => rawCodeSource.value.replace(/\r\n/g, "\n").split("\n"));
const totalLineCount = computed(() => (rawCodeSource.value ? sourceLines.value.length : 0));
const visibleSourceLines = computed(() => sourceLines.value.slice(0, visibleLineLimit.value));
const hasMoreLines = computed(() => totalLineCount.value > visibleLineLimit.value);

const {
  bindHighlightHost,
  localFindQuery,
  effectiveQuery,
  showDirectEditor,
  matchMarks,
  activeMatchIdx,
  tocItems,
  tocOpen,
  activeTocIdx,
  hasDocToc,
  extractDomHeadings,
  scrollToTocHeading,
  onDocScroll,
  stepMatch,
  clearLocalFind,
  setFindQuery,
  refreshStageHighlights
} = useStageHighlightAndToc({
  searchQuery: () => props.searchQuery,
  matchedLocator: () => props.matchedLocator,
  editingInline: () => props.editingInline,
  isDirectText: () => props.isDirectText,
  previewKind,
  viewMode,
  visibleLineLimit,
  sourceLines,
  sheets,
  activeSheetIdx
});

const supportsTextFind = computed(() => {
  if (props.detail.asset.indexStatus === "error") return false;
  if (viewMode.value === "chunks" || viewMode.value === "source") return true;
  return ["word_html", "presentation", "spreadsheet", "markdown", "code", "archive"].includes(
    previewKind.value
  );
});

/** 在零脚本 HTML 沙箱预览中仅对标签外的纯文本注入 `<mark>` 高亮，不破坏 HTML 标签属性 */
const highlightedHtmlSrcdoc = computed(() => {
  const rawHtml = props.detail.preview?.html || "";
  if (!rawHtml || !effectiveQuery.value) return rawHtml;
  const regex = buildSearchRegex(effectiveQuery.value);
  if (!regex) return rawHtml;

  const styleTag =
    "<style>mark.hl-mark{background:#fef08a;color:#121721;padding:0 2px;border-radius:3px;font-weight:600;}</style>";
  const highlighted = rawHtml.replace(/(>[^<]+<)/g, (segment) => {
    const inner = segment.slice(1, -1);
    return `>${inner.replace(regex, '<mark class="hl-mark">$1</mark>')}<`;
  });
  return `${styleTag}${highlighted}`;
});

const pdfMatchingChunks = computed(() => {
  const terms = extractSearchTerms(effectiveQuery.value).map((t) => t.toLowerCase());
  if (terms.length === 0) return [];
  return props.detail.chunks.filter((c) => {
    const hay = `${c.locator} ${c.preview}`.toLowerCase();
    return terms.some((t) => hay.includes(t));
  });
});

function parsePageFromLocator(loc?: string): number | null {
  const m = String(loc || "").match(/^Page\s+(\d+)/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 1 ? n : null;
}

const pdfHitPages = computed<Array<{ page: number; chunkIndex: number }>>(() => {
  const seen = new Set<number>();
  const out: Array<{ page: number; chunkIndex: number }> = [];
  const primaryPage = parsePageFromLocator(props.matchedLocator);
  if (primaryPage) {
    const chunk = props.detail.chunks.find((c) => parsePageFromLocator(c.locator) === primaryPage);
    seen.add(primaryPage);
    out.push({ page: primaryPage, chunkIndex: chunk ? chunk.chunkIndex : 0 });
  }
  for (const c of pdfMatchingChunks.value) {
    const p = parsePageFromLocator(c.locator);
    if (p && !seen.has(p)) {
      seen.add(p);
      out.push({ page: p, chunkIndex: c.chunkIndex });
    }
  }
  return out.sort((a, b) => a.page - b.page);
});

function jumpToPdfPage(pageNum: number) {
  activePdfPage.value = Math.max(1, pageNum);
}

function openChunksView() {
  viewMode.value = "chunks";
  if (props.detail.chunks.length > 0 && props.activeChunkIndex === null) {
    emit("load-chunk", props.detail.chunks[0].chunkIndex);
  }
}

function jumpToPdfHighlightedChunks() {
  viewMode.value = "chunks";
  const targetHit =
    pdfMatchingChunks.value.find((c) => parsePageFromLocator(c.locator) === activePdfPage.value) ||
    pdfMatchingChunks.value[0];
  if (targetHit) {
    emit("load-chunk", targetHit.chunkIndex);
  }
}

watch(showChunksStage, (active) => {
  if (
    active &&
    props.activeChunkIndex === null &&
    props.detail.chunks.length > 0 &&
    props.detail.chunks[0].locator.startsWith("多模态解析")
  ) {
    emit("load-chunk", props.detail.chunks[0].chunkIndex);
  }
});

watch(
  () => props.searchQuery,
  (nextQ) => {
    localFindQuery.value = nextQ || "";
    if (previewKind.value === "pdf") {
      activePdfPage.value = parsePageFromLocator(props.matchedLocator) || pdfHitPages.value[0]?.page || 1;
    }
    void refreshStageHighlights(true);
  }
);

watch(
  () => props.matchedLocator,
  (loc) => {
    if (previewKind.value === "pdf") {
      const p = parsePageFromLocator(loc);
      if (p) activePdfPage.value = p;
    } else {
      void refreshStageHighlights(true);
    }
  }
);

watch(
  () => props.detail.asset.id,
  (nextId, prevId) => {
    if (prevId && nextId !== prevId) {
      resetImageVault();
    }
    const autoShowParsedChunks =
      previewKind.value === "image" &&
      !isSvgAsset.value &&
      props.detail.chunks.length > 0 &&
      Boolean(props.searchQuery.trim());
    viewMode.value = autoShowParsedChunks ? "chunks" : "rich";
    activeSheetIdx.value = 0;
    visibleLineLimit.value = INITIAL_LINE_LIMIT;
    activeTocIdx.value = 0;
    localFindQuery.value = props.searchQuery || "";
    const restoredPdfPage =
      previewKind.value === "pdf" && savedVault?.selectedId === nextId
        ? savedVault?.activePdfPage
        : undefined;
    activePdfPage.value =
      parsePageFromLocator(props.matchedLocator) || pdfHitPages.value[0]?.page || restoredPdfPage || 1;
    if (previewKind.value === "pdf") {
      patchUiSessionState({ vault: { activePdfPage: activePdfPage.value } });
    }
    if (autoShowParsedChunks) {
      emit("load-chunk", 0);
    }
    void extractDomHeadings();
    void refreshStageHighlights(true);
  },
  { immediate: true }
);

watch(
  () => props.multimodalDoneSeq,
  (seq, prev) => {
    if (!seq || seq === prev) return;
    if (props.detail.chunks.length > 0) {
      viewMode.value = "chunks";
      const mmChunk =
        props.detail.chunks.find((c) => c.locator.startsWith("多模态解析")) || props.detail.chunks[0];
      emit("load-chunk", mmChunk.chunkIndex);
    }
  }
);

watch(
  [
    viewMode,
    activeSheetIdx,
    visibleLineLimit,
    () => props.activeChunkText,
    () => props.editingInline,
    markdownHtml,
    () => props.detail.preview?.html
  ],
  () => {
    void extractDomHeadings();
    void refreshStageHighlights(false);
  }
);

function openImageLightbox() {
  const currentUrl = streamUrl.value;
  const baseList = props.galleryImages || [];
  const foundIdx = baseList.findIndex((item) => item.src === currentUrl);
  if (foundIdx >= 0) {
    const list = isSvgAsset.value
      ? baseList.map((item, i) => (i === foundIdx ? { ...item, src: imagePreviewSrc.value } : item))
      : baseList;
    openGlobalLightbox(list, foundIdx);
    return;
  }
  const currentItem: LightboxImageItem = {
    src: imagePreviewSrc.value,
    title: props.detail.asset.title,
    sub: props.detail.asset.formatLabel || props.detail.asset.ext
  };
  openGlobalLightbox([currentItem, ...baseList], 0);
}

function onWindowKeyDown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    if (canInlineEdit.value && (props.editingInline || showDirectEditor.value)) {
      e.preventDefault();
      emit("save-inline");
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
    if (supportsTextFind.value && (!props.editingInline || props.isDirectText)) {
      e.preventDefault();
      toolbarRef.value?.focusFind();
    }
  }
}

useActiveDomListeners(() => {
  window.addEventListener("keydown", onWindowKeyDown);
  return () => {
    window.removeEventListener("keydown", onWindowKeyDown);
  };
});
</script>
