<template>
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
          @click="emit('jump-pdf-page', hp.page)"
        >
          P.{{ hp.page }}
        </button>
        <button
          type="button"
          class="pdf-hit-jump-pill"
          @click="emit('jump-pdf-chunks')"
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
          @keydown.enter.exact.prevent="emit('step-match', 1)"
          @keydown.enter.shift.prevent="emit('step-match', -1)"
        />
        <template v-if="effectiveQuery">
          <span class="stage-find-count" :class="{ 'is-zero': matchCount === 0 }">
            {{ matchCount > 0 ? `${activeMatchIdx + 1}/${matchCount}` : '0 处' }}
          </span>
          <button
            type="button"
            class="stage-find-nav"
            :disabled="matchCount === 0"
            title="上一处 (Shift+Enter)"
            @click="emit('step-match', -1)"
          >
            <LineIcon name="chevron-up" :size="12" />
          </button>
          <button
            type="button"
            class="stage-find-nav"
            :disabled="matchCount === 0"
            title="下一处 (Enter)"
            @click="emit('step-match', 1)"
          >
            <LineIcon name="chevron-down" :size="12" />
          </button>
          <button
            type="button"
            class="stage-find-nav"
            title="清除文内高亮"
            @click="emit('clear-find')"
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
            @click="emit('update:viewMode', 'rich')"
          >
            {{ richTabLabel }}
          </button>
          <button
            v-if="previewKind === 'html' || isSvgAsset"
            type="button"
            class="seg-btn"
            :class="{ active: viewMode === 'source' }"
            @click="emit('update:viewMode', 'source')"
          >
            源码
          </button>
          <button
            v-if="detail.chunks.length > 0 && !isSvgAsset"
            type="button"
            class="seg-btn"
            :class="{ active: viewMode === 'chunks' }"
            @click="emit('open-chunks')"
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
          @click="emit('analyze-multimodal', selectedVisionModel)"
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
        @click="emit('update:tocOpen', !tocOpen)"
      >
        <LineIcon name="list-tree" :size="13" />
        <span>大纲 ({{ tocCount }})</span>
      </button>

      <!-- 文本/代码打开即直接编辑：无需点击「编辑」按钮；仅在查找高亮态提供一键切回编辑，并显示无感自动保存状态 -->
      <template v-if="isDirectText">
        <span v-if="saveState === 'saving'" class="save-state-hint">保存中…</span>
        <button
          v-else-if="isDirty"
          type="button"
          class="btn btn-sm btn-primary"
          title="立即保存 (Ctrl+S)"
          @click="emit('save-inline')"
        >
          保存
        </button>
        <span v-else-if="saveState === 'saved'" class="save-state-hint is-ok">已自动保存</span>
        <button
          v-if="effectiveQuery"
          type="button"
          class="btn btn-sm"
          @click="emit('clear-find')"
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
            @click="emit('set-md-edit-mode', 'edit')"
          >
            编辑
          </button>
          <button
            type="button"
            class="seg-btn"
            :class="{ active: mdEditMode === 'split' }"
            data-tip="左侧编辑右侧实时预览"
            @click="emit('set-md-edit-mode', 'split')"
          >
            <LineIcon name="columns" :size="12" />
            <span>分屏</span>
          </button>
          <button
            type="button"
            class="seg-btn"
            data-tip="退出编辑返回阅读视图"
            @click="emit('toggle-editing')"
          >
            预览
          </button>
        </div>
        <button v-else type="button" class="btn btn-sm" @click="emit('toggle-editing')">
          <LineIcon :name="editingInline ? 'eye' : 'edit'" :size="14" />
          <span>{{ editingInline ? '预览' : '编辑' }}</span>
        </button>
        <button
          v-if="editingInline"
          type="button"
          class="btn btn-sm btn-primary"
          data-tip="保存正文修改 (Ctrl+S)"
          @click="emit('save-inline')"
        >
          保存
        </button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 文件台预览舞台顶部工具栏：
 * - 元信息徽标（格式/大小/行列数/索引状态）与 PDF 命中页码直达胶囊
 * - 页内查找栏（Ctrl+F 聚焦由父组件通过 `focusFind()` 触发，输入法组合态在此处理）
 * - 视图切换（原版/源码/分段）、多模态模型选择、大纲开关、编辑/保存控件
 * 本组件为纯展示 + 事件上抛，不持有预览数据状态。
 */
import type { GatewayModelInfo, VaultFileDetail } from "@myvibe/core";
import { ref, watch } from "vue";
import { formatFileSize } from "../../utils/i18nLabels.js";
import LineIcon from "../icons/LineIcon.vue";

type StageViewMode = "rich" | "source" | "chunks";
type MdEditMode = "edit" | "split";

const props = withDefaults(
  defineProps<{
    detail: VaultFileDetail;
    previewKind: string;
    viewMode: StageViewMode;
    currentSheet: { totalRows: number; totalCols: number } | null;
    totalLineCount: number;
    effectiveQuery: string;
    localFindQuery: string;
    matchCount: number;
    activeMatchIdx: number;
    pdfHitPages: Array<{ page: number; chunkIndex: number }>;
    activePdfPage: number;
    supportsTextFind: boolean;
    editingInline: boolean;
    isDirectText: boolean;
    canInlineEdit: boolean;
    hasRichAndChunksToggle: boolean;
    richTabLabel: string;
    isSvgAsset: boolean;
    canMultimodalAnalyze: boolean;
    visionModels?: GatewayModelInfo[];
    defaultVisionModel?: string;
    analyzingMultimodal?: boolean;
    hasDocToc: boolean;
    tocOpen: boolean;
    tocCount: number;
    saveState?: "idle" | "saving" | "saved";
    isDirty?: boolean;
    mdEditMode: MdEditMode;
  }>(),
  {
    visionModels: () => [],
    defaultVisionModel: "",
    analyzingMultimodal: false,
    saveState: "idle",
    isDirty: false
  }
);

const emit = defineEmits<{
  (e: "update:viewMode", value: "rich" | "source"): void;
  (e: "update:tocOpen", value: boolean): void;
  (e: "open-chunks"): void;
  (e: "jump-pdf-page", page: number): void;
  (e: "jump-pdf-chunks"): void;
  (e: "find-input", value: string): void;
  (e: "step-match", delta: number): void;
  (e: "clear-find"): void;
  (e: "toggle-editing"): void;
  (e: "save-inline"): void;
  (e: "set-md-edit-mode", mode: MdEditMode): void;
  (e: "analyze-multimodal", modelId?: string): void;
}>();

const findInputRef = ref<HTMLInputElement | null>(null);
const findComposing = ref(false);

/** 输入法组合期间不触发查找，组合结束后一次性上报 */
function onFindInput(val: string) {
  if (!findComposing.value) emit("find-input", val);
}

function onFindCompositionEnd(val: string) {
  findComposing.value = false;
  emit("find-input", val);
}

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

/** 供父组件 Ctrl+F 快捷键聚焦并全选查找输入框 */
function focusFind() {
  findInputRef.value?.focus();
  findInputRef.value?.select();
}

defineExpose({ focusFind });
</script>
