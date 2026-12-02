<template>
  <div class="split-pane">
    <div class="panel">
      <div class="panel-head">
        <div style="display: flex; gap: 6px; width: 100%">
          <input v-model="query" class="input" placeholder="检索可复用积木..." @keydown.enter="reload" />
          <button class="btn btn-primary" @click="reload">检索</button>
          <button class="btn" @click="startNew">+ 新建</button>
        </div>
      </div>

      <div class="panel-scroll">
        <div
          v-for="b in bricks"
          :key="b.id"
          class="item-card"
          :class="{ selected: selectedId === b.id }"
          @click="selectBrick(b.id)"
        >
          <div class="card-top">
            <div class="card-title">{{ b.title || b.name }}</div>
            <span v-if="b.hasSensitiveHint" class="badge warn">含敏感提示</span>
            <span v-else class="badge accent">v{{ b.version }}</span>
          </div>
          <div class="meta-line">`{{ b.id }}` · {{ (b.stack || []).join(', ') }}</div>
          <div class="meta-line">{{ b.summary }}</div>
        </div>
      </div>
    </div>

    <div class="panel">
      <template v-if="creating">
        <div class="panel-head" style="justify-content: space-between">
          <strong>新建 / 更新代码轮子（保存时仅做软警告提示，不死拦）</strong>
          <div style="display: flex; gap: 6px">
            <button class="btn" @click="creating = false">取消</button>
            <button class="btn btn-primary" @click="submitBrick(false)">保存积木</button>
          </div>
        </div>
        <div class="panel-scroll" style="display: flex; flex-direction: column; gap: 8px">
          <input v-model="form.id" class="input" placeholder="ASCII ID，如 utils/my-helper" />
          <input v-model="form.title" class="input" placeholder="中文标题" />
          <input v-model="form.summary" class="input" placeholder="一句话简介（必填）" />
          <input v-model="form.tagsText" class="input" placeholder="标签（逗号分隔）" />
          <textarea v-model="form.brickMd" class="textarea" rows="5" placeholder="BRICK.md 接入说明书" />
          <input v-model="form.filePath" class="input" placeholder="主源码相对路径，如 index.ts" />
          <textarea
            v-model="form.fileContent"
            class="textarea"
            rows="8"
            style="font-family: Consolas, monospace"
            placeholder="源码内容..."
          />
        </div>
      </template>

      <template v-else-if="detail">
        <div class="panel-head" style="justify-content: space-between">
          <div>
            <div style="font-weight: 700; font-size: 14.5px">
              {{ detail.meta.title }} <span class="badge accent">v{{ detail.meta.version }}</span>
            </div>
            <div class="meta-line">{{ detail.meta.id }} · {{ detail.meta.summary }}</div>
          </div>
          <div style="display: flex; gap: 6px">
            <button class="btn" @click="editCurrent">基于此版本更新</button>
            <button class="btn btn-danger" @click="removeBrick">删除</button>
          </div>
        </div>

        <div class="panel-scroll">
          <div v-if="detail.meta.hasSensitiveHint" class="alert-box warn">
            该积木在本地保存时触发了敏感信息软警告（本地允许留存，对外分享或推外部 Git 时将亮红灯提醒）。
          </div>
          <div class="md-body" v-html="brickHtml" />
          <h4 style="margin: 14px 0 6px">源码文件（{{ detail.files.length }}）</h4>
          <div v-for="f in detail.files" :key="f.path" style="margin-bottom: 12px">
            <div class="meta-line" style="font-weight: 600">{{ f.path }}</div>
            <pre
              style="background: #0f172a; color: #e2e8f0; padding: 10px; border-radius: 8px; overflow-x: auto; font-size: 12px"
            >{{ f.content }}</pre>
          </div>
        </div>
      </template>

      <div v-else class="panel-scroll" style="display: grid; place-items: center; color: var(--text-3)">
        从左侧选择一个代码轮子查看契约与源码
      </div>
    </div>

    <!-- Soft Warning Confirmation Modal -->
    <div v-if="pendingWarnings.length > 0" class="modal-mask">
      <div class="modal-card">
        <h3 style="margin: 0 0 8px; color: var(--warn-text)">检测到疑似敏感信息（软警告）</h3>
        <div class="alert-box warn">
          <div v-for="(w, idx) in pendingWarnings" :key="idx">
            • {{ w.label }}：{{ w.rule }}（{{ w.sample }}）
          </div>
        </div>
        <div class="meta-line" style="margin-bottom: 12px">
          本地开发调试可确认后继续保存（将自动标记为“对外导出前需处理”）。确认仍保存到本地吗？
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 8px">
          <button class="btn" @click="pendingWarnings = []">返回脱敏</button>
          <button class="btn btn-warn" @click="submitBrick(true)">确认仍保存到本地</button>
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
const bricks = ref<Array<Record<string, unknown>>>([]);
const selectedId = ref<string | null>(null);
const detail = ref<{
  meta: Record<string, unknown>;
  brickMd: string;
  files: Array<{ path: string; content: string }>;
} | null>(null);
const creating = ref(false);
const pendingWarnings = ref<Array<{ label: string; rule: string; sample: string }>>([]);

const form = reactive({
  id: "",
  title: "",
  summary: "",
  tagsText: "",
  brickMd: "# 适用场景\n\n## 契约说明\n",
  filePath: "index.ts",
  fileContent: ""
});

const brickHtml = computed(() => renderMarkdown(detail.value?.brickMd || ""));

async function reload() {
  bricks.value = await window.myvibe.listBricks({ query: query.value.trim() || undefined });
}

async function selectBrick(id: string) {
  creating.value = false;
  selectedId.value = id;
  detail.value = await window.myvibe.getBrick(id, true);
}

function startNew() {
  creating.value = true;
  Object.assign(form, {
    id: "",
    title: "",
    summary: "",
    tagsText: "",
    brickMd: "# 适用场景\n\n## 契约说明\n",
    filePath: "index.ts",
    fileContent: ""
  });
}

function editCurrent() {
  if (!detail.value) return;
  creating.value = true;
  Object.assign(form, {
    id: String(detail.value.meta.id || ""),
    title: String(detail.value.meta.title || ""),
    summary: String(detail.value.meta.summary || ""),
    tagsText: Array.isArray(detail.value.meta.tags) ? detail.value.meta.tags.join(", ") : "",
    brickMd: detail.value.brickMd,
    filePath: detail.value.files[0]?.path || "index.ts",
    fileContent: detail.value.files[0]?.content || ""
  });
}

async function submitBrick(allowSensitive: boolean) {
  pendingWarnings.value = [];
  const res = await window.myvibe.publishBrick({
    id: form.id.trim(),
    title: form.title.trim() || undefined,
    summary: form.summary.trim(),
    tags: form.tagsText
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean),
    brickMd: form.brickMd,
    files: [{ path: form.filePath.trim(), content: form.fileContent }],
    allowSensitive
  });

  if (res.requiresConfirmation) {
    pendingWarnings.value = res.securityWarnings || [];
    return;
  }

  creating.value = false;
  await reload();
  emit("refresh-status");
  if (res.id) await selectBrick(res.id);
  emit("notify", res.hasSensitiveHint ? "积木已保存（含敏感软警告标记）" : "积木已保存到本地");
}

async function removeBrick() {
  if (!detail.value) return;
  await window.myvibe.deleteBrick(String(detail.value.meta.id));
  detail.value = null;
  selectedId.value = null;
  await reload();
  emit("refresh-status");
  emit("notify", "已删除积木");
}

onMounted(() => {
  void reload();
});
</script>
