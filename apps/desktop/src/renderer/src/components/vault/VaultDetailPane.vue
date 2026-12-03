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

        <div class="detail-header-actions">
          <!-- 沉浸全屏切换（让文件展示铺满整窗） -->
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

          <!-- 按需弹出的轻量「备注」入口（替代原先底部常驻占空间的伴生便签卡片） -->
          <button
            type="button"
            class="btn btn-sm remark-trigger-btn"
            title="为扫描件、图片或文档添加检索标签与备注"
            @click="remarkModalOpen = true"
          >
            <LineIcon name="tag" :size="13" />
            <span>备注</span>
            <span v-if="hasRemarkOrTag" class="remark-dot" />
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
          <template v-else>
            <button
              type="button"
              class="btn btn-sm"
              :class="{ 'btn-primary': detail.asset.openMode === 'external_app' && !stageFullscreen }"
              @click="$emit('open-asset', detail.asset.id)"
            >
              <LineIcon name="external" :size="14" />
              <span>打开</span>
            </button>
            <button type="button" class="btn btn-sm" @click="$emit('choose-opener')">
              <LineIcon name="app-window" :size="14" />
              <span>打开方式</span>
            </button>
            <button type="button" class="btn btn-sm" @click="$emit('reveal-asset', detail.asset.id)">
              <LineIcon name="folder-open" :size="14" />
              <span>定位</span>
            </button>
          </template>
          <button type="button" class="btn btn-sm btn-danger" @click="$emit('remove')">
            <LineIcon name="trash" :size="14" />
            <span>移除</span>
          </button>
        </div>
      </div>

      <!-- 正文区域 100% 铺满剩余视口高度，不再被底部便签挤占空间 -->
      <div class="vault-detail-body is-full-stage">
        <VaultPreviewStage
          :detail="detail"
          :editing-inline="editingInline"
          :inline-draft="inlineDraft"
          :active-chunk-index="activeChunkIndex"
          :active-chunk-text="activeChunkText"
          @toggle-editing="$emit('toggle-editing')"
          @save-inline="$emit('save-inline')"
          @load-chunk="$emit('load-chunk', $event)"
          @update:inline-draft="$emit('update:inlineDraft', $event)"
        />
      </div>

      <!-- 按需弹出的轻量「文件备注与标签」弹窗 -->
      <div v-if="remarkModalOpen" class="modal-mask" @click.self="remarkModalOpen = false">
        <div class="modal-card">
          <div class="section-bar" style="margin-bottom: 10px">
            <h3 style="margin: 0; font-size: 15px">文件标签与检索备注</h3>
            <span class="meta-line" style="margin-top: 0">可用于检索无文字的图片或扫描件</span>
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
 * - 移除底部常驻占空间的伴生便签卡片，让文档/表格/PDF/代码 100% 铺满视口高度
 * - 支持一键「全屏」隐藏侧栏与列表进入整窗阅读（Esc 快捷退出）
 * - 将标签与备注收纳为顶栏按需弹出的轻量「备注」面板（保留扫描件/图片检索价值且平时零打扰）
 */
import type { VaultFileDetail } from "@myvibe/core";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { getFileCategoryIcon } from "../../utils/i18nLabels.js";
import LineIcon from "../icons/LineIcon.vue";
import VaultPreviewStage from "./VaultPreviewStage.vue";

const props = defineProps<{
  detail: VaultFileDetail | null;
  stageFullscreen: boolean;
  editingInline: boolean;
  inlineDraft: string;
  companionDraft: string;
  companionTagsText: string;
  activeChunkIndex: number | null;
  activeChunkText: string;
}>();

const emit = defineEmits<{
  (e: "back"): void;
  (e: "toggle-fullscreen"): void;
  (e: "open-asset", id: string): void;
  (e: "choose-opener"): void;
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

const remarkModalOpen = ref(false);

const hasRemarkOrTag = computed(() =>
  Boolean(props.companionDraft.trim() || props.companionTagsText.trim())
);

function saveAndCloseRemark() {
  emit("save-companion");
  remarkModalOpen.value = false;
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === "Escape" && remarkModalOpen.value) {
    e.stopImmediatePropagation();
    remarkModalOpen.value = false;
  }
}

onMounted(() => {
  window.addEventListener("keydown", onKeyDown, true);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeyDown, true);
});
</script>
