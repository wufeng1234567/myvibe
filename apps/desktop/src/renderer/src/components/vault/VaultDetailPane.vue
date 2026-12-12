<template>
  <section class="detail-pane">
    <template v-if="detail">
      <div class="detail-header">
        <div class="detail-header-left">
          <button
            v-if="!stageFullscreen"
            type="button"
            class="btn btn-sm mobile-back-btn"
            @click="$emit('back')"
          >
            <LineIcon name="arrow-left" :size="14" />
            <span>返回</span>
          </button>
          <div class="detail-header-main">
            <div class="detail-title">
              <LineIcon :name="getFileCategoryIcon(detail.asset.category)" :size="16" />
              <span>{{ detail.asset.title }}</span>
            </div>
            <div class="detail-sub" :title="detail.asset.resolvedPath">{{ detail.asset.resolvedPath }}</div>
          </div>
        </div>

        <!-- 精简后的顶栏操作区：置顶 + 全屏 + 打开 + 更多 -->
        <div class="detail-header-actions">
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'is-pinned-action': Boolean(detail.asset.pinned) }"
            :data-tip="detail.asset.pinned ? '取消置顶' : '置顶到左侧顶部'"
            @click="$emit('toggle-pin', detail.asset.id)"
          >
            <LineIcon name="pin" :size="13" />
            <span>{{ detail.asset.pinned ? '已置顶' : '置顶' }}</span>
          </button>

          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': stageFullscreen }"
            :title="stageFullscreen ? '退出全屏 (Esc)' : '全屏阅读'"
            @click="$emit('toggle-fullscreen')"
          >
            <LineIcon :name="stageFullscreen ? 'minimize' : 'maximize'" :size="13" />
            <span>{{ stageFullscreen ? '退出全屏' : '全屏' }}</span>
          </button>

          <button
            v-if="detail.asset.indexStatus === 'missing_source'"
            type="button"
            class="btn btn-sm btn-warn"
            @click="$emit('relocate')"
          >
            <LineIcon name="wrench" :size="14" />
            <span>重定位</span>
          </button>
          <VaultOpenSplitButton
            v-else
            :asset-id="detail.asset.id"
            :ext="detail.asset.ext"
            :fallback-icon="getFileCategoryIcon(detail.asset.category)"
            @open-default="$emit('open-asset', detail.asset.id)"
            @open-with-app="$emit('open-with-app', $event)"
            @pick-custom="$emit('pick-custom-app')"
            @system-dialog="$emit('open-system-dialog')"
          />

          <!-- 收纳菜单：聚合打开方式、所在文件夹、标签备注与移除 -->
          <div ref="moreAnchorRef" class="action-more-anchor">
            <button
              type="button"
              class="btn btn-sm remark-trigger-btn"
              :class="{ 'is-menu-open': moreMenuOpen }"
              title="更多操作"
              @click="moreMenuOpen = !moreMenuOpen"
            >
              <LineIcon name="more" :size="14" />
              <span>更多</span>
              <span v-if="hasRemarkOrTag" class="remark-dot" title="已填写备注或标签" />
            </button>

            <div v-if="moreMenuOpen" class="action-menu-popover" role="menu">
              <template v-if="detail.asset.indexStatus !== 'missing_source'">
                <button
                  type="button"
                  class="action-menu-item"
                  @click="runMenuAction(() => $emit('reveal-asset', detail!.asset.id))"
                >
                  <LineIcon name="folder-open" :size="14" />
                  <span>打开所在文件夹</span>
                </button>
              </template>

              <button type="button" class="action-menu-item" @click="runMenuAction(() => (remarkModalOpen = true))">
                <LineIcon name="tag" :size="14" />
                <span>标签与检索备注</span>
                <span v-if="hasRemarkOrTag" class="remark-dot" style="margin-left: auto" />
              </button>

              <button type="button" class="action-menu-item" @click="runMenuAction(() => $emit('distill-note'))">
                <LineIcon name="book" :size="14" />
                <span>提炼为经验笔记</span>
              </button>

              <button
                type="button"
                class="action-menu-item"
                :disabled="aiDistilling"
                @click="runMenuAction(() => $emit('ai-distill-note'))"
              >
                <LineIcon name="sparkles" :size="14" />
                <span>{{ aiDistilling ? 'AI 提炼中…' : 'AI 智能提炼笔记' }}</span>
              </button>

              <button
                v-if="detail.asset.indexStatus !== 'missing_source'"
                type="button"
                class="action-menu-item"
                @click="runMenuAction(() => $emit('practice-from-vault', { vaultId: detail!.asset.id, vaultTitle: detail!.asset.title }))"
              >
                <LineIcon name="code" :size="14" />
                <span>出古法编程题</span>
              </button>

              <div class="action-menu-sep" />

              <button
                type="button"
                class="action-menu-item is-danger"
                @click="runMenuAction(() => $emit('remove'))"
              >
                <LineIcon name="trash" :size="14" />
                <span>移除文件</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 正文区域 100% 铺满剩余视口高度，并联动全局/页内搜索词做高亮与上下跳转 -->
      <div class="vault-detail-body is-full-stage">
        <VaultPreviewStage
          :detail="detail"
          :search-query="searchQuery"
          :matched-locator="matchedLocator"
          :editing-inline="editingInline"
          :is-direct-text="isDirectText"
          :save-state="saveState"
          :is-dirty="isDirty"
          :analyzing-multimodal="analyzingMultimodal"
          :multimodal-done-seq="multimodalDoneSeq"
          :vision-models="visionModels"
          :default-vision-model="defaultVisionModel"
          :inline-draft="inlineDraft"
          :active-chunk-index="activeChunkIndex"
          :active-chunk-text="activeChunkText"
          :gallery-images="galleryImages"
          @toggle-editing="$emit('toggle-editing')"
          @save-inline="$emit('save-inline')"
          @relocate="$emit('relocate')"
          @remove="$emit('remove')"
          @load-chunk="$emit('load-chunk', $event)"
          @analyze-multimodal="$emit('analyze-multimodal', $event)"
          @notify="(msg, isErr) => $emit('notify', msg, isErr)"
          @update:inline-draft="$emit('update:inlineDraft', $event)"
        />
      </div>

      <!-- 按需弹出的轻量「文件备注与标签」弹窗 -->
      <div v-if="remarkModalOpen" class="modal-mask" @click.self="remarkModalOpen = false">
        <div class="modal-card">
          <div class="section-bar" style="margin-bottom: 10px">
            <div>
              <h3 style="margin: 0; font-size: 15px">文件标签与检索备注</h3>
              <span class="meta-line" style="margin-top: 2px; display: block">可用于检索无文字的图片或扫描件</span>
            </div>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="aiSummarizing"
              title="调用 Magpie 网关自动提取检索标签与内容摘要"
              @click="$emit('ai-summarize')"
            >
              <LineIcon name="sparkles" :size="13" />
              <span>{{ aiSummarizing ? 'AI 提炼中…' : 'AI 提炼标签与摘要' }}</span>
            </button>
          </div>
          <div class="form-stack">
            <div class="field-group">
              <label class="field-label">标签（逗号分隔）</label>
              <input
                :value="companionTagsText"
                class="input"
                placeholder="如：发票, 合同, 接口设计"
                @input="$emit('update:companionTagsText', ($event.target as HTMLInputElement).value)"
              />
            </div>
            <div class="field-group">
              <label class="field-label">备注内容</label>
              <textarea
                :value="companionDraft"
                class="textarea"
                rows="4"
                placeholder="记录关键信息以便后续搜索定位..."
                @input="$emit('update:companionDraft', ($event.target as HTMLTextAreaElement).value)"
              />
            </div>
          </div>
          <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px">
            <button type="button" class="btn" @click="remarkModalOpen = false">取消</button>
            <button type="button" class="btn btn-primary" @click="saveAndCloseRemark">保存</button>
          </div>
        </div>
      </div>
    </template>

    <div v-else class="empty-state">
      <div class="empty-icon-well"><LineIcon name="folder-open" :size="22" /></div>
      <div>从左侧选择文件查看，或直接按 Ctrl+V 粘贴文件与文件夹</div>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 文件台右侧全高阅读面板：
 * - 顶栏精简为「全屏 + 打开 + 更多」三键结构，将打开方式、定位目录、备注与移除收纳进下拉菜单
 * - 向下透传 `searchQuery` 以支持文档正文实时关键词高亮与上下处定位跳转
 */
import type { GatewayModelInfo, VaultFileDetail } from "@myvibe/core";
import { computed, ref } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import { getFileCategoryIcon } from "../../utils/i18nLabels.js";
import type { LightboxImageItem } from "../../utils/lightboxBus.js";
import LineIcon from "../icons/LineIcon.vue";
import VaultOpenSplitButton from "./VaultOpenSplitButton.vue";
import VaultPreviewStage from "./VaultPreviewStage.vue";

const props = withDefaults(
  defineProps<{
    detail: VaultFileDetail | null;
    searchQuery?: string;
    matchedLocator?: string;
    stageFullscreen: boolean;
    editingInline: boolean;
    isDirectText?: boolean;
    saveState?: "idle" | "saving" | "saved";
    isDirty?: boolean;
    analyzingMultimodal?: boolean;
    multimodalDoneSeq?: number;
    aiSummarizing?: boolean;
    aiDistilling?: boolean;
    visionModels?: GatewayModelInfo[];
    defaultVisionModel?: string;
    inlineDraft: string;
    companionDraft: string;
    companionTagsText: string;
    activeChunkIndex: number | null;
    activeChunkText: string;
    galleryImages?: LightboxImageItem[];
  }>(),
  {
    searchQuery: "",
    matchedLocator: "",
    galleryImages: () => []
  }
);

const emit = defineEmits<{
  (e: "back"): void;
  (e: "toggle-pin", id: string): void;
  (e: "toggle-fullscreen"): void;
  (e: "open-asset", id: string): void;
  (e: "open-with-app", appPath: string): void;
  (e: "pick-custom-app"): void;
  (e: "open-system-dialog"): void;
  (e: "choose-opener"): void;
  (e: "reveal-asset", id: string): void;
  (e: "relocate"): void;
  (e: "remove"): void;
  (e: "toggle-editing"): void;
  (e: "save-inline"): void;
  (e: "save-companion"): void;
  (e: "load-chunk", chunkIndex: number): void;
  (e: "analyze-multimodal", modelId?: string): void;
  (e: "ai-summarize"): void;
  (e: "ai-distill-note"): void;
  (e: "distill-note"): void;
  (e: "practice-from-vault", payload: { vaultId: string; vaultTitle: string }): void;
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "update:inlineDraft", value: string): void;
  (e: "update:companionDraft", value: string): void;
  (e: "update:companionTagsText", value: string): void;
}>();

const moreAnchorRef = ref<HTMLElement | null>(null);
const moreMenuOpen = ref(false);
const remarkModalOpen = ref(false);

const hasRemarkOrTag = computed(() =>
  Boolean(props.companionDraft.trim() || props.companionTagsText.trim())
);

function runMenuAction(fn: () => void) {
  moreMenuOpen.value = false;
  fn();
}

function saveAndCloseRemark() {
  emit("save-companion");
  remarkModalOpen.value = false;
}

function onDocMouseDown(e: MouseEvent) {
  if (!moreMenuOpen.value) return;
  const target = e.target as Node | null;
  if (moreAnchorRef.value && target && !moreAnchorRef.value.contains(target)) {
    moreMenuOpen.value = false;
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  if (document.querySelector(".mv-lightbox-backdrop")) return;
  if (moreMenuOpen.value) {
    e.stopImmediatePropagation();
    moreMenuOpen.value = false;
    return;
  }
  if (remarkModalOpen.value) {
    e.stopImmediatePropagation();
    remarkModalOpen.value = false;
  }
}

useActiveDomListeners(() => {
  document.addEventListener("mousedown", onDocMouseDown);
  window.addEventListener("keydown", onKeyDown, true);
  return () => {
    document.removeEventListener("mousedown", onDocMouseDown);
    window.removeEventListener("keydown", onKeyDown, true);
  };
});
</script>
