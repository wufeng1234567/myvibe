<template>
  <Teleport to="body">
    <div
      v-if="visible && viewActive"
      class="modal-mask"
      :data-quick-note-organizing="organizing ? 'true' : undefined"
      @mousedown.self="onBackdropClick"
    >
      <div class="modal-card qn-org-card" role="dialog" aria-modal="true" aria-label="AI 整理速记">
        <header class="qn-org-head">
          <div class="qn-org-title">
            <LineIcon name="sparkles" :size="16" />
            <span>AI 整理速记</span>
          </div>
          <button
            type="button"
            class="btn btn-sm btn-icon-only"
            :disabled="busy"
            aria-label="关闭弹窗"
            @click="requestClose"
          >
            <LineIcon name="x" :size="14" />
          </button>
        </header>

        <!-- 步骤一：挑选待整理速记、目标去向、模型选择与流式进度 -->
        <template v-if="step === 'select'">
          <div class="qn-org-section">
            <div class="qn-org-row-head">
              <span class="field-label">待整理速记（{{ selectedIds.length }}/{{ pendingNotes.length }}）</span>
              <div v-if="pendingNotes.length > 0" class="qn-org-mini-actions">
                <button
                  type="button"
                  class="link-action-btn"
                  :disabled="busy"
                  @click="selectAllNotes(selectedIds.length < pendingNotes.length)"
                >
                  {{ selectedIds.length < pendingNotes.length ? "全选" : "清空" }}
                </button>
              </div>
            </div>

            <div class="qn-org-note-list">
              <div v-if="loading" class="qn-org-empty">正在读取待整理速记...</div>
              <div v-else-if="pendingNotes.length === 0" class="qn-org-empty">
                当前「速记/」暂无待整理笔记
              </div>
              <button
                v-for="item in pendingNotes"
                v-else
                :key="item.id"
                type="button"
                class="qn-org-note-row"
                :class="{ selected: selectedIds.includes(item.id) }"
                :disabled="busy"
                @click="toggleNoteSelection(item.id)"
              >
                <span class="qn-org-check">
                  <LineIcon v-if="selectedIds.includes(item.id)" name="check" :size="11" />
                </span>
                <span class="qn-org-note-name" :title="item.title">{{ item.name }}</span>
                <span v-if="item.tags.length" class="qn-org-tag-pill">{{ item.tags[0] }}</span>
                <span class="qn-org-time">{{ formatRelativeTime(item.updatedAt) }}</span>
              </button>
            </div>
          </div>

          <div class="qn-org-grid">
            <div>
              <label class="field-label">转化去向</label>
              <div class="seg-group" role="tablist" aria-label="转化去向">
                <button
                  type="button"
                  class="seg-btn"
                  :class="{ active: targetMode === 'auto' }"
                  :disabled="busy"
                  @click="targetMode = 'auto'"
                >
                  自动分流
                </button>
                <button
                  type="button"
                  class="seg-btn"
                  :class="{ active: targetMode === 'vault' }"
                  :disabled="busy"
                  @click="targetMode = 'vault'"
                >
                  文件台文档
                </button>
                <button
                  type="button"
                  class="seg-btn"
                  :class="{ active: targetMode === 'note' }"
                  :disabled="busy"
                  @click="targetMode = 'note'"
                >
                  经验笔记
                </button>
              </div>
            </div>

            <div>
              <label class="field-label">整理模型</label>
              <select
                :value="selectedModel"
                class="practice-select qn-org-select"
                :disabled="busy"
                @change="onModelChange(($event.target as HTMLSelectElement).value)"
              >
                <option value="">自动 (Flash)</option>
                <option v-if="selectedModel && !hasModelInCatalog(selectedModel)" :value="selectedModel">
                  {{ selectedModel }}
                </option>
                <option v-for="m in sortedModels" :key="m.id" :value="m.id">
                  {{ modelOptionLabel(m) }}
                </option>
              </select>
            </div>
          </div>

          <div>
            <label class="field-label">整理要求（可选）</label>
            <input
              v-model="instruction"
              class="input"
              maxlength="400"
              :disabled="busy"
              placeholder="如：合并相同主题，按可执行清单格式输出"
              @keydown.enter.prevent="startOrganize"
            />
          </div>

          <div v-if="catalogError" class="qn-org-offline">
            <span>{{ catalogError }}</span>
            <button type="button" class="btn btn-sm" :disabled="busy" @click="jumpToAi">前往模型网关</button>
          </div>

          <div v-if="showProgress" class="qn-org-progress">
            <div class="qn-org-prog-head">
              <span>{{ progressHeadline }}</span>
              <span class="qn-org-elapsed">{{ elapsedLabel }}</span>
            </div>
            <div class="qn-org-stepper">
              <span v-for="st in stepperSteps" :key="st.key" class="qn-org-step" :class="st.cls">
                {{ st.label }}
              </span>
            </div>
            <details v-if="liveReasoning || livePartial" class="qn-org-stream-box">
              <summary>实时思考与输出</summary>
              <pre v-if="liveReasoning" class="qn-org-pre">{{ liveReasoning }}</pre>
              <pre v-if="livePartial" class="qn-org-pre">{{ livePartial }}</pre>
            </details>
          </div>

          <div v-if="errorText" class="alert-box danger qn-org-err-row">
            <span>{{ errorText }}</span>
            <button type="button" class="btn btn-sm" :disabled="busy" @click="startOrganize">重试</button>
          </div>

          <footer class="qn-org-foot">
            <span class="meta-line">先预览结构再确认写入，原速记可自动归档</span>
            <div class="qn-org-foot-btns">
              <button type="button" class="btn btn-sm" :disabled="busy" @click="requestClose">取消</button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="busy || selectedIds.length === 0"
                @click="startOrganize"
              >
                <LineIcon name="sparkles" :size="13" />
                <span>{{ organizing ? "提炼中…" : "生成预览" }}</span>
              </button>
            </div>
          </footer>
        </template>

        <!-- 步骤二：可编辑结构化预览 + 确认写入并归档 -->
        <template v-else-if="step === 'preview'">
          <div class="qn-org-preview-bar">
            <span class="qn-org-summary-line" :title="previewSummary">{{ previewSummary }}</span>
            <span v-if="previewFallbackUsed" class="qn-org-warn-pill">文本草案兜底</span>
            <span class="qn-org-model-pill">{{ previewModel }}</span>
          </div>

          <div v-if="drafts.length > 0" class="qn-org-tabs">
            <button
              v-for="(item, idx) in drafts"
              :key="item.draftId"
              type="button"
              class="qn-org-tab-pill"
              :class="{ active: idx === activeDraftIndex, muted: !item.included }"
              @click="activeDraftIndex = idx"
            >
              <span>{{ item.destination === "note" ? "笔记" : "文档" }} · {{ item.title || `草案 ${idx + 1}` }}</span>
            </button>
          </div>

          <div v-if="activeDraft" class="qn-org-editor-pane">
            <div class="qn-org-draft-top">
              <label class="qn-org-checkbox">
                <input v-model="activeDraft.included" type="checkbox" :disabled="applying" />
                <span>写入此条目</span>
              </label>

              <div class="seg-group" role="tablist" aria-label="单条写入目标">
                <button
                  type="button"
                  class="seg-btn"
                  :class="{ active: activeDraft.destination === 'vault' }"
                  :disabled="applying"
                  @click="activeDraft.destination = 'vault'"
                >
                  文件台文档
                </button>
                <button
                  type="button"
                  class="seg-btn"
                  :class="{ active: activeDraft.destination === 'note' }"
                  :disabled="applying"
                  @click="activeDraft.destination = 'note'"
                >
                  经验笔记
                </button>
              </div>

              <button
                type="button"
                class="btn btn-sm"
                :disabled="applying"
                @click="markdownPreviewMode = !markdownPreviewMode"
              >
                <LineIcon :name="markdownPreviewMode ? 'edit' : 'eye'" :size="13" />
                <span>{{ markdownPreviewMode ? "编辑原文" : "效果预览" }}</span>
              </button>
            </div>

            <div class="qn-org-meta-grid">
              <div>
                <label class="field-label">标题</label>
                <input v-model="activeDraft.title" class="input" :disabled="applying" />
              </div>

              <template v-if="activeDraft.destination === 'vault'">
                <div>
                  <label class="field-label">目标目录</label>
                  <input
                    v-model="activeDraft.vaultFolder"
                    class="input"
                    list="qn-org-managed-folders"
                    :disabled="applying"
                    placeholder="整理笔记"
                  />
                  <datalist id="qn-org-managed-folders">
                    <option value="整理笔记" />
                    <option v-for="dir in managedFolders" :key="dir" :value="dir" />
                  </datalist>
                </div>
                <div>
                  <label class="field-label">文件名</label>
                  <input v-model="activeDraft.vaultFileName" class="input" :disabled="applying" />
                </div>
              </template>

              <template v-else>
                <div>
                  <label class="field-label">专题分类</label>
                  <select v-model="activeDraft.noteTopic" class="practice-select qn-org-select" :disabled="applying">
                    <option v-for="topic in NOTE_TOPICS" :key="topic" :value="topic">
                      {{ formatTopicLabel(topic) }}
                    </option>
                  </select>
                </div>
                <div>
                  <label class="field-label">英文标识 (slug)</label>
                  <input v-model="activeDraft.noteSlug" class="input" :disabled="applying" />
                </div>
              </template>
            </div>

            <div class="qn-org-meta-grid is-two">
              <div>
                <label class="field-label">摘要</label>
                <input v-model="activeDraft.summary" class="input" :disabled="applying" />
              </div>
              <div>
                <label class="field-label">标签（空格或逗号分隔）</label>
                <input v-model="activeDraft.tagsText" class="input" :disabled="applying" />
              </div>
            </div>

            <div v-if="markdownPreviewMode" class="qn-org-md-preview doc-markdown" v-html="renderedMarkdown" />
            <textarea
              v-else
              v-model="activeDraft.content"
              class="textarea qn-org-textarea"
              rows="9"
              :disabled="applying"
            />
          </div>

          <div v-if="errorText" class="alert-box danger qn-org-err-row">
            <span>{{ errorText }}</span>
          </div>

          <footer class="qn-org-foot">
            <label class="qn-org-checkbox">
              <input v-model="autoArchive" type="checkbox" :disabled="applying" />
              <span>写入后归档原速记至「速记/已整理」</span>
            </label>
            <div class="qn-org-foot-btns">
              <button type="button" class="btn btn-sm" :disabled="applying" @click="step = 'select'">上一步</button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="applying || includedDrafts.length === 0"
                @click="confirmApply"
              >
                <LineIcon name="check" :size="13" />
                <span>{{ applying ? "写入归档中…" : `确认写入 (${includedDrafts.length})` }}</span>
              </button>
            </div>
          </footer>
        </template>

        <!-- 步骤三：完成结果与直达入口 -->
        <template v-else>
          <div class="qn-org-done-box">
            <div class="qn-org-done-headline">
              <LineIcon name="check" :size="16" />
              <span>
                已生成 {{ applyResult?.created.length || 0 }} 项{{
                  applyResult?.archived.length ? `，归档 ${applyResult.archived.length} 条原始速记` : ""
                }}
              </span>
            </div>

            <div class="qn-org-done-list">
              <div v-for="item in applyResult?.created || []" :key="`${item.destination}:${item.id}`" class="qn-org-done-row">
                <span class="qn-org-tag-pill">{{ item.destination === "note" ? "经验笔记" : "文件台" }}</span>
                <span class="qn-org-done-title" :title="item.title">{{ item.title }}</span>
                <button type="button" class="btn btn-sm" @click="openOutput(item)">查看</button>
              </div>
            </div>

            <div v-if="applyResult?.archiveErrors.length" class="alert-box danger">
              <span>部分原速记归档失败：{{ applyResult.archiveErrors.map((e) => e.error).join("；") }}</span>
            </div>
          </div>

          <footer class="qn-org-foot">
            <span class="meta-line">原始速记已保留在「速记/已整理」目录中</span>
            <div class="qn-org-foot-btns">
              <button type="button" class="btn btn-primary btn-sm" @click="requestClose">完成</button>
            </div>
          </footer>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 随手记 AI 智能整理弹窗：
 * - 支持待整理清单勾选、模型选择（默认 Flash 且持久化记忆）与实时流式思考/输出透视
 * - 提供可编辑结构化预览（含 Markdown 预览切换），确认后再落盘并自动归档原始速记
 */
import type { AppliedOrganizeOutput, ApplyQuickNoteOrganizeResult, NoteTopic } from "@myvibe/core";
import { computed, onActivated, onDeactivated, ref, watch } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import { renderMarkdown } from "../../utils/markdown.js";
import LineIcon from "../icons/LineIcon.vue";
import { formatRelativeTime } from "../tray/trayModel.js";
import { formatTopicLabel } from "./quickNoteOrganizeHelpers.js";
import { useQuickNoteOrganize } from "./useQuickNoteOrganize.js";
import "./quickNoteOrganize.css";

const NOTE_TOPICS: NoteTopic[] = ["prefs", "pitfalls", "patterns", "refs"];

const props = defineProps<{
  visible: boolean;
  preselectNoteId?: string | null;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "applied", result: ApplyQuickNoteOrganizeResult): void;
  (e: "open-vault", id: string): void;
  (e: "open-note", id: string): void;
  (e: "jump-ai"): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const ctrl = useQuickNoteOrganize({
  notify: (msg, isError) => emit("notify", msg, isError),
  onApplied: (res) => {
    emit("applied", res);
  }
});

const {
  step,
  loading,
  organizing,
  applying,
  pendingNotes,
  selectedIds,
  targetMode,
  instruction,
  selectedModel,
  sortedModels,
  catalogError,
  managedFolders,
  showProgress,
  elapsedLabel,
  progressHeadline,
  stepperSteps,
  liveReasoning,
  livePartial,
  errorText,
  previewSummary,
  previewModel,
  previewFallbackUsed,
  drafts,
  includedDrafts,
  activeDraftIndex,
  activeDraft,
  markdownPreviewMode,
  autoArchive,
  applyResult,
  modelOptionLabel,
  hasModelInCatalog,
  toggleNoteSelection,
  selectAllNotes,
  onModelChange,
  startOrganize,
  confirmApply
} = ctrl;

const viewActive = ref(true);
const busy = computed(() => organizing.value || applying.value);
const renderedMarkdown = computed(() =>
  activeDraft.value ? renderMarkdown(activeDraft.value.content) : ""
);

watch(
  () => props.visible,
  (open) => {
    if (open) {
      void ctrl.open(props.preselectNoteId || undefined);
    } else {
      ctrl.close();
    }
  },
  { immediate: true }
);

function requestClose(): void {
  if (busy.value) return;
  ctrl.close();
  emit("close");
}

function onBackdropClick(): void {
  if (!busy.value) requestClose();
}

function jumpToAi(): void {
  requestClose();
  emit("jump-ai");
}

function openOutput(item: AppliedOrganizeOutput): void {
  requestClose();
  if (item.destination === "note") {
    emit("open-note", item.id);
  } else {
    emit("open-vault", item.id);
  }
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.isComposing || !props.visible || e.key !== "Escape") return;
  if (document.querySelector(".global-search-mask, .mv-lightbox-backdrop")) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (busy.value) {
    emit("notify", "正在整理随手记，请稍候完成");
    return;
  }
  requestClose();
}

useActiveDomListeners(() => {
  window.addEventListener("keydown", onKeyDown, true);
  return () => window.removeEventListener("keydown", onKeyDown, true);
});

onActivated(() => {
  viewActive.value = true;
});

onDeactivated(() => {
  viewActive.value = false;
});
</script>
