<template>
  <div class="split-pane">
    <div class="panel">
      <div class="panel-head">
        <div style="display: flex; gap: 6px; width: 100%">
          <input v-model="query" class="input" placeholder="检索经验、偏好、避坑或档案..." @keydown.enter="reload" />
          <button class="btn btn-primary" @click="reload">
            <LineIcon name="search" :size="14" />
            <span>检索</span>
          </button>
          <button class="btn" @click="startNew">
            <LineIcon name="plus" :size="14" />
            <span>新建</span>
          </button>
        </div>

        <div class="chips">
          <button class="chip" :class="{ active: topic === '' }" @click="setTopic('')">全部</button>
          <button class="chip" :class="{ active: topic === 'prefs' }" @click="setTopic('prefs')">偏好</button>
          <button class="chip" :class="{ active: topic === 'pitfalls' }" @click="setTopic('pitfalls')">避坑</button>
          <button class="chip" :class="{ active: topic === 'patterns' }" @click="setTopic('patterns')">方案</button>
          <button class="chip" :class="{ active: topic === 'refs' }" @click="setTopic('refs')">档案</button>
        </div>
      </div>

      <div class="panel-scroll">
        <div v-if="notes.length === 0" class="empty-state">
          <LineIcon name="book" :size="26" />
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
    </div>

    <div class="panel">
      <template v-if="editing">
        <div class="panel-head" style="justify-content: space-between">
          <strong>编辑经验笔记（支持软警告放行保存）</strong>
          <div style="display: flex; gap: 6px">
            <button class="btn" @click="editing = false">取消</button>
            <button class="btn btn-primary" @click="submitNote(false)">保存笔记</button>
          </div>
        </div>
        <div class="panel-scroll" style="display: flex; flex-direction: column; gap: 8px">
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px">
            <input v-model="form.id" class="input" placeholder="唯一标识（如 pitfalls/wx-rich-text）" />
            <input v-model="form.title" class="input" placeholder="中文标题" />
          </div>
          <input v-model="form.summary" class="input" placeholder="一句话摘要" />
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px">
            <input v-model="form.tagsText" class="input" placeholder="标签（逗号分隔）" />
            <input v-model="form.stackText" class="input" placeholder="技术栈（逗号分隔，可选）" />
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px">
            <input v-model="form.aliasesText" class="input" placeholder="别名（逗号分隔，可选）" />
            <input v-model="form.symptomsText" class="input" placeholder="典型症状关键词（逗号分隔，可选）" />
          </div>
          <input v-model="form.relatedBricksText" class="input" placeholder="关联积木标识（逗号分隔，可选）" />
          <textarea
            v-model="form.content"
            class="textarea"
            style="flex: 1; min-height: 260px"
            placeholder="在此撰写规范化的笔记正文（支持 Markdown）..."
          />
        </div>
      </template>

      <template v-else-if="detail">
        <div class="panel-head" style="justify-content: space-between">
          <div>
            <div style="font-weight: 700; font-size: 14.5px">{{ detail.meta.title }}</div>
            <div class="meta-line">{{ detail.meta.id }} · {{ detail.meta.topicLabel }}</div>
          </div>
          <div style="display: flex; gap: 6px">
            <button class="btn" @click="editCurrent">
              <LineIcon name="edit" :size="14" />
              <span>编辑</span>
            </button>
            <button class="btn btn-danger" @click="removeNote">
              <LineIcon name="trash" :size="14" />
              <span>删除</span>
            </button>
          </div>
        </div>
        <div class="panel-scroll">
          <div v-if="detail.meta.hasSensitiveHint" class="alert-box warn">
            该笔记包含疑似敏感信息软警告（本地可正常阅读使用，对外分享或推外部 Git 时会触发红灯提醒）。
          </div>
          <div class="md-body" v-html="noteHtml" />
        </div>
      </template>

      <div v-else class="panel-scroll">
        <div class="empty-state">
          <LineIcon name="book" :size="28" />
          <div>从左侧选择一篇四层经验笔记阅读或编辑</div>
        </div>
      </div>
    </div>

    <div v-if="pendingWarnings.length > 0" class="modal-mask">
      <div class="modal-card">
        <h3 style="margin: 0 0 8px; color: var(--warn-text)">检测到疑似敏感信息（软警告）</h3>
        <div class="alert-box warn">
          <div v-for="(w, idx) in pendingWarnings" :key="idx">
            • {{ w.label }}：{{ w.rule }}（{{ w.sample }}）
          </div>
        </div>
        <div class="meta-line" style="margin-bottom: 12px">
          本地知识库允许确认后继续保存（将记录敏感标记用于出口红灯自检）。确认继续保存？
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 8px">
          <button class="btn" @click="pendingWarnings = []">返回编辑</button>
          <button class="btn btn-warn" @click="submitNote(true)">确认仍保存到本地</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 四层经验知识库视图（偏好 / 避坑 / 方案 / 档案）：
 * 完整编辑与保留症状/技术栈/别名/关联积木字段，并支持敏感信息软警告放行保存。
 */
import type { NoteMeta, SensitiveWarning } from "@myvibe/core";
import { computed, onMounted, reactive, ref } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatNoteTopic } from "../utils/i18nLabels.js";
import { renderMarkdown } from "../utils/markdown.js";
import LineIcon from "./icons/LineIcon.vue";

const emit = defineEmits<{
  (e: "refresh-status"): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

const query = ref("");
const topic = ref("");
const notes = ref<NoteMeta[]>([]);
const selectedId = ref<string | null>(null);
const detail = ref<{ meta: NoteMeta; content: string; filePath: string } | null>(null);
const editing = ref(false);
const pendingWarnings = ref<SensitiveWarning[]>([]);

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

function splitList(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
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
  selectedId.value = id;
  const res = await runWithErrorToast(notify, () => window.myvibe.getNote(id));
  if (res) detail.value = res;
}

function startNew() {
  editing.value = true;
  Object.assign(form, {
    id: topic.value ? `${topic.value}/` : "pitfalls/",
    title: "",
    summary: "",
    tagsText: "",
    stackText: "",
    aliasesText: "",
    symptomsText: "",
    relatedBricksText: "",
    content: "# 标题\n\n## 核心内容\n"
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
  detail.value = null;
  selectedId.value = null;
  await reload();
  emit("refresh-status");
  notify("已删除笔记");
}

onMounted(() => {
  void reload();
});
</script>
