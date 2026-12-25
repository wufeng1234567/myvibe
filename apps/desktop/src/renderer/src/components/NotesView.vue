<template>
  <div ref="rootRef" class="split-pane" :class="{ 'has-detail': Boolean(detail || editing) }">
    <NotesListPane
      v-model:query="query"
      v-model:topic="topic"
      v-model:group-mode="groupMode"
      v-model:selected-facets="selectedFacets"
      v-model:expanded-groups="expandedGroups"
      v-model:groups-initialized="hasInitializedGroups"
      :notes="notes"
      :list-loading="listLoading"
      :selected-id="selectedId"
      @select="selectNote"
      @create="startNew"
      @search="reload"
    />

    <PaneResizer
      storage-key="myvibe:pane-width:notes"
      :default-width="332"
      :min-width="268"
      :max-width="580"
    />

    <section class="detail-pane">
      <NoteEditorPane
        v-if="editing"
        :key="editSession"
        v-model:editor-mode="editorMode"
        :form="form"
        :is-new="!selectedId"
        :notes="notes"
        :repo-names="repoNames"
        @cancel="editing = false"
        @submit="submitNote(false)"
      />
      <NoteDetailPane
        v-else-if="detail"
        :detail="detail"
        @back="clearSelection"
        @edit="editCurrent"
        @remove="removeNote"
        @quick-filter-domain="quickFilterDomain"
        @quick-filter-project="quickFilterProject"
        @jump-brick="(id) => emit('jump-brick', id)"
        @notify="notify"
      />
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
 * 四维正交经验知识库视图外壳（体裁 topic × 端层 domain × 项目 projects × 技术栈/标签）。
 *
 * 职责：持有列表/选中/编辑状态与草稿表单、与主进程 IPC 交互（列表、读取、保存、删除）、
 * 会话恢复与持久化（仅使用 uiSessionState，不再写独立 localStorage 键）、KeepAlive 激活刷新与 Ctrl+S。
 * 具体 UI 拆分为：
 * - notes/NotesListPane.vue   左侧搜索 + 筛选 + 分组列表
 * - notes/NoteDetailPane.vue  只读详情
 * - notes/NoteEditorPane.vue  新建/编辑表单
 * - notes/notesFilter.ts      纯函数筛选/分组（可单测）；notes/noteDraft.ts 草稿模板与构造
 */
import type { DiscoveredGitRepo, NoteMeta, SensitiveWarning } from "@myvibe/core";
import { normalizeNoteProjects } from "@myvibe/core/browser";
import { computed, nextTick, onActivated, onMounted, reactive, ref, watch } from "vue";
import type { NotesGroupMode } from "../../../shared/uiSessionState.js";
import { useActiveDomListeners } from "../composables/useActiveDomListeners.js";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatNoteTopic, formatSecurityRule } from "../utils/i18nLabels.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
import { useScrollAnchor } from "../utils/useScrollAnchor.js";
import { getCachedNotes, recordRecentVisit, setCachedNotes } from "../utils/workbenchSwrStore.js";
import type { ActiveFacetValues } from "./common/facetFilterTypes.js";
import PaneResizer from "./common/PaneResizer.vue";
import LineIcon from "./icons/LineIcon.vue";
import NoteDetailPane from "./notes/NoteDetailPane.vue";
import {
  buildEditNoteDraft,
  buildNewNoteDraft,
  buildSeedNoteDraft,
  createEmptyNoteForm,
  type NoteEditorMode,
  type NoteFormState
} from "./notes/noteDraft.js";
import NoteEditorPane from "./notes/NoteEditorPane.vue";
import NotesListPane from "./notes/NotesListPane.vue";
import { restoreFacets, splitList } from "./notes/notesFilter.js";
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

// ───────── 会话恢复（uiSessionState 为唯一持久化来源；旧 localStorage 键由 uiSessionStore 统一迁移） ─────────
const savedNotesState = getUiSessionState().notes;
/** 会话恢复是否已结算（结算前不写回，避免用初始空值覆盖已保存的选中项） */
let notesSessionSettled = Boolean(props.focusTargetId || props.draftSeed || !savedNotesState?.selectedId);

// ───────── 列表与筛选状态（以 v-model 交给 NotesListPane） ─────────
const query = ref(savedNotesState?.query || "");
const topic = ref<string>(savedNotesState?.topic || "");
const groupMode = ref<NotesGroupMode>(savedNotesState?.groupMode || "domain");
const selectedFacets = ref<ActiveFacetValues>(restoreFacets(savedNotesState?.facets));
const expandedGroups = ref<Set<string>>(new Set(savedNotesState?.expandedGroups || []));
const hasInitializedGroups = ref(Boolean(savedNotesState?.expandedGroups));

const notes = ref<NoteMeta[]>(getCachedNotes() ?? []);
const listLoading = ref(notes.value.length === 0);

// ───────── 选中 / 编辑状态 ─────────
const selectedId = ref<string | null>(null);
const detail = ref<{ meta: NoteMeta; content: string; filePath: string } | null>(null);
const editing = ref(false);
const pendingWarnings = ref<SensitiveWarning[]>([]);
const localRepos = ref<DiscoveredGitRepo[]>([]);
const repoNames = computed(() => localRepos.value.map((r) => r.name));

const rootRef = ref<HTMLElement | null>(null);
const listScrollRef = ref<HTMLElement | null>(null);
const detailScrollRef = ref<HTMLElement | null>(null);

useScrollAnchor("notes:list", listScrollRef);
useScrollAnchor(() => `notes:detail:${selectedId.value || ""}`, detailScrollRef);

/** 列表与详情滚动容器在子组件内部，随详情/编辑切换重建时同步绑定实际滚动元素 */
watch(
  [rootRef, selectedId, detail, editing],
  async () => {
    await nextTick();
    listScrollRef.value =
      rootRef.value?.querySelector<HTMLElement>(".list-pane .list-scroll") || null;
    detailScrollRef.value =
      rootRef.value?.querySelector<HTMLElement>(".detail-pane .detail-scroll") || null;
  },
  { immediate: true }
);

const editorMode = ref<NoteEditorMode>(savedNotesState?.editorMode || "split");
watch(editorMode, (mode) => patchUiSessionState({ notes: { editorMode: mode } }));

const form = reactive(createEmptyNoteForm());
/** 每开启一次草稿自增，用作编辑器 key 以重置其本地状态（折叠区、图片占位符表） */
const editSession = ref(0);
/** AI 提炼种子的原始正文：保存时若被人工改动，则记录修订 diff 供人格学习 */
let aiSeedBaseline = "";
/** 详情拉取序号：快速连点不同笔记 / 中途新建或清空时，丢弃过期的异步响应 */
let selectSeq = 0;
/** 列表拉取序号：防止慢的旧搜索响应覆盖新搜索结果 */
let reloadSeq = 0;

/** 拉取笔记列表（按当前搜索词）；无搜索词时回写 SWR 缓存 */
async function reload() {
  const seq = ++reloadSeq;
  listLoading.value = true;
  const q = query.value.trim() || undefined;
  const res = await runWithErrorToast(notify, () => window.myvibe.listNotes(toIpcPlain({ query: q })));
  if (seq !== reloadSeq) return;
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

/** 选中并读取笔记详情；异步返回时若已选中其他笔记/进入新建/被清空，则丢弃本次结果 */
async function selectNote(id: string) {
  const seq = ++selectSeq;
  editing.value = false;
  aiSeedBaseline = "";
  selectedId.value = id;
  const res = await runWithErrorToast(notify, () => window.myvibe.getNote(id));
  if (seq !== selectSeq || !res) return;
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

function clearSelection() {
  selectSeq++;
  detail.value = null;
  selectedId.value = null;
}

/** 开启一份新草稿（作废进行中的详情拉取，并重置编辑器本地状态） */
function openDraft(next: NoteFormState, isNew: boolean) {
  selectSeq++;
  if (isNew) selectedId.value = null;
  editing.value = true;
  void loadLocalRepoCandidates();
  Object.assign(form, next);
  editSession.value++;
}

function startNew() {
  aiSeedBaseline = "";
  openDraft(
    buildNewNoteDraft(topic.value, selectedFacets.value.domain, selectedFacets.value.project),
    true
  );
}

function editCurrent() {
  if (!detail.value) return;
  openDraft(buildEditNoteDraft(detail.value.meta, detail.value.content), false);
}

function quickFilterDomain(dom?: string) {
  if (!dom) return;
  selectedFacets.value = { ...selectedFacets.value, domain: [dom] };
}

function quickFilterProject(proj: string) {
  selectedFacets.value = { ...selectedFacets.value, project: [proj] };
}

/** 保存笔记；命中敏感信息软警告时先弹确认，确认后以 allowSensitive=true 重新提交 */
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
        toIpcPlain({ scene: "AI 提炼笔记修订", beforeText: aiSeedBaseline, afterText: form.content })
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

// ───────── 外部入口：跳转定位 / AI 提炼草稿种子 ─────────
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

watch(
  () => props.draftSeed?.seq,
  () => {
    const seed = props.draftSeed;
    if (!seed) return;
    notesSessionSettled = true;
    aiSeedBaseline = seed.content;
    openDraft(buildSeedNoteDraft(seed), true);
  },
  { immediate: true }
);

// ───────── 键盘 / 生命周期 ─────────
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

/** 选中项与筛选/分组状态写入 uiSessionState（会话恢复结算后才开始写） */
watch(
  [selectedId, topic, groupMode, selectedFacets, expandedGroups, query],
  ([sid, top, gMode, facets, expanded, q]) => {
    if (!notesSessionSettled) return;
    patchUiSessionState({
      notes: {
        selectedId: sid,
        topic: top,
        groupMode: gMode,
        query: q,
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
</script>
