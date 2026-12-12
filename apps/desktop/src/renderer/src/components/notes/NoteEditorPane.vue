<template>
  <div class="detail-header">
    <div class="detail-header-left">
      <button type="button" class="btn btn-sm mobile-back-btn" @click="emit('cancel')">
        <LineIcon name="arrow-left" :size="14" />
        <span>返回</span>
      </button>
      <div class="detail-header-main">
        <div class="detail-title">{{ isNew ? '新建经验笔记' : '编辑经验笔记' }}</div>
      </div>
    </div>
    <div class="detail-header-actions">
      <div class="seg-control" role="tablist" aria-label="笔记编辑视图">
        <button
          type="button"
          class="seg-btn"
          :class="{ active: editorMode === 'edit' }"
          data-tip="仅编辑 Markdown 正文"
          @click="editorMode = 'edit'"
        >
          编辑
        </button>
        <button
          type="button"
          class="seg-btn"
          :class="{ active: editorMode === 'split' }"
          data-tip="左侧编辑右侧实时预览"
          @click="editorMode = 'split'"
        >
          <LineIcon name="columns" :size="12" />
          <span>分屏</span>
        </button>
        <button
          type="button"
          class="seg-btn"
          :class="{ active: editorMode === 'preview' }"
          data-tip="全宽实时渲染预览"
          @click="editorMode = 'preview'"
        >
          预览
        </button>
      </div>
      <button type="button" class="btn btn-sm" @click="emit('cancel')">取消</button>
      <button type="button" class="btn btn-sm btn-primary" @click="emit('submit')">保存笔记</button>
    </div>
  </div>

  <div class="detail-scroll">
    <div class="form-stack">
      <div v-if="isNew" class="note-template-row">
        <span class="meta-line" style="margin-top: 0">专题模板</span>
        <div class="chips" style="margin-top: 0">
          <button
            v-for="tpl in NOTE_TOPIC_TEMPLATES"
            :key="tpl.topic"
            type="button"
            class="chip"
            :class="{ active: currentDraftTopic === tpl.topic }"
            @click="applyNoteTemplate(tpl.topic)"
          >
            {{ tpl.label }} {{ tpl.topic }}/
          </button>
        </div>
      </div>

      <div class="form-grid-2">
        <div class="field-group">
          <label class="field-label">唯一标识</label>
          <input v-model="form.id" class="input" placeholder="如 pitfalls/wx-rich-text" />
        </div>
        <div class="field-group">
          <label class="field-label">中文标题</label>
          <input v-model="form.title" class="input" placeholder="经验笔记标题" />
        </div>
      </div>

      <div class="field-group">
        <label class="field-label">一句话摘要 *</label>
        <input v-model="form.summary" class="input" placeholder="浓缩经验结论与适用场景" />
      </div>

      <div class="field-group">
        <label class="field-label">技术端层</label>
        <div class="chips form-chip-wrap" style="margin-top: 0">
          <button
            v-for="dom in NOTE_DOMAINS"
            :key="dom"
            type="button"
            class="chip"
            :class="{ active: form.domain === dom }"
            @click="selectFormDomain(dom)"
          >
            {{ formatNoteDomain(dom) }}
          </button>
        </div>
      </div>

      <div class="field-group">
        <label class="field-label">项目归属</label>
        <div class="chips form-chip-wrap" style="margin-top: 0">
          <button
            type="button"
            class="chip"
            :class="{ active: form.projects.length === 0 }"
            data-tip="不绑定特定项目，跨项目通用沉淀"
            @click="form.projects = []"
          >
            跨项目通用
          </button>
          <button
            v-for="proj in projectCandidates"
            :key="proj"
            type="button"
            class="chip"
            :class="{ active: isFormProjectSelected(proj) }"
            @click="toggleFormProject(proj)"
          >
            {{ proj }}
          </button>
          <div class="project-custom-adder">
            <input
              v-model="form.customProjectDraft"
              class="input project-inline-input"
              placeholder="+ 项目名回车"
              @keydown.enter.prevent="addCustomProject"
            />
            <button
              v-if="form.customProjectDraft.trim()"
              type="button"
              class="btn btn-sm"
              @click="addCustomProject"
            >
              添加
            </button>
          </div>
        </div>
      </div>

      <div class="form-grid-2">
        <div class="field-group">
          <label class="field-label">技术栈</label>
          <input v-model="form.stackText" class="input" placeholder="逗号分隔，如 Vue 3, FastAPI" />
        </div>
        <div class="field-group">
          <label class="field-label">场景标签</label>
          <input v-model="form.tagsText" class="input" placeholder="逗号分隔具体场景词" />
        </div>
      </div>

      <div class="meta-collapse-row">
        <button
          type="button"
          class="meta-collapse-btn"
          :aria-expanded="showExtraMeta"
          data-tip="展开或收起别名、症状与关联轮子"
          @click="showExtraMeta = !showExtraMeta"
        >
          <LineIcon :name="showExtraMeta ? 'chevron-down' : 'chevron-right'" :size="13" />
          <span>{{ extraMetaToggleLabel }}</span>
        </button>
      </div>
      <template v-if="showExtraMeta">
        <div class="form-grid-2">
          <div class="field-group">
            <label class="field-label">别名</label>
            <input v-model="form.aliasesText" class="input" placeholder="逗号分隔" />
          </div>
          <div class="field-group">
            <label class="field-label">症状关键词</label>
            <input v-model="form.symptomsText" class="input" placeholder="逗号分隔" />
          </div>
        </div>
        <div class="field-group">
          <label class="field-label">关联代码轮子标识</label>
          <input v-model="form.relatedBricksText" class="input" placeholder="逗号分隔" />
        </div>
      </template>

      <div class="field-group">
        <label class="field-label">Markdown 正文 *</label>
        <MarkdownImageBar
          v-if="editorMode !== 'preview'"
          :images="noteEditorImages"
          @locate="locateNoteImage"
          @remove="removeNoteImage"
        />
        <div v-if="editorMode === 'split'" class="note-split-grid">
          <textarea
            ref="noteEditorRef"
            :value="foldedNoteDraft"
            class="textarea note-editor-textarea"
            :placeholder="BODY_PLACEHOLDER"
            @input="onNoteTextareaInput"
          />
          <div class="note-preview-pane md-body" v-html="draftNoteHtml" />
        </div>
        <div
          v-else-if="editorMode === 'preview'"
          class="note-preview-pane note-preview-full md-body"
          v-html="draftNoteHtml"
        />
        <textarea
          v-else
          ref="noteEditorRef"
          :value="foldedNoteDraft"
          class="textarea note-editor-textarea note-editor-full"
          rows="14"
          :placeholder="BODY_PLACEHOLDER"
          @input="onNoteTextareaInput"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 经验笔记编辑器：新建 / 编辑表单（专题模板、端层与项目点选、技术栈/标签、更多属性折叠）
 * 与 Markdown 编辑区（编辑 / 分屏 / 预览三种视图，内嵌长图片折叠为单行占位符）。
 * 本组件为多根片段，需渲染在外壳的 `<section class="detail-pane">` 内。
 *
 * `form` 是外壳持有的响应式草稿对象，由本组件直接编辑（有意共享，避免逐字段 v-model 样板）；
 * 保存 / 取消 / 敏感信息确认等流程以事件交给外壳。外壳应在每次开启新草稿时更换 `key` 以重置本地状态。
 */
import type { NoteDomain, NoteMeta, NoteTopic } from "@myvibe/core";
import { NOTE_DOMAINS, inferNoteDomain, normalizeNoteProjects } from "@myvibe/core/browser";
import { computed, ref, watch } from "vue";
import { formatNoteDomain } from "../../utils/i18nLabels.js";
import {
  createMarkdownImageVault,
  extractMarkdownEditorImages,
  foldMarkdownInlineImages,
  locateTextRangeInTextarea,
  removeMarkdownImageRange,
  unfoldMarkdownInlineImages,
  type MarkdownEditorImageItem
} from "../../utils/markdownImageCodec.js";
import { renderMarkdown } from "../../utils/markdown.js";
import MarkdownImageBar from "../common/MarkdownImageBar.vue";
import LineIcon from "../icons/LineIcon.vue";
import {
  NOTE_TOPIC_TEMPLATES,
  STARTER_SKELETONS,
  type NoteEditorMode,
  type NoteFormState
} from "./noteDraft.js";
import { collectProjectCandidates, splitList } from "./notesFilter.js";

const props = defineProps<{
  form: NoteFormState;
  /** 是否新建（无已选笔记）：新建时显示专题模板并按内容自动推断端层 */
  isNew: boolean;
  /** 现有笔记（用于汇总项目候选） */
  notes: NoteMeta[];
  /** 本机 Git 仓库名（用于项目候选） */
  repoNames: string[];
}>();

const emit = defineEmits<{
  (e: "cancel"): void;
  (e: "submit"): void;
}>();

const editorMode = defineModel<NoteEditorMode>("editorMode", { required: true });

const BODY_PLACEHOLDER = "在此撰写规范化的笔记正文（支持 Markdown，长内嵌图片已折叠为单行占位符）...";

const showExtraMeta = ref(false);
const noteEditorRef = ref<HTMLTextAreaElement | null>(null);
const mdImageVault = createMarkdownImageVault();

const foldedNoteDraft = computed(() => foldMarkdownInlineImages(props.form.content || "", mdImageVault));
const noteEditorImages = computed(() => extractMarkdownEditorImages(foldedNoteDraft.value, mdImageVault));
const draftNoteHtml = computed(() => renderMarkdown(props.form.content || ""));

function onNoteTextareaInput(e: Event) {
  const el = e.target as HTMLTextAreaElement;
  props.form.content = unfoldMarkdownInlineImages(el.value, mdImageVault);
}

function locateNoteImage(item: MarkdownEditorImageItem) {
  locateTextRangeInTextarea(noteEditorRef.value, foldedNoteDraft.value, item.startOffset, item.endOffset);
}

function removeNoteImage(item: MarkdownEditorImageItem) {
  const nextFolded = removeMarkdownImageRange(foldedNoteDraft.value, item.startOffset, item.endOffset);
  props.form.content = unfoldMarkdownInlineImages(nextFolded, mdImageVault);
}

const extraMetaToggleLabel = computed(() => {
  if (showExtraMeta.value) return "收起属性";
  const filled = [props.form.aliasesText, props.form.symptomsText, props.form.relatedBricksText].filter(
    (s) => s.trim()
  ).length;
  return filled > 0 ? `更多属性 (${filled})` : "更多属性";
});

const currentDraftTopic = computed<NoteTopic | "">(() => {
  const prefix = props.form.id.trim().split("/")[0] as NoteTopic;
  return NOTE_TOPIC_TEMPLATES.some((t) => t.topic === prefix) ? prefix : "";
});

/** 根据标题与技术栈为新建草稿实时预判主端层（用户手动点选端层后锁定） */
watch(
  [
    () => props.form.id,
    () => props.form.title,
    () => props.form.summary,
    () => props.form.stackText,
    () => props.form.tagsText
  ],
  () => {
    const f = props.form;
    if (!props.isNew || f.domainTouched) return;
    f.domain = inferNoteDomain({
      id: f.id,
      title: f.title,
      summary: f.summary,
      stack: splitList(f.stackText),
      tags: splitList(f.tagsText)
    });
  }
);

/** 套用体裁模板：改写 id 前缀；正文仍是起始骨架（或为空）时一并替换为模板骨架 */
function applyNoteTemplate(targetTopic: NoteTopic) {
  const tpl = NOTE_TOPIC_TEMPLATES.find((t) => t.topic === targetTopic);
  if (!tpl) return;
  const f = props.form;
  const trimmedId = f.id.trim();
  const slashIdx = trimmedId.indexOf("/");
  const slug = slashIdx >= 0 ? trimmedId.slice(slashIdx + 1) : trimmedId;
  f.id = `${targetTopic}/${slug}`;
  const trimmedBody = f.content.trim();
  if (!trimmedBody || STARTER_SKELETONS.has(trimmedBody)) {
    f.content = tpl.skeleton;
  }
}

function selectFormDomain(dom: NoteDomain) {
  props.form.domain = dom;
  props.form.domainTouched = true;
}

function isFormProjectSelected(name: string): boolean {
  const lower = name.toLowerCase();
  return props.form.projects.some((p) => p.toLowerCase() === lower);
}

function toggleFormProject(name: string) {
  const lower = name.toLowerCase();
  if (isFormProjectSelected(name)) {
    props.form.projects = props.form.projects.filter((p) => p.toLowerCase() !== lower);
  } else {
    props.form.projects = normalizeNoteProjects([...props.form.projects, name]);
  }
}

function addCustomProject() {
  const cleaned = normalizeNoteProjects([props.form.customProjectDraft]);
  props.form.customProjectDraft = "";
  if (cleaned.length === 0) return;
  props.form.projects = normalizeNoteProjects([...props.form.projects, ...cleaned]);
}

const projectCandidates = computed(() =>
  collectProjectCandidates(props.notes, props.repoNames, props.form.projects)
);
</script>

<style scoped>
.form-chip-wrap {
  flex-wrap: wrap;
  gap: 6px;
}

.project-custom-adder {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.project-inline-input {
  width: 124px;
  height: 28px;
  padding: 0 9px;
  font-size: 12px;
  border-radius: 999px;
}

.seg-control {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 7px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  gap: 2px;
}

.seg-btn {
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-2);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}

.seg-btn:hover {
  color: var(--text-1);
}

.seg-btn.active {
  background: var(--bg-canvas);
  color: var(--text-1);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(18, 23, 33, 0.08);
}

.meta-collapse-row {
  display: flex;
  align-items: center;
}

.meta-collapse-btn {
  border: none;
  background: transparent;
  padding: 2px 6px 2px 2px;
  border-radius: 6px;
  color: var(--text-2);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}

.meta-collapse-btn:hover {
  background: var(--bg-hover);
  color: var(--text-1);
}

.note-split-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  min-height: 360px;
}

.note-editor-textarea {
  min-height: 360px;
  resize: vertical;
  font-family: Consolas, "Cascadia Code", monospace;
  font-size: 12.5px;
  line-height: 1.6;
}

.note-editor-full {
  min-height: 360px;
}

.note-preview-pane {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px 14px;
  background: var(--bg-list);
  min-height: 360px;
  max-height: 540px;
  overflow-y: auto;
  font-size: 13px;
}

.note-preview-full {
  background: var(--bg-canvas);
}

.note-preview-pane::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}

.note-preview-pane::-webkit-scrollbar-track {
  background: transparent;
}

.note-preview-pane::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.note-preview-pane:hover::-webkit-scrollbar-thumb {
  background: rgba(22, 29, 41, 0.18);
}

@media (max-width: 900px) {
  .note-split-grid {
    grid-template-columns: 1fr;
  }
}
</style>
