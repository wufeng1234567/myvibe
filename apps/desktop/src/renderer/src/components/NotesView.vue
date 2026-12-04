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
        <div v-if="notes.length === 0" class="empty-state">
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
                <input v-model="form.stackText" class="input" placeholder="逗号分隔（可选）" />
              </div>
            </div>
            <div class="form-grid-2">
              <div class="field-group">
                <label class="field-label">别名</label>
                <input v-model="form.aliasesText" class="input" placeholder="逗号分隔（可选）" />
              </div>
              <div class="field-group">
                <label class="field-label">症状关键词</label>
                <input v-model="form.symptomsText" class="input" placeholder="逗号分隔（可选）" />
              </div>
            </div>
            <div class="field-group">
              <label class="field-label">关联代码轮子标识</label>
              <input v-model="form.relatedBricksText" class="input" placeholder="逗号分隔（可选）" />
            </div>
            <div class="field-group">
              <label class="field-label">Markdown 正文 *</label>
              <textarea
                v-model="form.content"
                class="textarea"
                rows="14"
                placeholder="在此撰写规范化的笔记正文（支持 Markdown）..."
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
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatNoteTopic, formatSecurityRule } from "../utils/i18nLabels.js";
import { renderMarkdown } from "../utils/markdown.js";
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

const query = ref("");
const isComposing = ref(false);
const topic = ref("");
const notes = ref<NoteMeta[]>([]);
const selectedId = ref<string | null>(null);
const detail = ref<{ meta: NoteMeta; content: string; filePath: string } | null>(null);
const editing = ref(false);
const copiedMarkdown = ref(false);
const pendingWarnings = ref<SensitiveWarning[]>([]);
let searchTimer: number | undefined;
let copyTimer: number | undefined;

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

const noteHtml = computed(() => renderMarkdown(detail.value?.content || ""));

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
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.listNotes({
      query: query.value.trim() || undefined,
      topic: topic.value || undefined
    })
  );
  if (res) notes.value = res;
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
  if (res) detail.value = res;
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
}

async function submitNote(allowSensitive: boolean) {
  pendingWarnings.value = [];
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.saveNote({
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
  );
  if (!res) return;

  if (res.requiresConfirmation) {
    pendingWarnings.value = res.securityWarnings || [];
    return;
  }

  editing.value = false;
  if (aiSeedBaseline && form.content.trim() !== aiSeedBaseline.trim()) {
    void window.myvibe
      .logPersonaEditDiff({
        scene: "AI 提炼笔记修订",
        beforeText: aiSeedBaseline,
        afterText: form.content
      })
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
  },
  { immediate: true }
);

function onNoteKeyDown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && editing.value) {
    e.preventDefault();
    void submitNote(false);
  }
}

onMounted(() => {
  window.addEventListener("keydown", onNoteKeyDown);
  void reload();
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onNoteKeyDown);
  if (searchTimer) window.clearTimeout(searchTimer);
  if (copyTimer) window.clearTimeout(copyTimer);
});
</script>
