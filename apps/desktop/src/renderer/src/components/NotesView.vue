<template>
  <div class="split-pane">
    <div class="panel">
      <div class="panel-head">
        <div style="display: flex; gap: 6px; width: 100%">
          <input v-model="query" class="input" placeholder="检索经验、规范、避坑或档案..." @keydown.enter="reload" />
          <button class="btn btn-primary" @click="reload">检索</button>
          <button class="btn" @click="startNew">+ 新建</button>
        </div>

        <div class="chips">
          <button class="chip" :class="{ active: topic === '' }" @click="setTopic('')">全部</button>
          <button class="chip" :class="{ active: topic === 'prefs' }" @click="setTopic('prefs')">偏好 prefs</button>
          <button class="chip" :class="{ active: topic === 'pitfalls' }" @click="setTopic('pitfalls')">
            避坑 pitfalls
          </button>
          <button class="chip" :class="{ active: topic === 'patterns' }" @click="setTopic('patterns')">
            方案 patterns
          </button>
          <button class="chip" :class="{ active: topic === 'refs' }" @click="setTopic('refs')">档案 refs</button>
        </div>
      </div>

      <div class="panel-scroll">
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
            <span v-else class="badge">{{ n.topic }}</span>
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
          <input v-model="form.id" class="input" placeholder="ASCII ID，如 pitfalls/wx-rich-text" />
          <input v-model="form.title" class="input" placeholder="中文标题" />
          <input v-model="form.summary" class="input" placeholder="一句话摘要" />
          <input v-model="form.tagsText" class="input" placeholder="标签（逗号分隔）" />
          <textarea
            v-model="form.content"
            class="textarea"
            style="flex: 1; min-height: 280px"
            placeholder="Markdown 正文..."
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
            <button class="btn" @click="editCurrent">编辑</button>
            <button class="btn btn-danger" @click="removeNote">删除</button>
          </div>
        </div>
        <div class="panel-scroll">
          <div v-if="detail.meta.hasSensitiveHint" class="alert-box warn">
            该笔记包含疑似敏感信息软警告（本地可正常阅读使用，对外分享或推 Git 时会触发红灯提醒）。
          </div>
          <div class="md-body" v-html="noteHtml" />
        </div>
      </template>

      <div v-else class="panel-scroll" style="display: grid; place-items: center; color: var(--text-3)">
        从左侧选择一篇四层经验笔记阅读或编辑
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
import { computed, onMounted, reactive, ref } from "vue";
import { renderMarkdown } from "../utils/markdown.js";

const emit = defineEmits<{ (e: "refresh-status"): void; (e: "notify", msg: string): void }>();

const query = ref("");
const topic = ref("");
const notes = ref<Array<Record<string, unknown>>>([]);
const selectedId = ref<string | null>(null);
const detail = ref<{ meta: Record<string, unknown>; content: string } | null>(null);
const editing = ref(false);
const pendingWarnings = ref<Array<{ label: string; rule: string; sample: string }>>([]);

const form = reactive({
  id: "",
  title: "",
  summary: "",
  tagsText: "",
  content: ""
});

const noteHtml = computed(() => renderMarkdown(detail.value?.content || ""));

async function reload() {
  notes.value = await window.myvibe.listNotes({
    query: query.value.trim() || undefined,
    topic: topic.value || undefined
  });
}

function setTopic(next: string) {
  topic.value = next;
  void reload();
}

async function selectNote(id: string) {
  editing.value = false;
  selectedId.value = id;
  detail.value = await window.myvibe.getNote(id);
}

function startNew() {
  editing.value = true;
  Object.assign(form, {
    id: topic.value ? `${topic.value}/` : "pitfalls/",
    title: "",
    summary: "",
    tagsText: "",
    content: "# 标题\n\n## 核心内容\n"
  });
}

function editCurrent() {
  if (!detail.value) return;
  editing.value = true;
  Object.assign(form, {
    id: String(detail.value.meta.id || ""),
    title: String(detail.value.meta.title || ""),
    summary: String(detail.value.meta.summary || ""),
    tagsText: Array.isArray(detail.value.meta.tags) ? detail.value.meta.tags.join(", ") : "",
    content: detail.value.content
  });
}

async function submitNote(allowSensitive: boolean) {
  pendingWarnings.value = [];
  const res = await window.myvibe.saveNote({
    id: form.id.trim(),
    title: form.title.trim() || undefined,
    summary: form.summary.trim(),
    tags: form.tagsText
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean),
    content: form.content,
    allowSensitive
  });

  if (res.requiresConfirmation) {
    pendingWarnings.value = res.securityWarnings || [];
    return;
  }

  editing.value = false;
  await reload();
  emit("refresh-status");
  if (res.id) await selectNote(res.id);
  emit("notify", res.hasSensitiveHint ? "笔记已保存（含敏感软警告标记）" : "笔记已保存到本地");
}

async function removeNote() {
  if (!detail.value) return;
  await window.myvibe.deleteNote(String(detail.value.meta.id));
  detail.value = null;
  selectedId.value = null;
  await reload();
  emit("refresh-status");
  emit("notify", "已删除笔记");
}

onMounted(() => {
  void reload();
});
</script>
