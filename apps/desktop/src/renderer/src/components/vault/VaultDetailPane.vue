<template>
  <section class="detail-pane">
    <template v-if="detail">
      <div class="detail-header">
        <div class="detail-header-left">
          <button type="button" class="btn btn-sm mobile-back-btn" @click="$emit('back')">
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
              :class="{ 'btn-primary': detail.asset.openMode === 'external_app' }"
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

      <div class="vault-detail-body">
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

        <div class="companion-card prose-wrap">
          <div class="section-bar" style="margin-bottom: 4px">
            <strong style="font-size: 13px">伴生便签与标签</strong>
            <button type="button" class="btn btn-sm btn-primary" @click="$emit('save-companion')">保存便签</button>
          </div>
          <input
            :value="companionTagsText"
            class="input"
            placeholder="标签（逗号分隔）"
            @input="$emit('update:companionTagsText', ($event.target as HTMLInputElement).value)"
          />
          <textarea
            :value="companionDraft"
            class="textarea"
            rows="3"
            placeholder="补充摘要或批注（支持 Markdown）..."
            @input="$emit('update:companionDraft', ($event.target as HTMLTextAreaElement).value)"
          />
        </div>
      </div>
    </template>

    <div v-else class="empty-state">
      <div class="empty-icon-well"><LineIcon name="folder-open" :size="22" /></div>
      <div>选择左侧文件预览，或按 Ctrl+V 直接粘贴文件 / 文件夹</div>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 文件台右侧详情面板：集成多格式预览舞台、一键默认打开、自由选择打开软件以及伴生便签卡片。
 */
import type { VaultFileDetail } from "@myvibe/core";
import { getFileCategoryIcon } from "../../utils/i18nLabels.js";
import LineIcon from "../icons/LineIcon.vue";
import VaultPreviewStage from "./VaultPreviewStage.vue";

defineProps<{
  detail: VaultFileDetail | null;
  editingInline: boolean;
  inlineDraft: string;
  companionDraft: string;
  companionTagsText: string;
  activeChunkIndex: number | null;
  activeChunkText: string;
}>();

defineEmits<{
  (e: "back"): void;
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
</script>
