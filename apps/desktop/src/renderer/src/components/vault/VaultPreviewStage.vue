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

        <!-- PDF 原版视图下由于插件跨进程隔离 DOM，命中关键词时提供一键切换至高亮原文定位 -->
        <button
          v-if="previewKind === 'pdf' && viewMode === 'rich' && effectiveQuery && pdfMatchingChunks.length > 0"
          type="button"
          class="pdf-hit-jump-pill"
          @click="jumpToPdfHighlightedChunks"
        >
          正文命中 {{ pdfMatchingChunks.length }} 页 · 查看高亮定位
        </button>
      </div>

      <div class="preview-mode-group">
        <!-- 页内查找与高亮上下跳转控件（自动继承左侧搜索词，也可按 Ctrl+F 随时查找当前文档） -->
        <div v-if="supportsTextFind && !editingInline" class="stage-find-bar">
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

    <!-- 2. 分段只读文本浏览态（支持完整分页高亮与自动加载命中分段） -->
    <div v-else-if="viewMode === 'chunks'" ref="highlightHostRef" class="chunk-scroll-box">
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

    <!-- 4. PDF 内嵌阅读器 -->
    <div v-else-if="previewKind === 'pdf'" class="stage-frame-box">
      <iframe :src="`${streamUrl}#navpanes=0`" class="stage-iframe" title="PDF 文档预览" />
    </div>

    <!-- 5. Word (.docx / .doc / .rtf) 排版纸张视图 -->
    <div v-else-if="previewKind === 'word_html'" ref="highlightHostRef" class="inline-preview-box doc-paper">
      <div v-if="detail.preview?.html" class="md-body word-body" v-html="detail.preview.html" />
      <div v-else class="empty-inline-hint">暂无可提取文本内容，可点击右上「打开」查看原件</div>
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

    <!-- 8. Markdown 渲染 -->
    <div v-else-if="previewKind === 'markdown'" ref="highlightHostRef" class="inline-preview-box md-body">
      <div v-if="markdownHtml.trim()" v-html="markdownHtml" />
      <div v-else class="empty-inline-hint">空文档</div>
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
      <img :src="imagePreviewSrc" :alt="detail.asset.title" class="image-stage-img" />
    </div>

    <!-- 12. 兜底分段或二进制提示 -->
    <div v-else-if="detail.chunks.length > 0" ref="highlightHostRef" class="chunk-scroll-box">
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
 * - 内置全局联动的文内关键词查找（Ctrl+F）、真实 DOM 高亮标记（`<mark>`）与上下处定位跳转
 * - 对多工作表 Excel 自动切至命中 Sheet，对超长代码自动展开至命中行，对 PDF 提供高亮原文分段直达
 */
import type { VaultFileDetail } from "@myvibe/core";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  applyDomTextHighlights,
  buildSearchRegex,
  clearDomTextHighlights,
  extractSearchTerms
} from "../../utils/highlight.js";
import { formatFileSize } from "../../utils/i18nLabels.js";
import { renderMarkdown } from "../../utils/markdown.js";
import LineIcon from "../icons/LineIcon.vue";

const INITIAL_LINE_LIMIT = 800;

const props = withDefaults(
  defineProps<{
    detail: VaultFileDetail;
    searchQuery?: string;
    editingInline: boolean;
    inlineDraft: string;
    activeChunkIndex: number | null;
    activeChunkText: string;
  }>(),
  {
    searchQuery: ""
  }
);

const emit = defineEmits<{
  (e: "toggle-editing"): void;
  (e: "save-inline"): void;
  (e: "load-chunk", chunkIndex: number): void;
  (e: "update:inlineDraft", value: string): void;
}>();

const stageRootRef = ref<HTMLElement | null>(null);
const highlightHostRef = ref<HTMLElement | null>(null);
const findInputRef = ref<HTMLInputElement | null>(null);

const viewMode = ref<"rich" | "source" | "chunks">("rich");
const activeSheetIdx = ref(0);
const visibleLineLimit = ref(INITIAL_LINE_LIMIT);

const localFindQuery = ref(props.searchQuery || "");
const findComposing = ref(false);
const matchMarks = ref<HTMLElement[]>([]);
const activeMatchIdx = ref(0);

const previewKind = computed(() => props.detail.preview?.kind || "fallback");
const isSvgAsset = computed(() => props.detail.asset.ext.toLowerCase() === ".svg");

const supportsTextFind = computed(() => {
  if (props.detail.asset.indexStatus === "error") return false;
  if (viewMode.value === "chunks" || viewMode.value === "source") return true;
  return ["word_html", "spreadsheet", "markdown", "code", "archive"].includes(previewKind.value);
});

const effectiveQuery = computed(() => localFindQuery.value.trim());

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

const markdownHtml = computed(() => renderMarkdown(props.inlineDraft || props.detail.preview?.text || ""));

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

function jumpToPdfHighlightedChunks() {
  viewMode.value = "chunks";
  const firstHit = pdfMatchingChunks.value[0];
  if (firstHit) {
    emit("load-chunk", firstHit.chunkIndex);
  }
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
  if (!q || props.editingInline) {
    await nextTick();
    clearDomTextHighlights(highlightHostRef.value);
    matchMarks.value = [];
    activeMatchIdx.value = 0;
    return;
  }

  const lowerTerms = extractSearchTerms(q).map((t) => t.toLowerCase());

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

  // 若当前 Excel 工作表无命中而其他工作表有命中，自动切换至首个命中的工作表
  if (previewKind.value === "spreadsheet" && sheets.value.length > 1) {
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

  await nextTick();
  const marks = applyDomTextHighlights(highlightHostRef.value, q, 600);
  matchMarks.value = marks;
  activeMatchIdx.value = 0;
  focusActiveMark(autoScroll);
}

watch(
  () => props.searchQuery,
  (nextQ) => {
    localFindQuery.value = nextQ || "";
    void refreshStageHighlights(true);
  }
);

watch(
  () => props.detail.asset.id,
  () => {
    viewMode.value = "rich";
    activeSheetIdx.value = 0;
    visibleLineLimit.value = INITIAL_LINE_LIMIT;
    localFindQuery.value = props.searchQuery || "";
    void refreshStageHighlights(true);
  },
  { immediate: true }
);

watch([viewMode, activeSheetIdx, visibleLineLimit, () => props.activeChunkText, () => props.editingInline], () => {
  void refreshStageHighlights(false);
});

function onWindowKeyDown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
    if (supportsTextFind.value && !props.editingInline) {
      e.preventDefault();
      findInputRef.value?.focus();
      findInputRef.value?.select();
    }
  }
}

onMounted(() => {
  window.addEventListener("keydown", onWindowKeyDown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onWindowKeyDown);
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
