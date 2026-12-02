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
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px">
            <input v-model="form.id" class="input" placeholder="ASCII ID，如 utils/my-helper" />
            <input v-model="form.categoryLabel" class="input" placeholder="分类显示名（可选）" />
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px">
            <input v-model="form.title" class="input" placeholder="中文标题" />
            <input v-model="form.aliasesText" class="input" placeholder="别名（逗号分隔，可选）" />
          </div>
          <input v-model="form.summary" class="input" placeholder="一句话简介（必填）" />
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px">
            <input v-model="form.stackText" class="input" placeholder="技术栈（逗号分隔，如 vue3, ts）" />
            <input v-model="form.tagsText" class="input" placeholder="标签（逗号分隔）" />
          </div>
          <textarea v-model="form.brickMd" class="textarea" rows="5" placeholder="BRICK.md 接入说明书" />

          <div class="file-tabs">
            <button
              v-for="(f, idx) in form.files"
              :key="idx"
              type="button"
              class="file-tab"
              :class="{ active: activeFileIdx === idx }"
              @click="activeFileIdx = idx"
            >
              {{ f.path || `文件 ${idx + 1}` }}
            </button>
            <button type="button" class="btn" @click="addFileEntry">+ 添加源码文件</button>
            <button
              v-if="form.files.length > 1"
              type="button"
              class="btn btn-danger"
              @click="removeCurrentFileEntry"
            >
              移除当前文件
            </button>
          </div>

          <template v-if="activeFile">
            <input v-model="activeFile.path" class="input" placeholder="源码相对路径，如 index.ts" />
            <textarea
              v-model="activeFile.content"
              class="textarea"
              rows="9"
              style="font-family: Consolas, monospace"
              placeholder="源码内容..."
            />
          </template>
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
/**
 * 代码轮子管理视图：
 * 支持多文件源码标签页新建/更新（保留已有 stack/tags/aliases）、契约文档预览以及敏感密钥软警告二次确认保存。
 */
import type { BrickFileEntry, BrickMeta, SensitiveWarning } from "@myvibe/core";
import { computed, onMounted, reactive, ref } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import { renderMarkdown } from "../utils/markdown.js";

const emit = defineEmits<{
  (e: "refresh-status"): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

const query = ref("");
const bricks = ref<BrickMeta[]>([]);
const selectedId = ref<string | null>(null);
const detail = ref<{ meta: BrickMeta; brickMd: string; files: BrickFileEntry[] } | null>(null);
const creating = ref(false);
const pendingWarnings = ref<SensitiveWarning[]>([]);
const activeFileIdx = ref(0);

const form = reactive<{
  id: string;
  categoryLabel: string;
  title: string;
  aliasesText: string;
  summary: string;
  stackText: string;
  tagsText: string;
  brickMd: string;
  files: BrickFileEntry[];
}>({
  id: "",
  categoryLabel: "",
  title: "",
  aliasesText: "",
  summary: "",
  stackText: "",
  tagsText: "",
  brickMd: "# 适用场景\n\n## 契约说明\n",
  files: [{ path: "index.ts", content: "" }]
});

const activeFile = computed(() => form.files[activeFileIdx.value] || form.files[0]);
const brickHtml = computed(() => renderMarkdown(detail.value?.brickMd || ""));

function splitList(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function reload() {
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.listBricks({ query: query.value.trim() || undefined })
  );
  if (res) bricks.value = res;
}

async function selectBrick(id: string) {
  creating.value = false;
  selectedId.value = id;
  const res = await runWithErrorToast(notify, () => window.myvibe.getBrick(id, true));
  if (res) {
    detail.value = {
      meta: res.meta,
      brickMd: res.brickMd,
      files: res.files || []
    };
  }
}

function startNew() {
  creating.value = true;
  activeFileIdx.value = 0;
  form.id = "";
  form.categoryLabel = "";
  form.title = "";
  form.aliasesText = "";
  form.summary = "";
  form.stackText = "";
  form.tagsText = "";
  form.brickMd = "# 适用场景\n\n## 契约说明\n";
  form.files = [{ path: "index.ts", content: "" }];
}

function editCurrent() {
  if (!detail.value) return;
  creating.value = true;
  activeFileIdx.value = 0;
  const m = detail.value.meta;
  form.id = m.id;
  form.categoryLabel = m.categoryLabel || "";
  form.title = m.title || "";
  form.aliasesText = (m.aliases || []).join(", ");
  form.summary = m.summary || "";
  form.stackText = (m.stack || []).join(", ");
  form.tagsText = (m.tags || []).join(", ");
  form.brickMd = detail.value.brickMd;
  form.files =
    detail.value.files.length > 0
      ? detail.value.files.map((f) => ({ path: f.path, content: f.content }))
      : [{ path: "index.ts", content: "" }];
}

function addFileEntry() {
  form.files.push({ path: `module-${form.files.length + 1}.ts`, content: "" });
  activeFileIdx.value = form.files.length - 1;
}

function removeCurrentFileEntry() {
  if (form.files.length <= 1) return;
  form.files.splice(activeFileIdx.value, 1);
  if (activeFileIdx.value >= form.files.length) {
    activeFileIdx.value = form.files.length - 1;
  }
}

async function submitBrick(allowSensitive: boolean) {
  pendingWarnings.value = [];
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.publishBrick({
      id: form.id.trim(),
      categoryLabel: form.categoryLabel.trim() || undefined,
      title: form.title.trim() || undefined,
      aliases: splitList(form.aliasesText),
      summary: form.summary.trim(),
      stack: splitList(form.stackText),
      tags: splitList(form.tagsText),
      brickMd: form.brickMd,
      files: form.files.map((f) => ({ path: f.path.trim(), content: f.content })),
      allowSensitive
    })
  );
  if (!res) return;

  if (res.requiresConfirmation) {
    pendingWarnings.value = res.securityWarnings || [];
    return;
  }

  creating.value = false;
  await reload();
  emit("refresh-status");
  if (res.id) await selectBrick(res.id);
  notify(res.hasSensitiveHint ? "积木已保存（含敏感软警告标记）" : "积木已保存到本地");
}

async function removeBrick() {
  if (!detail.value) return;
  const id = detail.value.meta.id;
  const res = await runWithErrorToast(notify, () => window.myvibe.deleteBrick(id));
  if (!res) return;
  detail.value = null;
  selectedId.value = null;
  await reload();
  emit("refresh-status");
  notify("已删除积木");
}

onMounted(() => {
  void reload();
});
</script>
