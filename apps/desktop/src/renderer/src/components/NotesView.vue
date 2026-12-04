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
              placeholder="搜索经验笔记..."
              @compositionstart="isComposing = true"
              @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
              @input="onQueryInput(($event.target as HTMLInputElement).value)"
              @keydown.enter="onEnterSearch"
            />
          </div>
          <button type="button" class="btn btn-primary" @click="startNew">
            <LineIcon name="plus" :size="14" />
            <span>新建</span>
          </button>
        </div>

        <div class="chips">
          <button type="button" class="chip" :class="{ active: topic === '' }" @click="setTopic('')">全部</button>
          <button type="button" class="chip" :class="{ active: topic === 'prefs' }" @click="setTopic('prefs')">偏好</button>
          <button type="button" class="chip" :class="{ active: topic === 'pitfalls' }" @click="setTopic('pitfalls')">避坑</button>
          <button type="button" class="chip" :class="{ active: topic === 'patterns' }" @click="setTopic('patterns')">方案</button>
          <button type="button" class="chip" :class="{ active: topic === 'refs' }" @click="setTopic('refs')">档案</button>
        </div>
      </div>

      <div class="list-scroll">
        <template v-if="listLoading && notes.length === 0">
          <div v-for="n in 5" :key="`sk-${n}`" class="item-card agent-skeleton-card" aria-hidden="true">
            <div class="card-top">
              <div class="mv-sk mv-sk-title" :style="{ width: n % 2 === 0 ? '46%' : '60%' }" />
              <div class="mv-sk mv-sk-pill" />
            </div>
            <div class="mv-sk mv-sk-path" :style="{ width: n % 3 === 0 ? '52%' : '40%' }" />
            <div class="mv-sk mv-sk-path" :style="{ width: n % 2 === 0 ? '86%' : '74%' }" />
          </div>
        </template>
        <div v-else-if="notes.length === 0" class="empty-state">
          <div class="empty-icon-well"><LineIcon name="book" :size="22" /></div>
          <div>暂无匹配的经验笔记</div>
        </div>
        <div
          v-for="n in notes"
          :key="n.id"
          class="item-card"
          :class="{ selected: selectedId === n.id }"
          @click="selectNote(n.id)"
        >
          <div class="card-top">
            <div class="card-title">{{ n.title }}</div>
            <span v-if="n.hasSensitiveHint" class="badge warn">含敏感提示</span>
            <span v-else class="badge">{{ formatNoteTopic(n.topic) }}</span>
          </div>
          <div class="meta-line">{{ n.id }}</div>
          <div class="meta-line">{{ n.summary }}</div>
        </div>
      </div>
    </aside>

    <PaneResizer
      storage-key="myvibe:pane-width:notes"
      :default-width="332"
      :min-width="240"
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
              <div class="detail-title">编辑经验笔记</div>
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
            <div class="form-grid-2">
              <div class="field-group">
                <label class="field-label">标签</label>
                <input v-model="form.tagsText" class="input" placeholder="逗号分隔" />
              </div>
              <div class="field-group">
                <label class="field-label">技术栈</label>
                <input v-model="form.stackText" class="input" placeholder="逗号分隔" />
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
              <div v-else-if="editorMode === 'preview'" class="note-preview-pane note-preview-full md-body" v-html="draftNoteHtml" />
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
              <div class="detail-sub">{{ detail.meta.id }} · {{ detail.meta.topicLabel }}</div>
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
            <div
              v-if="
                (detail.meta.relatedBricks && detail.meta.relatedBricks.length > 0) ||
                (detail.meta.tags && detail.meta.tags.length > 0) ||
                (detail.meta.stack && detail.meta.stack.length > 0)
              "
              class="knowledge-link-bar"
            >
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
        <div>从左侧选择一篇四层经验笔记阅读或编辑</div>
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
 * 四层经验知识库视图（偏好 / 避坑 / 方案 / 档案）：
 * 支持实时检索、专题过滤、完整保留关联元数据，以及敏感信息软警告放行保存。
 */
import type { NoteMeta, NoteTopic, SensitiveWarning } from "@myvibe/core";
import { computed, onActivated, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useActiveDomListeners } from "../composables/useActiveDomListeners.js";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatNoteTopic, formatSecurityRule } from "../utils/i18nLabels.js";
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
import { getCachedNotes, recordRecentVisit, setCachedNotes } from "../utils/workbenchSwrStore.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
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

const savedNotesState = getUiSessionState().notes;
let notesSessionSettled = Boolean(props.focusTargetId || props.draftSeed || !savedNotesState?.selectedId);

const query = ref("");
const isComposing = ref(false);
const topic = ref(savedNotesState?.topic || "");
const notes = ref<NoteMeta[]>(getCachedNotes() ?? []);
const listLoading = ref(notes.value.length === 0);
const selectedId = ref<string | null>(null);
const detail = ref<{ meta: NoteMeta; content: string; filePath: string } | null>(null);
const editing = ref(false);
const copiedMarkdown = ref(false);
const pendingWarnings = ref<SensitiveWarning[]>([]);
const showExtraMeta = ref(false);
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

const form = reactive({
  id: "",
  title: "",
  summary: "",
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

function splitList(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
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
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.listNotes(
      toIpcPlain({
        query: query.value.trim() || undefined,
        topic: topic.value || undefined
      })
    )
  );
  listLoading.value = false;
  if (res) {
    notes.value = res;
    if (!query.value.trim() && !topic.value) setCachedNotes(res);
  }
}

function setTopic(next: string) {
  topic.value = next;
  void reload();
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
  const initTopic = (NOTE_TOPIC_TEMPLATES.some((t) => t.topic === topic.value)
    ? topic.value
    : "pitfalls") as NoteTopic;
  const initTpl = NOTE_TOPIC_TEMPLATES.find((t) => t.topic === initTopic) || NOTE_TOPIC_TEMPLATES[1];
  Object.assign(form, {
    id: `${initTopic}/`,
    title: "",
    summary: "",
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
  const m = detail.value.meta;
  Object.assign(form, {
    id: m.id,
    title: m.title || "",
    summary: m.summary || "",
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
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.saveNote(
      toIpcPlain({
        id: form.id.trim(),
        title: form.title.trim() || undefined,
        summary: form.summary.trim() || undefined,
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
    Object.assign(form, {
      id: seed.id,
      title: seed.title,
      summary: seed.summary,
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
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && editing.value && pendingWarnings.value.length === 0) {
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

watch([selectedId, topic], ([sid, top]) => {
  if (!notesSessionSettled) return;
  patchUiSessionState({ notes: { selectedId: sid, topic: top } });
});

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
