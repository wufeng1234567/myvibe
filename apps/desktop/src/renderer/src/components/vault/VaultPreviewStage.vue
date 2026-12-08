<template>
  <div ref="stageRootRef" class="vault-content-section">
    <!-- 顶部轻量模式与页内高亮查找栏 -->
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
          v-else-if="detail.asset.indexStatus === 'missing_source'"
          class="badge danger"
        >
          原件失联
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

        <!-- PDF 原版视图下：提供命中页码直达胶囊 + 一键切换高亮原文定位 -->
        <div
          v-if="previewKind === 'pdf' && viewMode === 'rich' && effectiveQuery && pdfHitPages.length > 0"
          class="pdf-hit-nav-wrap"
        >
          <span class="pdf-hit-label">命中页码</span>
          <button
            v-for="hp in pdfHitPages.slice(0, 6)"
            :key="hp.page"
            type="button"
            class="pdf-hit-page-pill"
            :class="{ active: activePdfPage === hp.page }"
            :title="`直达第 ${hp.page} 页`"
            @click="jumpToPdfPage(hp.page)"
          >
            P.{{ hp.page }}
          </button>
          <button
            type="button"
            class="pdf-hit-jump-pill"
            @click="jumpToPdfHighlightedChunks"
          >
            正文分段高亮 ({{ pdfHitPages.length }})
          </button>
        </div>
      </div>

      <div class="preview-mode-group">
        <!-- 页内查找与高亮上下跳转控件（自动继承左侧搜索词，也可按 Ctrl+F 随时查找当前文档） -->
        <div v-if="supportsTextFind && (!editingInline || isDirectText)" class="stage-find-bar">
          <LineIcon name="search" :size="12" />
          <input
            ref="findInputRef"
            :value="localFindQuery"
            type="text"
            class="stage-find-input"
            placeholder="文内查找 (Ctrl+F)..."
            @compositionstart="findComposing = true"
            @compositionend="onFindCompositionEnd(($event.target as HTMLInputElement).value)"
            @input="onFindInput(($event.target as HTMLInputElement).value)"
            @keydown.enter.exact.prevent="stepMatch(1)"
            @keydown.enter.shift.prevent="stepMatch(-1)"
          />
          <template v-if="effectiveQuery">
            <span class="stage-find-count" :class="{ 'is-zero': matchMarks.length === 0 }">
              {{ matchMarks.length > 0 ? `${activeMatchIdx + 1}/${matchMarks.length}` : '0 处' }}
            </span>
            <button
              type="button"
              class="stage-find-nav"
              :disabled="matchMarks.length === 0"
              title="上一处 (Shift+Enter)"
              @click="stepMatch(-1)"
            >
              <LineIcon name="chevron-up" :size="12" />
            </button>
            <button
              type="button"
              class="stage-find-nav"
              :disabled="matchMarks.length === 0"
              title="下一处 (Enter)"
              @click="stepMatch(1)"
            >
              <LineIcon name="chevron-down" :size="12" />
            </button>
            <button
              type="button"
              class="stage-find-nav"
              title="清除文内高亮"
              @click="clearLocalFind"
            >
              <LineIcon name="x" :size="11" />
            </button>
          </template>
        </div>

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
              @click="openChunksView"
            >
              {{ previewKind === 'image' ? `解析文本 (${detail.chunks.length})` : `分段 (${detail.chunks.length})` }}
            </button>
          </div>
        </template>

        <div v-if="canMultimodalAnalyze" class="vision-analyze-group">
          <select
            v-if="visionModels.length > 0"
            v-model="selectedVisionModel"
            class="vision-model-select"
            :disabled="analyzingMultimodal"
            title="选择多模态大模型（来自 Magpie 网关）"
          >
            <option v-for="vm in visionModels" :key="vm.id" :value="vm.id">
              {{ vm.displayName }} ({{ vm.providerGroup }})
            </option>
          </select>
          <button
            type="button"
            class="btn btn-sm"
            :disabled="analyzingMultimodal"
            title="调用 Magpie 统一多模态大模型识别文字、公式与图表并建立全文检索"
            @click="$emit('analyze-multimodal', selectedVisionModel)"
          >
            <LineIcon name="sparkles" :size="13" />
            <span>{{ analyzingMultimodal ? '解析中…' : '多模态解析' }}</span>
          </button>
        </div>

        <button
          v-if="hasDocToc"
          type="button"
          class="btn btn-sm"
          :class="{ 'is-menu-open': tocOpen }"
          title="显示或收起文档章节大纲"
          @click="tocOpen = !tocOpen"
        >
          <LineIcon name="list-tree" :size="13" />
          <span>大纲 ({{ tocItems.length }})</span>
        </button>

        <!-- 文本/代码打开即直接编辑：无需点击「编辑」按钮；仅在查找高亮态提供一键切回编辑，并显示无感自动保存状态 -->
        <template v-if="isDirectText">
          <span v-if="saveState === 'saving'" class="save-state-hint">保存中…</span>
          <button
            v-else-if="isDirty"
            type="button"
            class="btn btn-sm btn-primary"
            title="立即保存 (Ctrl+S)"
            @click="$emit('save-inline')"
          >
            保存
          </button>
          <span v-else-if="saveState === 'saved'" class="save-state-hint is-ok">已自动保存</span>
          <button
            v-if="effectiveQuery"
            type="button"
            class="btn btn-sm"
            @click="clearLocalFind"
          >
            <LineIcon name="edit" :size="14" />
            <span>直接编辑</span>
          </button>
        </template>

        <template v-else-if="canInlineEdit">
          <div v-if="previewKind === 'markdown' && editingInline" class="seg-group" role="tablist" aria-label="文档编辑视图">
            <button
              type="button"
              class="seg-btn"
              :class="{ active: mdEditMode === 'edit' }"
              data-tip="仅编辑 Markdown 正文"
              @click="setMdEditMode('edit')"
            >
              编辑
            </button>
            <button
              type="button"
              class="seg-btn"
              :class="{ active: mdEditMode === 'split' }"
              data-tip="左侧编辑右侧实时预览"
              @click="setMdEditMode('split')"
            >
              <LineIcon name="columns" :size="12" />
              <span>分屏</span>
            </button>
            <button
              type="button"
              class="seg-btn"
              data-tip="退出编辑返回阅读视图"
              @click="$emit('toggle-editing')"
            >
              预览
            </button>
          </div>
          <button v-else type="button" class="btn btn-sm" @click="$emit('toggle-editing')">
            <LineIcon :name="editingInline ? 'eye' : 'edit'" :size="14" />
            <span>{{ editingInline ? '预览' : '编辑' }}</span>
          </button>
          <button
            v-if="editingInline"
            type="button"
            class="btn btn-sm btn-primary"
            data-tip="保存正文修改 (Ctrl+S)"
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
      @input="$emit('update:inlineDraft', ($event.target as HTMLTextAreaElement).value)"
    />

    <!-- 2. 统一分段只读文本浏览态（含多模态 Markdown 富渲染、一键复制全文与兜底分段） -->
    <div v-else-if="showChunksStage" ref="highlightHostRef" class="chunk-scroll-box">
      <div
        v-if="detail.asset.indexStatus === 'missing_source'"
        class="alert-box warn missing-source-banner"
      >
        <span>源文件已移动或被删除，当前仅展示缓存的索引分段。</span>
        <div class="missing-source-actions">
          <button type="button" class="btn btn-sm" @click="$emit('relocate')">重新关联</button>
          <button type="button" class="btn btn-sm btn-danger" @click="$emit('remove')">移除记录</button>
        </div>
      </div>
      <div
        v-for="chunk in detail.chunks"
        :key="chunk.chunkIndex"
        class="item-card"
        @click="$emit('load-chunk', chunk.chunkIndex)"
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

    <!-- 3. HTML / SVG 源码查看态 -->
    <div v-else-if="viewMode === 'source' && rawCodeSource" ref="highlightHostRef" class="code-viewer-box">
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
        ref="highlightHostRef"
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
      <aside v-if="tocItems.length >= 2 && tocOpen" class="doc-toc-rail" aria-label="文档大纲">
        <div class="doc-toc-title">文档目录</div>
        <button
          v-for="item in tocItems"
          :key="item.idx"
          type="button"
          class="doc-toc-item"
          :class="[`is-l${item.level}`, { active: activeTocIdx === item.idx }]"
          :title="item.text"
          @click="scrollToTocHeading(item.idx)"
        >
          {{ item.text }}
        </button>
      </aside>
    </div>

    <!-- 6. Excel / CSV 多工作表数据网格（自动切至命中工作表并高亮单元格） -->
    <div v-else-if="previewKind === 'spreadsheet'" ref="highlightHostRef" class="sheet-stage">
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
      <div v-if="currentSheet && (currentSheet.rows.length > 0 || currentSheet.charts?.length)" class="sheet-table-wrap">
        <!-- Excel 工作表内嵌统计图表画廊（柱状图/折线图/饼图/面积图/散点图矢量渲染） -->
        <div v-if="currentSheet.charts && currentSheet.charts.length > 0" class="sheet-charts-grid">
          <div
            v-for="(ch, cIdx) in currentSheet.charts"
            :key="`${ch.title}-${cIdx}`"
            class="sheet-chart-card"
            v-html="ch.svg"
          />
        </div>
        <table v-if="currentSheet.rows.length > 0" class="sheet-table">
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
              <template v-for="(cell, cIdx) in row" :key="cIdx">
                <td
                  v-if="!isMergedCoveredCell(rIdx, cIdx)"
                  :rowspan="getMergeSpan(rIdx, cIdx)?.rowspan"
                  :colspan="getMergeSpan(rIdx, cIdx)?.colspan"
                  :class="{ 'merged-cell': Boolean(getMergeSpan(rIdx, cIdx)) }"
                >
                  {{ cell }}
                </td>
              </template>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="inline-preview-box empty-inline-hint">当前工作表为空</div>
    </div>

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
        ref="highlightHostRef"
        class="inline-preview-box md-body"
        @scroll.passive="onDocScroll"
      >
        <div v-if="markdownHtml.trim()" v-html="markdownHtml" />
        <div v-else class="empty-inline-hint">空文档</div>
      </div>
      <aside v-if="tocItems.length >= 2 && tocOpen" class="doc-toc-rail" aria-label="文档大纲">
        <div class="doc-toc-title">文档目录</div>
        <button
          v-for="item in tocItems"
          :key="item.idx"
          type="button"
          class="doc-toc-item"
          :class="[`is-l${item.level}`, { active: activeTocIdx === item.idx }]"
          :title="item.text"
          @click="scrollToTocHeading(item.idx)"
        >
          {{ item.text }}
        </button>
      </aside>
    </div>

    <!-- 9. 代码 / 纯文本 / XML 带行号分段视图 -->
    <div v-else-if="previewKind === 'code'" ref="highlightHostRef" class="code-viewer-box">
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
    <div v-else-if="previewKind === 'archive'" ref="highlightHostRef" class="sheet-table-wrap">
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
        <button type="button" class="btn btn-sm btn-primary" @click="$emit('relocate')">重新关联原件</button>
        <button type="button" class="btn btn-sm btn-danger" @click="$emit('remove')">移除记录</button>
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
 * 文件台多格式全高富预览舞台：
 * - 所有容器自适应撑满 100% 视口高度
 * - 内置全局联动的文内关键词查找（Ctrl+F）、真实 DOM 高亮标记（`<mark>`）与上下处定位跳转
 * - 对多工作表 Excel 自动切至命中 Sheet，对超长代码自动展开至命中行，对 PDF 提供高亮原文分段直达
 */
import type { GatewayModelInfo, VaultFileDetail } from "@myvibe/core";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import {
  applyDomTextHighlights,
  buildSearchRegex,
  clearDomTextHighlights,
  extractSearchTerms
} from "../../utils/highlight.js";
import { formatFileSize } from "../../utils/i18nLabels.js";
import { openGlobalLightbox, type LightboxImageItem } from "../../utils/lightboxBus.js";
import { renderMarkdown } from "../../utils/markdown.js";
import {
  createMarkdownImageVault,
  extractMarkdownEditorImages,
  foldMarkdownInlineImages,
  locateTextRangeInTextarea,
  removeMarkdownImageRange,
  unfoldMarkdownInlineImages,
  type MarkdownEditorImageItem
} from "../../utils/markdownImageCodec.js";
import MarkdownImageBar from "../common/MarkdownImageBar.vue";
import LineIcon from "../icons/LineIcon.vue";

const INITIAL_LINE_LIMIT = 800;

interface DocTocItem {
  idx: number;
  level: 1 | 2 | 3;
  text: string;
}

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

const selectedVisionModel = ref(props.defaultVisionModel || "");
watch(
  () => [props.defaultVisionModel, props.visionModels] as const,
  ([defId, list]) => {
    if (!selectedVisionModel.value || !list.some((m) => m.id === selectedVisionModel.value)) {
      selectedVisionModel.value =
        (defId && list.some((m) => m.id === defId) ? defId : list[0]?.id) || "";
    }
  },
  { immediate: true }
);

const stageRootRef = ref<HTMLElement | null>(null);
const highlightHostRef = ref<HTMLElement | null>(null);
const findInputRef = ref<HTMLInputElement | null>(null);
const mdEditorRef = ref<HTMLTextAreaElement | null>(null);

type VaultMdEditMode = "edit" | "split";
const VAULT_MD_EDIT_MODE_KEY = "myvibe:vault-md:edit-mode";

function loadVaultMdEditMode(): VaultMdEditMode {
  try {
    const raw = localStorage.getItem(VAULT_MD_EDIT_MODE_KEY);
    if (raw === "edit" || raw === "split") return raw;
  } catch {
    // 忽略本地存储读取异常
  }
  return "split";
}

const mdEditMode = ref<VaultMdEditMode>(loadVaultMdEditMode());
function setMdEditMode(mode: VaultMdEditMode) {
  mdEditMode.value = mode;
  try {
    localStorage.setItem(VAULT_MD_EDIT_MODE_KEY, mode);
  } catch {
    // 忽略本地存储写入异常
  }
}

const mdImageVault = createMarkdownImageVault();

const viewMode = ref<"rich" | "source" | "chunks">("rich");
const activeSheetIdx = ref(0);
const activePdfPage = ref(1);
const visibleLineLimit = ref(INITIAL_LINE_LIMIT);
const tocItems = ref<DocTocItem[]>([]);
const tocOpen = ref(typeof window === "undefined" ? true : window.innerWidth >= 900);
const activeTocIdx = ref(0);

const localFindQuery = ref(props.searchQuery || "");
const findComposing = ref(false);
const matchMarks = ref<HTMLElement[]>([]);
const activeMatchIdx = ref(0);
const copiedChunkIdx = ref<number | null>(null);
let chunkCopyTimer: number | undefined;

const previewKind = computed(() => props.detail.preview?.kind || "fallback");
const showChunksStage = computed(
  () =>
    viewMode.value === "chunks" ||
    (previewKind.value === "fallback" && props.detail.chunks.length > 0)
);
const isSvgAsset = computed(() => props.detail.asset.ext.toLowerCase() === ".svg");
const hasDocToc = computed(
  () =>
    !props.editingInline &&
    viewMode.value === "rich" &&
    ["word_html", "presentation", "markdown"].includes(previewKind.value) &&
    tocItems.value.length >= 2
);

const supportsTextFind = computed(() => {
  if (props.detail.asset.indexStatus === "error") return false;
  if (viewMode.value === "chunks" || viewMode.value === "source") return true;
  return ["word_html", "presentation", "spreadsheet", "markdown", "code", "archive"].includes(
    previewKind.value
  );
});

const effectiveQuery = computed(() => localFindQuery.value.trim());

const showDirectEditor = computed(() => Boolean(props.isDirectText) && !effectiveQuery.value);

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

/** 构建当前工作表的合并单元格索引，实现真实跨行跨列 `rowspan` / `colspan` 表格还原 */
const sheetMergeIndex = computed(() => {
  const anchors = new Map<string, { rowspan: number; colspan: number }>();
  const covered = new Set<string>();
  const merges = currentSheet.value?.merges || [];
  for (const m of merges) {
    anchors.set(`${m.r}:${m.c}`, { rowspan: m.rowspan, colspan: m.colspan });
    for (let r = m.r; r < m.r + m.rowspan; r += 1) {
      for (let c = m.c; c < m.c + m.colspan; c += 1) {
        if (r === m.r && c === m.c) continue;
        covered.add(`${r}:${c}`);
      }
    }
  }
  return { anchors, covered };
});

function isMergedCoveredCell(rIdx: number, cIdx: number): boolean {
  return sheetMergeIndex.value.covered.has(`${rIdx}:${cIdx}`);
}

function getMergeSpan(rIdx: number, cIdx: number): { rowspan: number; colspan: number } | undefined {
  return sheetMergeIndex.value.anchors.get(`${rIdx}:${cIdx}`);
}

function resolveVaultMarkdownImageSrc(src: string): string {
  const resolver = window.myvibe?.getVaultRelativeImageUrl;
  if (typeof resolver === "function") {
    return resolver(props.detail.asset.id, src, props.detail.asset.fileMtimeMs);
  }
  return src;
}

const foldedMarkdownDraft = computed(() =>
  foldMarkdownInlineImages(props.inlineDraft || "", mdImageVault)
);

const mdEditorImages = computed(() =>
  extractMarkdownEditorImages(foldedMarkdownDraft.value, mdImageVault, resolveVaultMarkdownImageSrc)
);

function onMdTextareaInput(e: Event) {
  const el = e.target as HTMLTextAreaElement;
  emit("update:inlineDraft", unfoldMarkdownInlineImages(el.value, mdImageVault));
}

function locateImageInMdEditor(item: MarkdownEditorImageItem) {
  locateTextRangeInTextarea(mdEditorRef.value, foldedMarkdownDraft.value, item.startOffset, item.endOffset);
}

function removeImageFromMdEditor(item: MarkdownEditorImageItem) {
  const nextFolded = removeMarkdownImageRange(foldedMarkdownDraft.value, item.startOffset, item.endOffset);
  emit("update:inlineDraft", unfoldMarkdownInlineImages(nextFolded, mdImageVault));
}

const markdownHtml = computed(() =>
  renderMarkdown(props.inlineDraft || props.detail.preview?.text || "", {
    resolveImageSrc: resolveVaultMarkdownImageSrc
  })
);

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

const sourceLines = computed(() => rawCodeSource.value.replace(/\r\n/g, "\n").split("\n"));
const totalLineCount = computed(() => (rawCodeSource.value ? sourceLines.value.length : 0));
const visibleSourceLines = computed(() => sourceLines.value.slice(0, visibleLineLimit.value));
const hasMoreLines = computed(() => totalLineCount.value > visibleLineLimit.value);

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

function jumpToPdfHighlightedChunks() {
  viewMode.value = "chunks";
  const targetHit =
    pdfMatchingChunks.value.find((c) => parsePageFromLocator(c.locator) === activePdfPage.value) ||
    pdfMatchingChunks.value[0];
  if (targetHit) {
    emit("load-chunk", targetHit.chunkIndex);
  }
}

async function extractDomHeadings() {
  await nextTick();
  if (
    props.editingInline ||
    viewMode.value !== "rich" ||
    !["word_html", "presentation", "markdown"].includes(previewKind.value)
  ) {
    tocItems.value = [];
    return;
  }
  const host = highlightHostRef.value;
  if (!host) {
    tocItems.value = [];
    return;
  }
  const nodes = Array.from(host.querySelectorAll("h1, h2, h3"));
  const items: DocTocItem[] = [];
  nodes.forEach((node) => {
    const text = (node.textContent || "").replace(/\s+/g, " ").trim();
    if (!text) return;
    const idx = items.length;
    const tag = node.tagName.toUpperCase();
    const level: 1 | 2 | 3 = tag === "H1" ? 1 : tag === "H2" ? 2 : 3;
    node.setAttribute("data-toc-idx", String(idx));
    items.push({ idx, level, text });
  });
  tocItems.value = items;
  if (activeTocIdx.value >= items.length) activeTocIdx.value = 0;
}

function scrollToTocHeading(idx: number) {
  activeTocIdx.value = idx;
  const host = highlightHostRef.value;
  if (!host) return;
  const el = host.querySelector(`[data-toc-idx="${idx}"]`);
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function onDocScroll() {
  const host = highlightHostRef.value;
  if (!host || tocItems.value.length < 2) return;
  const hostTop = host.getBoundingClientRect().top;
  let current = 0;
  for (const item of tocItems.value) {
    const el = host.querySelector(`[data-toc-idx="${item.idx}"]`);
    if (!el) continue;
    if (el.getBoundingClientRect().top - hostTop <= 56) {
      current = item.idx;
    } else {
      break;
    }
  }
  activeTocIdx.value = current;
}

function onFindInput(val: string) {
  localFindQuery.value = val;
  if (!findComposing.value) {
    void refreshStageHighlights(true);
  }
}

function onFindCompositionEnd(val: string) {
  findComposing.value = false;
  localFindQuery.value = val;
  void refreshStageHighlights(true);
}

function clearLocalFind() {
  localFindQuery.value = "";
  clearDomTextHighlights(highlightHostRef.value);
  matchMarks.value = [];
  activeMatchIdx.value = 0;
}

function focusActiveMark(scroll: boolean) {
  matchMarks.value.forEach((el, idx) => {
    el.classList.toggle("is-current", idx === activeMatchIdx.value);
  });
  if (scroll && matchMarks.value[activeMatchIdx.value]) {
    matchMarks.value[activeMatchIdx.value].scrollIntoView({
      block: "center",
      behavior: "smooth"
    });
  }
}

function stepMatch(delta: number) {
  const len = matchMarks.value.length;
  if (len === 0) return;
  activeMatchIdx.value = (activeMatchIdx.value + delta + len) % len;
  focusActiveMark(true);
}

/** 根据当前查询自动展开超长代码行或切换至含匹配项的 Excel 工作表，随后渲染 DOM 高亮并滚动定位 */
async function refreshStageHighlights(autoScroll = true) {
  const q = effectiveQuery.value;
  if (!q || (props.editingInline && !props.isDirectText) || showDirectEditor.value) {
    await nextTick();
    clearDomTextHighlights(highlightHostRef.value);
    matchMarks.value = [];
    activeMatchIdx.value = 0;
    return;
  }

  const lowerTerms = extractSearchTerms(q).map((t) => t.toLowerCase());

  // 若命中 locator 指定了代码行范围，自动扩容可见行以便直达
  const lineRangeMatch = props.matchedLocator?.match(/^Lines\s+(\d+)-(\d+)/i);
  if (lineRangeMatch && (previewKind.value === "code" || viewMode.value === "source")) {
    const endLine = Number(lineRangeMatch[2]);
    if (Number.isFinite(endLine) && endLine > visibleLineLimit.value && endLine <= 20000) {
      visibleLineLimit.value = Math.min(sourceLines.value.length, endLine + 160);
    }
  }

  // 若在代码/纯文本中命中行超出初始 800 行，自动扩容可见行数以便直接定位
  if ((previewKind.value === "code" || viewMode.value === "source") && sourceLines.value.length > visibleLineLimit.value) {
    const hitLineIdx = sourceLines.value.findIndex((line) => {
      const l = line.toLowerCase();
      return lowerTerms.some((t) => l.includes(t));
    });
    if (hitLineIdx >= visibleLineLimit.value && hitLineIdx < 8000) {
      visibleLineLimit.value = Math.min(sourceLines.value.length, hitLineIdx + 200);
    }
  }

  // Excel 直达定位：优先切至 matchedLocator 命中的工作表，其次扫描首个含关键词的 Sheet
  if (previewKind.value === "spreadsheet" && sheets.value.length > 1) {
    const locSheet = props.matchedLocator?.match(/^Sheet:\s*(.+?)(?:\s+\(Part\s+\d+\/\d+\))?$/i)?.[1]?.trim();
    const locIdx = locSheet
      ? sheets.value.findIndex((s) => s.name.trim().toLowerCase() === locSheet.toLowerCase())
      : -1;
    if (locIdx !== -1 && autoScroll) {
      activeSheetIdx.value = locIdx;
    } else {
      const sheetHasHit = (idx: number) =>
        sheets.value[idx]?.rows.some((r) =>
          r.some((cell) => {
            const c = String(cell || "").toLowerCase();
            return lowerTerms.some((t) => c.includes(t));
          })
        );
      if (!sheetHasHit(activeSheetIdx.value)) {
        const targetIdx = sheets.value.findIndex((_, i) => sheetHasHit(i));
        if (targetIdx !== -1) {
          activeSheetIdx.value = targetIdx;
        }
      }
    }
  }

  await nextTick();
  const marks = applyDomTextHighlights(highlightHostRef.value, q, 600);
  matchMarks.value = marks;
  activeMatchIdx.value = 0;
  focusActiveMark(autoScroll);
  void extractDomHeadings();
}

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
      mdImageVault.tokenToDataUri.clear();
      mdImageVault.dataUriToToken.clear();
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
    activePdfPage.value = parsePageFromLocator(props.matchedLocator) || pdfHitPages.value[0]?.page || 1;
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

watch([viewMode, activeSheetIdx, visibleLineLimit, () => props.activeChunkText, () => props.editingInline, markdownHtml, () => props.detail.preview?.html], () => {
  void extractDomHeadings();
  void refreshStageHighlights(false);
});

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
      findInputRef.value?.focus();
      findInputRef.value?.select();
    }
  }
}

useActiveDomListeners(() => {
  window.addEventListener("keydown", onWindowKeyDown);
  return () => {
    window.removeEventListener("keydown", onWindowKeyDown);
  };
});

onBeforeUnmount(() => {
  if (chunkCopyTimer) window.clearTimeout(chunkCopyTimer);
});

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
