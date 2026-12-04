<template>
  <div class="split-pane" :class="{ 'has-detail': Boolean(detail || editing) }">
    <aside class="list-pane">
      <div class="list-toolbar">
        <div class="search-row">
          <div class="search-box">
            <span class="search-icon"><LineIcon name="search" :size="14" /></span>
            <input
              :value="query"
              class="input"
              :class="{ 'has-clear': Boolean(query) }"
              placeholder="搜索笔记标题、项目或正文..."
              @compositionstart="isComposing = true"
              @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
              @input="onQueryInput(($event.target as HTMLInputElement).value)"
              @keydown.enter="onEnterSearch"
            />
            <button
              v-if="query"
              type="button"
              class="search-clear-btn"
              title="清空搜索"
              @click="clearSearch"
            >
              <LineIcon name="x" :size="12" />
            </button>
          </div>
          <button type="button" class="btn btn-primary" @click="startNew">
            <LineIcon name="plus" :size="14" />
            <span>新建</span>
          </button>
        </div>

        <FacetFilterBar
          v-model:active-scope="topic"
          v-model="selectedFacets"
          :scopes="topicScopes"
          :facets="noteFacets"
        >
          <template #extra>
            <div class="notes-pop-modes" role="group" aria-label="列表分组方式">
              <button
                v-for="m in GROUP_MODE_OPTIONS"
                :key="m.value"
                type="button"
                class="view-switch-inline"
                :class="{ 'is-active': groupMode === m.value }"
                :data-tip="m.tip"
                @click="setGroupMode(m.value)"
              >
                <span>{{ m.label }}</span>
              </button>
            </div>
          </template>
        </FacetFilterBar>
      </div>

      <div class="list-scroll">
        <template v-if="listLoading && notes.length === 0">
          <div v-for="n in 5" :key="`sk-${n}`" class="item-card agent-skeleton-card flat-row" aria-hidden="true">
            <div class="card-top">
              <div class="mv-sk mv-sk-title" :style="{ width: n % 2 === 0 ? '46%' : '60%' }" />
              <div class="mv-sk mv-sk-pill" />
            </div>
            <div class="mv-sk mv-sk-path" :style="{ width: n % 3 === 0 ? '52%' : '40%' }" />
            <div class="mv-sk mv-sk-path" :style="{ width: n % 2 === 0 ? '86%' : '74%' }" />
          </div>
        </template>

        <template v-else>
          <div v-if="notes.length > 0" class="group-summary-bar notes-summary-bar">
            <div class="notes-mode-switch" role="tablist" aria-label="分组视图">
              <button
                v-for="m in GROUP_MODE_OPTIONS"
                :key="m.value"
                type="button"
                role="tab"
                class="notes-mode-btn"
                :class="{ 'is-active': groupMode === m.value }"
                :data-tip="m.tip"
                @click="setGroupMode(m.value)"
              >
                {{ m.label }}
              </button>
            </div>
            <div class="summary-actions">
              <span class="notes-count-text">{{ filteredNotes.length }} 篇</span>
              <button
                v-if="groupMode !== 'flat' && groupedSections.length > 1"
                type="button"
                class="link-action-btn"
                @click="toggleAllGroups"
              >
                {{ allGroupsExpanded ? '全部收起' : '全部展开' }}
              </button>
            </div>
          </div>

          <div v-if="filteredNotes.length === 0" class="empty-state">
            <div class="empty-icon-well"><LineIcon name="book" :size="22" /></div>
            <div>暂无匹配的经验笔记</div>
            <button
              v-if="hasAnyFilterActive"
              type="button"
              class="btn btn-sm"
              @click="resetAllFilters"
            >
              清除筛选条件
            </button>
          </div>

          <template v-else-if="groupMode === 'flat'">
            <div
              v-for="n in filteredNotes"
              :key="n.id"
              class="item-card note-card flat-row"
              :class="{ selected: selectedId === n.id }"
              :title="n.id"
              @click="selectNote(n.id)"
            >
              <div class="card-top">
                <div class="card-title">{{ n.title }}</div>
                <span v-if="n.hasSensitiveHint" class="badge warn">含敏感提示</span>
                <span v-else class="badge">{{ formatNoteTopic(n.topic) }}</span>
              </div>
              <div class="note-card-meta">
                <span class="note-pill is-domain" :data-domain="n.domain || 'engineering'">
                  {{ formatNoteDomain(n.domain) }}
                </span>
                <template v-if="n.projects && n.projects.length > 0">
                  <span v-for="proj in n.projects" :key="proj" class="note-pill is-project">
                    {{ proj }}
                  </span>
                </template>
                <span v-else class="note-pill is-global">通用</span>
                <span v-if="n.stack && n.stack.length > 0" class="note-card-stack">
                  {{ n.stack.slice(0, 3).join(' · ') }}
                </span>
              </div>
              <div class="meta-line">{{ n.summary }}</div>
            </div>
          </template>

          <template v-else>
            <CollapsibleFolderSection
              v-for="section in groupedSections"
              :key="section.key"
              :title="section.title"
              :hint="section.hint"
              :count="section.items.length"
              :badge-text="section.badgeText"
              :badge-tone="section.badgeTone"
              :expanded="isSectionExpanded(section.key)"
              :constrain-height="section.items.length > 8"
              :max-body-height="340"
              @toggle="toggleSection(section.key)"
            >
              <div
                v-for="n in section.items"
                :key="`${section.key}::${n.id}`"
                class="item-card note-card note-card-in-group"
                :class="{ selected: selectedId === n.id }"
                :title="n.id"
                @click="selectNote(n.id)"
              >
                <div class="card-top">
                  <div class="card-title">{{ n.title }}</div>
                  <span v-if="n.hasSensitiveHint" class="badge warn">含敏感提示</span>
                  <span v-else class="badge">{{ formatNoteTopic(n.topic) }}</span>
                </div>
                <div class="note-card-meta">
                  <span
                    v-if="groupMode !== 'domain'"
                    class="note-pill is-domain"
                    :data-domain="n.domain || 'engineering'"
                  >
                    {{ formatNoteDomain(n.domain) }}
                  </span>
                  <template v-if="groupMode !== 'project'">
                    <template v-if="n.projects && n.projects.length > 0">
                      <span v-for="proj in n.projects" :key="proj" class="note-pill is-project">
                        {{ proj }}
                      </span>
                    </template>
                    <span v-else class="note-pill is-global">通用</span>
                  </template>
                  <span v-if="n.stack && n.stack.length > 0" class="note-card-stack">
                    {{ n.stack.slice(0, 3).join(' · ') }}
                  </span>
                </div>
                <div class="meta-line">{{ n.summary }}</div>
              </div>
            </CollapsibleFolderSection>
          </template>
        </template>
      </div>
    </aside>

    <PaneResizer
      storage-key="myvibe:pane-width:notes"
      :default-width="332"
      :min-width="268"
      :max-width="580"
    />

    <section class="detail-pane">
      <template v-if="editing">
        <div class="detail-header">
          <div class="detail-header-left">
            <button type="button" class="btn btn-sm mobile-back-btn" @click="editing = false">
              <LineIcon name="arrow-left" :size="14" />
              <span>返回</span>
            </button>
            <div class="detail-header-main">
              <div class="detail-title">{{ selectedId ? '编辑经验笔记' : '新建经验笔记' }}</div>
            </div>
          </div>
          <div class="detail-header-actions">
            <div class="seg-control" role="tablist" aria-label="笔记编辑视图">
              <button
                type="button"
                class="seg-btn"
                :class="{ active: editorMode === 'edit' }"
                data-tip="仅编辑 Markdown 正文"
                @click="setEditorMode('edit')"
              >
                编辑
              </button>
              <button
                type="button"
                class="seg-btn"
                :class="{ active: editorMode === 'split' }"
                data-tip="左侧编辑右侧实时预览"
                @click="setEditorMode('split')"
              >
                <LineIcon name="columns" :size="12" />
                <span>分屏</span>
              </button>
              <button
                type="button"
                class="seg-btn"
                :class="{ active: editorMode === 'preview' }"
                data-tip="全宽实时渲染预览"
                @click="setEditorMode('preview')"
              >
                预览
              </button>
            </div>
            <button type="button" class="btn btn-sm" @click="editing = false">取消</button>
            <button type="button" class="btn btn-sm btn-primary" @click="submitNote(false)">保存笔记</button>
          </div>
        </div>

        <div class="detail-scroll">
          <div class="form-stack">
            <div v-if="!selectedId" class="note-template-row">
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
                  @click="clearFormProjects"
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
                  placeholder="在此撰写规范化的笔记正文（支持 Markdown，长内嵌图片已折叠为单行占位符）..."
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
                placeholder="在此撰写规范化的笔记正文（支持 Markdown，长内嵌图片已折叠为单行占位符）..."
                @input="onNoteTextareaInput"
              />
            </div>
          </div>
        </div>
      </template>

      <template v-else-if="detail">
        <div class="detail-header">
          <div class="detail-header-left">
            <button type="button" class="btn btn-sm mobile-back-btn" @click="clearSelection">
              <LineIcon name="arrow-left" :size="14" />
              <span>返回</span>
            </button>
            <div class="detail-header-main">
              <div class="detail-title">{{ detail.meta.title }}</div>
              <div class="detail-sub">
                {{ detail.meta.id }} · {{ detail.meta.topicLabel }} · {{ formatNoteDomain(detail.meta.domain) }} ·
                {{
                  detail.meta.projects && detail.meta.projects.length > 0
                    ? detail.meta.projects.join(' / ')
                    : '跨项目通用'
                }}
              </div>
            </div>
          </div>
          <div class="detail-header-actions">
            <button type="button" class="btn btn-sm" @click="copyNoteMarkdown">
              <LineIcon :name="copiedMarkdown ? 'check' : 'clipboard'" :size="14" />
              <span>{{ copiedMarkdown ? '已复制' : '复制全文' }}</span>
            </button>
            <button type="button" class="btn btn-sm" @click="editCurrent">
              <LineIcon name="edit" :size="14" />
              <span>编辑</span>
            </button>
            <button type="button" class="btn btn-sm btn-danger" @click="removeNote">
              <LineIcon name="trash" :size="14" />
              <span>删除</span>
            </button>
          </div>
        </div>

        <div class="detail-scroll">
          <div class="prose-wrap">
            <div v-if="detail.meta.hasSensitiveHint" class="alert-box warn">
              该笔记包含疑似敏感信息软警告（本地可正常阅读使用，对外分享或推外部 Git 时会触发红灯提醒）。
            </div>
            <div class="knowledge-link-bar">
              <button
                type="button"
                class="knowledge-jump-pill is-taxonomy"
                data-tip="按该端层筛选笔记"
                @click="quickFilterDomain(detail.meta.domain)"
              >
                <span>端层 · {{ formatNoteDomain(detail.meta.domain) }}</span>
              </button>
              <template v-if="detail.meta.projects && detail.meta.projects.length > 0">
                <button
                  v-for="proj in detail.meta.projects"
                  :key="`p-${proj}`"
                  type="button"
                  class="knowledge-jump-pill is-project-link"
                  data-tip="按该项目筛选笔记"
                  @click="quickFilterProject(proj)"
                >
                  <span>项目 · {{ proj }}</span>
                </button>
              </template>
              <button
                v-else
                type="button"
                class="knowledge-jump-pill is-taxonomy"
                data-tip="仅查看跨项目通用笔记"
                @click="quickFilterProject('__global__')"
              >
                <span>跨项目通用</span>
              </button>
              <button
                v-for="bid in detail.meta.relatedBricks || []"
                :key="bid"
                type="button"
                class="knowledge-jump-pill"
                title="点击跳转到关联的代码轮子"
                @click="$emit('jump-brick', bid)"
              >
                <LineIcon name="blocks" :size="12" />
                <span>{{ bid }} →</span>
              </button>
              <span v-for="st in detail.meta.stack || []" :key="`s-${st}`" class="badge">{{ st }}</span>
              <span v-for="tg in detail.meta.tags || []" :key="`t-${tg}`" class="badge">{{ tg }}</span>
            </div>
            <div class="md-body" v-html="noteHtml" />
          </div>
        </div>
      </template>

      <div v-else class="empty-state">
        <div class="empty-icon-well"><LineIcon name="book" :size="22" /></div>
        <div>从左侧选择一篇经验笔记阅读或编辑</div>
      </div>
    </section>

    <div v-if="pendingWarnings.length > 0" class="modal-mask">
      <div class="modal-card">
        <h3 style="margin: 0 0 8px; color: var(--warn-text)">检测到疑似敏感信息（软警告）</h3>
        <div class="alert-box warn">
          <div v-for="(w, idx) in pendingWarnings" :key="idx">
            • {{ w.label }}：{{ formatSecurityRule(w.rule) }}（{{ w.sample }}）
          </div>
        </div>
        <div class="meta-line" style="margin-bottom: 14px">
          本地知识库允许确认后继续保存（将记录敏感标记用于出口红灯自检）。确认继续保存？
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 8px">
          <button type="button" class="btn" @click="pendingWarnings = []">返回编辑</button>
          <button type="button" class="btn btn-warn" @click="submitNote(true)">确认仍保存到本地</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 四维正交经验知识库视图（体裁 topic × 端层 domain × 项目 projects × 技术栈/标签）：
 * - 复用 FacetFilterBar + CollapsibleFolderSection 实现低心智单行筛选与吸顶按端层/项目分组
 * - 编辑表单支持端层一键点选与本机 Git 仓库项目自动候选点选
 */
import type {
  DiscoveredGitRepo,
  NoteDomain,
  NoteMeta,
  NoteTopic,
  SensitiveWarning
} from "@myvibe/core";
import { NOTE_DOMAINS, inferNoteDomain, normalizeNoteProjects } from "@myvibe/core/browser";
import { computed, onActivated, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import type { NotesGroupMode } from "../../shared/uiSessionState.js";
import { useActiveDomListeners } from "../composables/useActiveDomListeners.js";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatNoteDomain, formatNoteTopic, formatSecurityRule } from "../utils/i18nLabels.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import { renderMarkdown } from "../utils/markdown.js";
import {
  createMarkdownImageVault,
  extractMarkdownEditorImages,
  foldMarkdownInlineImages,
  locateTextRangeInTextarea,
  removeMarkdownImageRange,
  unfoldMarkdownInlineImages,
  type MarkdownEditorImageItem
} from "../utils/markdownImageCodec.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
import { getCachedNotes, recordRecentVisit, setCachedNotes } from "../utils/workbenchSwrStore.js";
import CollapsibleFolderSection from "./common/CollapsibleFolderSection.vue";
import FacetFilterBar from "./common/FacetFilterBar.vue";
import type { ActiveFacetValues, FacetDimension, FacetScopeItem } from "./common/facetFilterTypes.js";
import MarkdownImageBar from "./common/MarkdownImageBar.vue";
import PaneResizer from "./common/PaneResizer.vue";
import LineIcon from "./icons/LineIcon.vue";
import type { NoteDraftSeed } from "./VaultView.vue";

const props = defineProps<{
  focusTargetId?: string | null;
  focusSeq?: number;
  draftSeed?: (NoteDraftSeed & { seq: number }) | null;
}>();

const emit = defineEmits<{
  (e: "refresh-status"): void;
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "jump-brick", id: string): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

const GROUP_MODE_OPTIONS: ReadonlyArray<{ value: NotesGroupMode; label: string; tip: string }> = [
  { value: "domain", label: "端层", tip: "按前端、后端、全栈等技术端层分组" },
  { value: "project", label: "项目", tip: "按专属项目与跨项目通用分组" },
  { value: "flat", label: "平铺", tip: "直接平铺列出全部笔记" }
];

const TOPIC_SCOPE_ITEMS: FacetScopeItem[] = [
  { value: "", label: "全部" },
  { value: "prefs", label: "偏好" },
  { value: "pitfalls", label: "避坑" },
  { value: "patterns", label: "方案" },
  { value: "refs", label: "档案" }
];

const topicScopes = TOPIC_SCOPE_ITEMS;

const savedNotesState = getUiSessionState().notes;
let notesSessionSettled = Boolean(props.focusTargetId || props.draftSeed || !savedNotesState?.selectedId);

function createInitialFacets(): ActiveFacetValues {
  const saved = savedNotesState?.facets;
  return {
    domain: Array.isArray(saved?.domain) ? [...saved.domain] : [],
    project: Array.isArray(saved?.project) ? [...saved.project] : [],
    stack: Array.isArray(saved?.stack) ? [...saved.stack] : [],
    tag: Array.isArray(saved?.tag) ? [...saved.tag] : []
  };
}

const query = ref("");
const isComposing = ref(false);
const topic = ref(savedNotesState?.topic || "");
const groupMode = ref<NotesGroupMode>(savedNotesState?.groupMode || "domain");
const selectedFacets = ref<ActiveFacetValues>(createInitialFacets());
const expandedGroups = ref<Set<string>>(new Set(savedNotesState?.expandedGroups || []));
const hasInitializedGroups = ref(Boolean(savedNotesState?.expandedGroups));

const notes = ref<NoteMeta[]>(getCachedNotes() ?? []);
const listLoading = ref(notes.value.length === 0);
const selectedId = ref<string | null>(null);
const detail = ref<{ meta: NoteMeta; content: string; filePath: string } | null>(null);
const editing = ref(false);
const copiedMarkdown = ref(false);
const pendingWarnings = ref<SensitiveWarning[]>([]);
const showExtraMeta = ref(false);
const localRepos = ref<DiscoveredGitRepo[]>([]);
let searchTimer: number | undefined;
let copyTimer: number | undefined;

type NoteEditorMode = "edit" | "split" | "preview";
const EDITOR_MODE_STORAGE_KEY = "myvibe:notes:editor-mode";

function loadEditorMode(): NoteEditorMode {
  const fromSession = savedNotesState?.editorMode;
  if (fromSession === "edit" || fromSession === "split" || fromSession === "preview") {
    return fromSession;
  }
  try {
    const raw = localStorage.getItem(EDITOR_MODE_STORAGE_KEY);
    if (raw === "edit" || raw === "split" || raw === "preview") return raw;
  } catch {
    // 忽略本地存储读取异常
  }
  return "split";
}

const editorMode = ref<NoteEditorMode>(loadEditorMode());

function setEditorMode(mode: NoteEditorMode) {
  editorMode.value = mode;
  try {
    localStorage.setItem(EDITOR_MODE_STORAGE_KEY, mode);
  } catch {
    // 忽略本地存储写入异常
  }
  patchUiSessionState({ notes: { editorMode: mode } });
}

function setGroupMode(mode: NotesGroupMode) {
  groupMode.value = mode;
}

const form = reactive({
  id: "",
  title: "",
  summary: "",
  domain: "engineering" as NoteDomain,
  domainTouched: false,
  projects: [] as string[],
  customProjectDraft: "",
  tagsText: "",
  stackText: "",
  aliasesText: "",
  symptomsText: "",
  relatedBricksText: "",
  content: ""
});

const noteEditorRef = ref<HTMLTextAreaElement | null>(null);
const mdImageVault = createMarkdownImageVault();

const foldedNoteDraft = computed(() => foldMarkdownInlineImages(form.content || "", mdImageVault));
const noteEditorImages = computed(() =>
  extractMarkdownEditorImages(foldedNoteDraft.value, mdImageVault)
);

function onNoteTextareaInput(e: Event) {
  const el = e.target as HTMLTextAreaElement;
  form.content = unfoldMarkdownInlineImages(el.value, mdImageVault);
}

function locateNoteImage(item: MarkdownEditorImageItem) {
  locateTextRangeInTextarea(noteEditorRef.value, foldedNoteDraft.value, item.startOffset, item.endOffset);
}

function removeNoteImage(item: MarkdownEditorImageItem) {
  const nextFolded = removeMarkdownImageRange(foldedNoteDraft.value, item.startOffset, item.endOffset);
  form.content = unfoldMarkdownInlineImages(nextFolded, mdImageVault);
}

const noteHtml = computed(() => renderMarkdown(detail.value?.content || ""));
const draftNoteHtml = computed(() => renderMarkdown(form.content || ""));
const extraMetaFilledCount = computed(
  () =>
    [form.aliasesText.trim(), form.symptomsText.trim(), form.relatedBricksText.trim()].filter(
      Boolean
    ).length
);
const extraMetaToggleLabel = computed(() => {
  if (showExtraMeta.value) return "收起属性";
  return extraMetaFilledCount.value > 0
    ? `更多属性 (${extraMetaFilledCount.value})`
    : "更多属性";
});

const NOTE_TOPIC_TEMPLATES: ReadonlyArray<{ topic: NoteTopic; label: string; skeleton: string }> = [
  {
    topic: "prefs",
    label: "偏好",
    skeleton: "# 标题\n\n## 核心原则\n- \n\n## 推荐做法\n- \n\n## 禁止事项\n- \n"
  },
  {
    topic: "pitfalls",
    label: "避坑",
    skeleton: "# 标题\n\n## 触发症状\n- \n\n## 根因分析\n- \n\n## 已验证解法\n- \n"
  },
  {
    topic: "patterns",
    label: "方案",
    skeleton: "# 标题\n\n## 适用场景\n- \n\n## 核心架构与状态\n- \n\n## 边界约束\n- \n"
  },
  {
    topic: "refs",
    label: "档案",
    skeleton: "# 标题\n\n## 事实与关键指标\n- \n\n## 可复用片段\n- \n\n## 适用边界\n- \n"
  }
];

const STARTER_SKELETONS = new Set([
  "# 标题\n\n## 核心内容\n",
  ...NOTE_TOPIC_TEMPLATES.map((t) => t.skeleton.trim())
]);

const currentDraftTopic = computed<NoteTopic | "">(() => {
  const prefix = form.id.trim().split("/")[0] as NoteTopic;
  return NOTE_TOPIC_TEMPLATES.some((t) => t.topic === prefix) ? prefix : "";
});

function splitList(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 根据标题与技术栈为新建草稿实时预判主端层（用户手动点选端层后锁定） */
watch(
  [() => form.id, () => form.title, () => form.summary, () => form.stackText, () => form.tagsText],
  () => {
    if (!editing.value || selectedId.value || form.domainTouched) return;
    form.domain = inferNoteDomain({
      id: form.id,
      title: form.title,
      summary: form.summary,
      stack: splitList(form.stackText),
      tags: splitList(form.tagsText)
    });
  }
);

function applyNoteTemplate(targetTopic: NoteTopic) {
  const tpl = NOTE_TOPIC_TEMPLATES.find((t) => t.topic === targetTopic);
  if (!tpl) return;
  const trimmedId = form.id.trim();
  const slashIdx = trimmedId.indexOf("/");
  const slug = slashIdx >= 0 ? trimmedId.slice(slashIdx + 1) : trimmedId;
  form.id = `${targetTopic}/${slug}`;
  const trimmedBody = form.content.trim();
  if (!trimmedBody || STARTER_SKELETONS.has(trimmedBody)) {
    form.content = tpl.skeleton;
  }
}

function selectFormDomain(dom: NoteDomain) {
  form.domain = dom;
  form.domainTouched = true;
}

function isFormProjectSelected(name: string): boolean {
  const lower = name.toLowerCase();
  return form.projects.some((p) => p.toLowerCase() === lower);
}

function clearFormProjects() {
  form.projects = [];
}

function toggleFormProject(name: string) {
  const lower = name.toLowerCase();
  if (isFormProjectSelected(name)) {
    form.projects = form.projects.filter((p) => p.toLowerCase() !== lower);
  } else {
    form.projects = normalizeNoteProjects([...form.projects, name]);
  }
}

function addCustomProject() {
  const cleaned = normalizeNoteProjects([form.customProjectDraft]);
  form.customProjectDraft = "";
  if (cleaned.length === 0) return;
  form.projects = normalizeNoteProjects([...form.projects, ...cleaned]);
}

/** 汇总本机 Git 仓库名与现有笔记项目名作为候选胶囊，避免手敲拼写偏差 */
const projectCandidates = computed<string[]>(() => {
  const seen = new Map<string, string>();
  const addName = (raw?: string | null) => {
    const val = String(raw || "").trim();
    if (!val) return;
    const lower = val.toLowerCase();
    if (!seen.has(lower)) seen.set(lower, val);
  };
  for (const n of notes.value) {
    for (const p of n.projects || []) addName(p);
  }
  for (const repo of localRepos.value) {
    addName(repo.name);
  }
  for (const p of form.projects) {
    addName(p);
  }
  return [...seen.values()];
});

/** 体裁一级过滤后的笔记子集 */
const topicFilteredNotes = computed<NoteMeta[]>(() => {
  const t = topic.value.trim().toLowerCase();
  if (!t) return notes.value;
  return notes.value.filter((n) => String(n.topic || "").toLowerCase() === t);
});

/** 多维统计并构建 FacetFilterBar 的端层 / 项目 / 技术栈 / 标签四维候选项 */
const noteFacets = computed<FacetDimension[]>(() => {
  const base = topicFilteredNotes.value;
  const selDomain = selectedFacets.value.domain || [];
  const selProject = selectedFacets.value.project || [];
  const selStack = new Set((selectedFacets.value.stack || []).map((v) => v.toLowerCase()));
  const selTag = new Set((selectedFacets.value.tag || []).map((v) => v.toLowerCase()));

  const domainCounts = new Map<NoteDomain, number>();
  let globalCount = 0;
  const projectCounts = new Map<string, { label: string; count: number }>();
  const stackCounts = new Map<string, { label: string; count: number }>();
  const tagCounts = new Map<string, { label: string; count: number }>();

  for (const n of base) {
    const dom = (n.domain as NoteDomain) || "engineering";
    domainCounts.set(dom, (domainCounts.get(dom) || 0) + 1);

    const projs = n.projects || [];
    if (projs.length === 0) {
      globalCount += 1;
    } else {
      for (const p of projs) {
        const lower = p.toLowerCase();
        const hit = projectCounts.get(lower);
        if (hit) hit.count += 1;
        else projectCounts.set(lower, { label: p, count: 1 });
      }
    }

    for (const st of n.stack || []) {
      const lower = st.toLowerCase();
      const hit = stackCounts.get(lower);
      if (hit) hit.count += 1;
      else stackCounts.set(lower, { label: st, count: 1 });
    }

    for (const tg of n.tags || []) {
      const lower = tg.toLowerCase();
      const hit = tagCounts.get(lower);
      if (hit) hit.count += 1;
      else tagCounts.set(lower, { label: tg, count: 1 });
    }
  }

  const domainOptions = NOTE_DOMAINS.filter(
    (dom) => (domainCounts.get(dom) || 0) > 0 || selDomain.includes(dom)
  ).map((dom) => ({
    value: dom,
    label: formatNoteDomain(dom),
    count: domainCounts.get(dom) || 0
  }));

  const projectOptions = [];
  if (globalCount > 0 || selProject.includes("__global__")) {
    projectOptions.push({
      value: "__global__",
      label: "跨项目通用",
      count: globalCount,
      group: "适用范围"
    });
  }
  const dedicatedProjectOpts = [...projectCounts.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
    .map(([lower, item]) => ({
      value: item.label,
      label: item.label,
      count: item.count,
      group: "专属项目",
      _lower: lower
    }));
  for (const sel of selProject) {
    if (sel === "__global__") continue;
    if (!dedicatedProjectOpts.some((o) => o._lower === sel.toLowerCase())) {
      dedicatedProjectOpts.push({
        value: sel,
        label: sel,
        count: 0,
        group: "专属项目",
        _lower: sel.toLowerCase()
      });
    }
  }
  for (const { _lower: _ignored, ...opt } of dedicatedProjectOpts) {
    projectOptions.push(opt);
  }

  const stackOptions = [...stackCounts.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
    .map(([lower, item]) => ({
      value: lower,
      label: item.label,
      count: item.count
    }));
  for (const sel of selStack) {
    if (!stackCounts.has(sel)) {
      stackOptions.push({ value: sel, label: sel, count: 0 });
    }
  }

  const tagOptions = [...tagCounts.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
    .map(([lower, item]) => ({
      value: lower,
      label: item.label,
      count: item.count
    }));
  for (const sel of selTag) {
    if (!tagCounts.has(sel)) {
      tagOptions.push({ value: sel, label: sel, count: 0 });
    }
  }

  return [
    {
      key: "domain",
      label: "端层",
      multiple: true,
      searchable: false,
      options: domainOptions
    },
    {
      key: "project",
      label: "项目",
      multiple: true,
      searchable: projectOptions.length > 6,
      searchPlaceholder: "搜索项目名...",
      options: projectOptions
    },
    {
      key: "stack",
      label: "技术栈",
      multiple: true,
      searchable: stackOptions.length > 6,
      searchPlaceholder: "搜索技术栈...",
      options: stackOptions
    },
    {
      key: "tag",
      label: "标签",
      multiple: true,
      searchable: tagOptions.length > 5,
      searchPlaceholder: "搜索场景标签...",
      options: tagOptions
    }
  ];
});

/** 多维正交交叉过滤 */
const filteredNotes = computed<NoteMeta[]>(() => {
  const domSet = new Set(selectedFacets.value.domain || []);
  const projList = (selectedFacets.value.project || []).map((p) => p.toLowerCase());
  const stackSet = new Set((selectedFacets.value.stack || []).map((s) => s.toLowerCase()));
  const tagSet = new Set((selectedFacets.value.tag || []).map((t) => t.toLowerCase()));

  return topicFilteredNotes.value.filter((n) => {
    if (domSet.size > 0 && !domSet.has(n.domain || "engineering")) {
      return false;
    }
    if (projList.length > 0) {
      const noteProjs = (n.projects || []).map((p) => p.toLowerCase());
      const wantGlobal = projList.includes("__global__");
      const matched =
        (wantGlobal && noteProjs.length === 0) ||
        projList.some((p) => p !== "__global__" && noteProjs.includes(p));
      if (!matched) return false;
    }
    if (stackSet.size > 0) {
      const noteStack = (n.stack || []).map((s) => s.toLowerCase());
      if (!noteStack.some((s) => stackSet.has(s))) return false;
    }
    if (tagSet.size > 0) {
      const noteTags = (n.tags || []).map((t) => t.toLowerCase());
      if (!noteTags.some((t) => tagSet.has(t))) return false;
    }
    return true;
  });
});

interface NoteGroupSection {
  key: string;
  title: string;
  hint?: string;
  badgeText?: string;
  badgeTone?: "solid" | "muted";
  items: NoteMeta[];
}

/** 按端层或按项目组织的分组列表 */
const groupedSections = computed<NoteGroupSection[]>(() => {
  if (groupMode.value === "flat") return [];

  if (groupMode.value === "domain") {
    const bucket = new Map<NoteDomain, NoteMeta[]>();
    for (const n of filteredNotes.value) {
      const dom = (n.domain as NoteDomain) || "engineering";
      const list = bucket.get(dom);
      if (list) list.push(n);
      else bucket.set(dom, [n]);
    }
    const sections: NoteGroupSection[] = [];
    for (const dom of NOTE_DOMAINS) {
      const list = bucket.get(dom);
      if (list && list.length > 0) {
        sections.push({
          key: `domain:${dom}`,
          title: formatNoteDomain(dom),
          items: list
        });
      }
    }
    return sections;
  }

  const globalList: NoteMeta[] = [];
  const projectMap = new Map<string, { label: string; items: NoteMeta[] }>();
  for (const n of filteredNotes.value) {
    const projs = n.projects || [];
    if (projs.length === 0) {
      globalList.push(n);
    } else {
      for (const p of projs) {
        const lower = p.toLowerCase();
        const existing = projectMap.get(lower);
        if (existing) existing.items.push(n);
        else projectMap.set(lower, { label: p, items: [n] });
      }
    }
  }

  const sections: NoteGroupSection[] = [];
  if (globalList.length > 0) {
    sections.push({
      key: "project:__global__",
      title: "跨项目通用",
      hint: "适用多个工程的通用原则、方案与踩坑",
      badgeTone: "muted",
      items: globalList
    });
  }
  const sortedProjs = [...projectMap.entries()].sort((a, b) =>
    a[1].label.localeCompare(b[1].label)
  );
  for (const [lower, item] of sortedProjs) {
    sections.push({
      key: `project:${lower}`,
      title: item.label,
      badgeText: "专项",
      badgeTone: "solid",
      items: item.items
    });
  }
  return sections;
});

const isActivelyFiltering = computed(
  () =>
    Boolean(query.value.trim()) ||
    (selectedFacets.value.domain?.length || 0) > 0 ||
    (selectedFacets.value.project?.length || 0) > 0 ||
    (selectedFacets.value.stack?.length || 0) > 0 ||
    (selectedFacets.value.tag?.length || 0) > 0
);

const hasAnyFilterActive = computed(
  () => Boolean(topic.value) || isActivelyFiltering.value
);

function findGroupKeysForNote(id: string): string[] {
  return groupedSections.value
    .filter((sec) => sec.items.some((n) => n.id === id))
    .map((sec) => sec.key);
}

watch(
  [groupedSections, () => selectedId.value, isActivelyFiltering],
  ([sections]) => {
    if (sections.length === 0) return;
    if (!hasInitializedGroups.value) {
      hasInitializedGroups.value = true;
      expandedGroups.value = new Set(sections.map((s) => s.key));
      return;
    }
    const next = new Set(expandedGroups.value);
    let changed = false;
    // 当前分组模式下若首次切换到另一分组视图（该模式尚无任何已记录键），默认全展开
    const modePrefix = `${groupMode.value}:`;
    const hasAnyKeyForMode = [...next].some((k) => k.startsWith(modePrefix));
    if (!hasAnyKeyForMode) {
      for (const s of sections) {
        if (!next.has(s.key)) {
          next.add(s.key);
          changed = true;
        }
      }
    }
    if (selectedId.value) {
      for (const k of findGroupKeysForNote(selectedId.value)) {
        if (!next.has(k)) {
          next.add(k);
          changed = true;
        }
      }
    }
    if (changed) expandedGroups.value = next;
  },
  { immediate: true }
);

function isSectionExpanded(key: string): boolean {
  if (isActivelyFiltering.value) return true;
  return expandedGroups.value.has(key);
}

function toggleSection(key: string) {
  const next = new Set(expandedGroups.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedGroups.value = next;
}

const allGroupsExpanded = computed(
  () =>
    groupedSections.value.length > 0 &&
    groupedSections.value.every((s) => isSectionExpanded(s.key))
);

function toggleAllGroups() {
  const next = new Set(expandedGroups.value);
  if (allGroupsExpanded.value) {
    for (const s of groupedSections.value) next.delete(s.key);
  } else {
    for (const s of groupedSections.value) next.add(s.key);
  }
  expandedGroups.value = next;
}

function resetAllFilters() {
  if (searchTimer) window.clearTimeout(searchTimer);
  isComposing.value = false;
  topic.value = "";
  selectedFacets.value = { domain: [], project: [], stack: [], tag: [] };
  if (query.value.trim()) {
    query.value = "";
    void reload();
  }
}

function quickFilterDomain(dom?: string) {
  if (!dom) return;
  selectedFacets.value = {
    ...selectedFacets.value,
    domain: [dom]
  };
}

function quickFilterProject(proj: string) {
  selectedFacets.value = {
    ...selectedFacets.value,
    project: [proj]
  };
}

function clearSelection() {
  detail.value = null;
  selectedId.value = null;
}

function onQueryInput(val: string) {
  query.value = val;
  if (isComposing.value) return;
  if (searchTimer) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    void reload();
  }, 180);
}

function onCompositionEnd(val: string) {
  isComposing.value = false;
  query.value = val;
  if (searchTimer) window.clearTimeout(searchTimer);
  void reload();
}

function clearSearch() {
  if (searchTimer) window.clearTimeout(searchTimer);
  isComposing.value = false;
  query.value = "";
  void reload();
}

function onEnterSearch() {
  if (isComposing.value) return;
  if (searchTimer) window.clearTimeout(searchTimer);
  void reload();
}

async function copyNoteMarkdown() {
  if (!detail.value) return;
  try {
    await navigator.clipboard.writeText(detail.value.content);
    copiedMarkdown.value = true;
    if (copyTimer) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copiedMarkdown.value = false;
    }, 1500);
    notify("已复制笔记 Markdown 全文");
  } catch {
    notify("剪贴板写入失败", true);
  }
}

async function reload() {
  listLoading.value = true;
  const q = query.value.trim() || undefined;
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.listNotes(toIpcPlain({ query: q }))
  );
  listLoading.value = false;
  if (res) {
    notes.value = res;
    if (!q) setCachedNotes(res);
  }
}

async function loadLocalRepoCandidates() {
  try {
    localRepos.value = await window.myvibe.listLocalGitRepos();
  } catch {
    // 忽略本机仓库探测异常
  }
}

async function selectNote(id: string) {
  editing.value = false;
  aiSeedBaseline = "";
  selectedId.value = id;
  const res = await runWithErrorToast(notify, () => window.myvibe.getNote(id));
  if (res) {
    detail.value = res;
    recordRecentVisit({
      uid: `note:${res.meta.id}`,
      kind: "note",
      id: res.meta.id,
      title: res.meta.title || res.meta.id,
      sub: res.meta.summary || res.meta.id,
      badge: formatNoteTopic(res.meta.topic)
    });
  }
}

function syncExtraMetaExpansion() {
  showExtraMeta.value = false;
}

function startNew() {
  selectedId.value = null;
  editing.value = true;
  aiSeedBaseline = "";
  void loadLocalRepoCandidates();
  const initTopic = (NOTE_TOPIC_TEMPLATES.some((t) => t.topic === topic.value)
    ? topic.value
    : "pitfalls") as NoteTopic;
  const initTpl = NOTE_TOPIC_TEMPLATES.find((t) => t.topic === initTopic) || NOTE_TOPIC_TEMPLATES[1];
  const presetDom = selectedFacets.value.domain?.[0] as NoteDomain | undefined;
  const presetProjs = (selectedFacets.value.project || []).filter((p) => p !== "__global__");
  Object.assign(form, {
    id: `${initTopic}/`,
    title: "",
    summary: "",
    domain: presetDom || inferNoteDomain({ id: `${initTopic}/` }),
    domainTouched: Boolean(presetDom),
    projects: presetProjs,
    customProjectDraft: "",
    tagsText: "",
    stackText: "",
    aliasesText: "",
    symptomsText: "",
    relatedBricksText: "",
    content: initTpl.skeleton
  });
  syncExtraMetaExpansion();
}

function editCurrent() {
  if (!detail.value) return;
  editing.value = true;
  void loadLocalRepoCandidates();
  const m = detail.value.meta;
  Object.assign(form, {
    id: m.id,
    title: m.title || "",
    summary: m.summary || "",
    domain: (m.domain as NoteDomain) || inferNoteDomain(m),
    domainTouched: true,
    projects: [...(m.projects || [])],
    customProjectDraft: "",
    tagsText: (m.tags || []).join(", "),
    stackText: (m.stack || []).join(", "),
    aliasesText: (m.aliases || []).join(", "),
    symptomsText: (m.symptoms || []).join(", "),
    relatedBricksText: (m.relatedBricks || []).join(", "),
    content: detail.value.content
  });
  syncExtraMetaExpansion();
}

async function submitNote(allowSensitive: boolean) {
  pendingWarnings.value = [];
  const pendingCustom = normalizeNoteProjects([form.customProjectDraft]);
  const finalProjects = normalizeNoteProjects([...form.projects, ...pendingCustom]);
  form.customProjectDraft = "";

  const res = await runWithErrorToast(notify, () =>
    window.myvibe.saveNote(
      toIpcPlain({
        id: form.id.trim(),
        title: form.title.trim() || undefined,
        summary: form.summary.trim() || undefined,
        domain: form.domain,
        projects: finalProjects,
        tags: splitList(form.tagsText),
        stack: splitList(form.stackText),
        aliases: splitList(form.aliasesText),
        symptoms: splitList(form.symptomsText),
        relatedBricks: splitList(form.relatedBricksText),
        content: form.content,
        allowSensitive
      })
    )
  );
  if (!res) return;

  if (res.requiresConfirmation) {
    pendingWarnings.value = res.securityWarnings || [];
    return;
  }

  editing.value = false;
  if (aiSeedBaseline && form.content.trim() !== aiSeedBaseline.trim()) {
    void window.myvibe
      .logPersonaEditDiff(
        toIpcPlain({
          scene: "AI 提炼笔记修订",
          beforeText: aiSeedBaseline,
          afterText: form.content
        })
      )
      .catch(() => {});
  }
  aiSeedBaseline = "";
  await reload();
  emit("refresh-status");
  if (res.id) await selectNote(res.id);
  notify(res.hasSensitiveHint ? "笔记已保存（含敏感软警告标记）" : "笔记已保存到本地");
}

async function removeNote() {
  if (!detail.value) return;
  const id = detail.value.meta.id;
  const res = await runWithErrorToast(notify, () => window.myvibe.deleteNote(id));
  if (!res) return;
  clearSelection();
  await reload();
  emit("refresh-status");
  notify("已删除笔记");
}

watch(
  [() => props.focusTargetId, () => props.focusSeq],
  ([id]) => {
    if (id) {
      notesSessionSettled = true;
      void selectNote(id);
    }
  },
  { immediate: true }
);

let aiSeedBaseline = "";

watch(
  () => props.draftSeed?.seq,
  () => {
    const seed = props.draftSeed;
    if (!seed) return;
    notesSessionSettled = true;
    selectedId.value = null;
    editing.value = true;
    aiSeedBaseline = seed.content;
    void loadLocalRepoCandidates();
    Object.assign(form, {
      id: seed.id,
      title: seed.title,
      summary: seed.summary,
      domain: inferNoteDomain({
        id: seed.id,
        title: seed.title,
        summary: seed.summary,
        stack: seed.stack || [],
        tags: seed.tags || []
      }),
      domainTouched: false,
      projects: [],
      customProjectDraft: "",
      tagsText: (seed.tags || []).join(", "),
      stackText: (seed.stack || []).join(", "),
      aliasesText: "",
      symptomsText: "",
      relatedBricksText: "",
      content: seed.content
    });
    syncExtraMetaExpansion();
  },
  { immediate: true }
);

function onNoteKeyDown(e: KeyboardEvent) {
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === "s" &&
    editing.value &&
    pendingWarnings.value.length === 0
  ) {
    e.preventDefault();
    void submitNote(false);
  }
}

/** 仅在本页处于激活态时响应 Ctrl+S（KeepAlive 缓存页不抢键盘） */
useActiveDomListeners(() => {
  window.addEventListener("keydown", onNoteKeyDown);
  return () => window.removeEventListener("keydown", onNoteKeyDown);
});

let firstActivation = true;

onMounted(async () => {
  await reload();
  void loadLocalRepoCandidates();
  if (!notesSessionSettled) {
    notesSessionSettled = true;
    const savedId = savedNotesState?.selectedId;
    if (!props.focusTargetId && !props.draftSeed && selectedId.value === null && savedId) {
      if (notes.value.some((n) => n.id === savedId)) {
        await selectNote(savedId);
      } else {
        patchUiSessionState({ notes: { selectedId: null } });
      }
    }
  }
});

watch(
  [selectedId, topic, groupMode, selectedFacets, expandedGroups],
  ([sid, top, gMode, facets, expanded]) => {
    if (!notesSessionSettled) return;
    patchUiSessionState({
      notes: {
        selectedId: sid,
        topic: top,
        groupMode: gMode,
        facets: {
          domain: [...(facets.domain || [])],
          project: [...(facets.project || [])],
          stack: [...(facets.stack || [])],
          tag: [...(facets.tag || [])]
        },
        ...(hasInitializedGroups.value ? { expandedGroups: [...expanded] } : {})
      }
    });
  },
  { deep: true }
);

/** 回到本页：编辑中保持未保存内容不动，否则静默刷新列表 */
onActivated(() => {
  if (firstActivation) {
    firstActivation = false;
    return;
  }
  if (!editing.value) void reload();
});

onBeforeUnmount(() => {
  if (searchTimer) window.clearTimeout(searchTimer);
  if (copyTimer) window.clearTimeout(copyTimer);
});
</script>

<style scoped>
.notes-pop-modes {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.notes-summary-bar {
  margin-bottom: 2px;
}

.notes-mode-switch {
  display: inline-flex;
  align-items: center;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 1.5px;
  gap: 1px;
}

.notes-mode-btn {
  height: 20px;
  padding: 0 7px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-2);
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}

.notes-mode-btn:hover {
  color: var(--text-1);
}

.notes-mode-btn.is-active {
  background: var(--bg-canvas);
  color: var(--text-1);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(18, 23, 33, 0.06);
}

.notes-count-text {
  font-size: 11px;
  color: var(--text-3);
}

.note-card-in-group {
  margin-bottom: 6px;
}

.note-card-in-group:last-child {
  margin-bottom: 2px;
}

.note-card-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 5px;
}

.note-pill {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 5px;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.note-pill.is-domain {
  background: #eff4ff;
  color: #1d4ed8;
  border: 1px solid #dbeafe;
}

.note-pill.is-domain[data-domain="backend"] {
  background: #ecfdf5;
  color: #047857;
  border-color: #d1fae5;
}

.note-pill.is-domain[data-domain="fullstack"] {
  background: #f5f3ff;
  color: #6d28d9;
  border-color: #ede9fe;
}

.note-pill.is-domain[data-domain="mobile"] {
  background: #fff7ed;
  color: #c2410c;
  border-color: #ffedd5;
}

.note-pill.is-domain[data-domain="desktop"] {
  background: #f0f9ff;
  color: #0369a1;
  border-color: #e0f2fe;
}

.note-pill.is-domain[data-domain="ai"] {
  background: #fdf2f8;
  color: #be185d;
  border-color: #fce7f3;
}

.note-pill.is-domain[data-domain="engineering"] {
  background: var(--bg-subtle);
  color: var(--text-2);
  border-color: var(--border);
}

.note-pill.is-domain[data-domain="personal"] {
  background: #fefce8;
  color: #a16207;
  border-color: #fef08a;
}

.note-pill.is-project {
  background: var(--btn-ink);
  color: #ffffff;
  border: 1px solid var(--btn-ink);
  font-weight: 600;
}

.note-pill.is-global {
  background: transparent;
  color: var(--text-3);
  border: 1px dashed var(--border-strong);
}

.note-card-stack {
  font-size: 11px;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.knowledge-jump-pill.is-taxonomy {
  background: var(--bg-canvas);
  color: var(--text-1);
}

.knowledge-jump-pill.is-project-link {
  background: var(--btn-ink);
  color: #ffffff;
  border-color: var(--btn-ink);
}

.knowledge-jump-pill.is-project-link:hover {
  opacity: 0.9;
}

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
