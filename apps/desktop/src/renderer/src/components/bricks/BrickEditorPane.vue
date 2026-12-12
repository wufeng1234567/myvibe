<template>
  <div class="detail-header">
    <div class="detail-header-left">
      <button type="button" class="btn btn-sm mobile-back-btn" @click="emit('cancel')">
        <LineIcon name="arrow-left" :size="14" />
        <span>返回</span>
      </button>
      <div class="detail-header-main">
        <div class="detail-title">新建 / 更新代码轮子</div>
      </div>
    </div>
    <div class="detail-header-actions">
      <button type="button" class="btn btn-sm" @click="emit('cancel')">取消</button>
      <button type="button" class="btn btn-sm btn-primary" @click="emit('save')">保存代码轮子</button>
    </div>
  </div>

  <div class="detail-scroll">
    <div class="form-stack">
      <div class="form-grid-2">
        <div class="field-group">
          <label class="field-label">唯一标识 *</label>
          <input v-model="form.id" class="input" placeholder="小写英文双段，如 utils/my-helper" />
        </div>
        <div class="field-group">
          <label class="field-label">分类显示名</label>
          <input v-model="form.categoryLabel" class="input" placeholder="如：工具函数（可选）" />
        </div>
      </div>
      <div class="form-grid-2">
        <div class="field-group">
          <label class="field-label">中文标题</label>
          <input v-model="form.title" class="input" placeholder="代码轮子中文名称" />
        </div>
        <div class="field-group">
          <label class="field-label">搜索别名</label>
          <input v-model="form.aliasesText" class="input" placeholder="逗号分隔（可选）" />
        </div>
      </div>
      <div class="field-group">
        <label class="field-label">一句话简介 *</label>
        <input v-model="form.summary" class="input" placeholder="说明核心能力与适用场景（必填）" />
      </div>
      <div class="form-grid-2">
        <div class="field-group">
          <label class="field-label">技术栈</label>
          <input v-model="form.stackText" class="input" placeholder="逗号分隔，如 vue3, ts" />
        </div>
        <div class="field-group">
          <label class="field-label">检索标签</label>
          <input v-model="form.tagsText" class="input" placeholder="逗号分隔" />
        </div>
      </div>
      <div class="field-group">
        <div class="field-label-row">
          <label class="field-label">使用说明（Markdown）</label>
          <div class="seg-control" role="tablist" aria-label="说明编辑模式">
            <button
              type="button"
              class="seg-btn"
              :class="{ active: brickMdMode === 'edit' }"
              data-tip="仅编辑 Markdown 说明"
              @click="brickMdMode = 'edit'"
            >
              编辑
            </button>
            <button
              type="button"
              class="seg-btn"
              :class="{ active: brickMdMode === 'split' }"
              data-tip="左侧编辑右侧实时预览"
              @click="brickMdMode = 'split'"
            >
              <LineIcon name="columns" :size="12" />
              <span>分屏</span>
            </button>
          </div>
        </div>
        <div v-if="brickMdMode === 'split'" class="md-split-grid">
          <textarea
            v-model="form.brickMd"
            class="textarea md-split-textarea"
            rows="8"
            placeholder="接入说明书正文（支持 Markdown）"
          />
          <div class="md-split-preview md-body" v-html="draftBrickHtml" />
        </div>
        <textarea
          v-else
          v-model="form.brickMd"
          class="textarea"
          rows="6"
          placeholder="接入说明书正文（支持 Markdown）"
        />
      </div>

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
        <button type="button" class="btn btn-sm" @click="addFileEntry">
          <LineIcon name="plus" :size="13" />
          <span>添加源码文件</span>
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :class="{ 'is-active-tool': extractPanelOpen }"
          data-tip="从本机项目勾选源码一键提取"
          @click="extractPanelOpen = !extractPanelOpen"
        >
          <LineIcon name="folder-open" :size="13" />
          <span>从项目选文件</span>
        </button>
        <button
          v-if="form.files.length > 1"
          type="button"
          class="btn btn-sm btn-danger"
          @click="removeCurrentFileEntry"
        >
          移除当前文件
        </button>
      </div>

      <BrickRepoExtractor
        v-model:open="extractPanelOpen"
        @notify="(msg, isError) => emit('notify', msg, isError)"
        @import="onRepoImport"
      />

      <template v-if="activeFile">
        <div class="field-group">
          <label class="field-label">源码相对路径</label>
          <input v-model="activeFile.path" class="input" placeholder="如 index.ts" />
        </div>
        <div class="field-group">
          <label class="field-label">源码正文</label>
          <textarea
            v-model="activeFile.content"
            class="textarea"
            rows="10"
            style="font-family: Consolas, monospace"
            placeholder="在此输入源码内容..."
          />
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 代码轮子「新建 / 更新」编辑区（多根节点：顶部操作条 + 可滚动表单，直接填充父级 .detail-pane）：
 * 元数据表单、Markdown 说明（编辑 / 分屏预览）、多文件源码标签页，以及「从项目选文件」提取面板的导入合并。
 * 表单数据（reactive）与来源草稿由 BricksView 持有；本组件通过 `save` / `cancel` 上抛动作，
 * 并经 `update:originDraft` 回写「积木文件 → 源仓路径」绑定。父级以 key 重建本组件来重置本地 UI 状态。
 */
import type { BrickFileEntry, BrickOriginFileLink } from "@myvibe/core";
import { computed, ref } from "vue";
import { renderMarkdown } from "../../utils/markdown.js";
import LineIcon from "../icons/LineIcon.vue";
import BrickRepoExtractor from "./BrickRepoExtractor.vue";
import { inferCategoryLabel, type BrickFormState, type BrickOriginDraft } from "./brickFormUtils.js";

const props = defineProps<{
  form: BrickFormState;
  originDraft: BrickOriginDraft | null;
}>();

const emit = defineEmits<{
  (e: "save"): void;
  (e: "cancel"): void;
  (e: "update:originDraft", value: BrickOriginDraft | null): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

// 父级始终传入同一个 reactive 对象；以本地别名直接 v-model 其字段（避免直接改写 props.xxx）
const form = props.form;

const activeFileIdx = ref(0);
const brickMdMode = ref<"edit" | "split">("edit");
const extractPanelOpen = ref(false);

const activeFile = computed(() => form.files[activeFileIdx.value] || form.files[0]);
const draftBrickHtml = computed(() => renderMarkdown(form.brickMd || ""));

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

/**
 * 合并从本机项目导入的源码：
 * 未改动的占位文件被整体替换，否则按路径覆盖/追加；同时合并来源绑定草稿，并补全空的标题与分类名。
 */
function onRepoImport(payload: { repoPath: string; files: BrickFileEntry[] }) {
  const { repoPath, files: imported } = payload;
  const isUntouchedPlaceholder =
    form.files.length === 1 && form.files[0].path.trim() === "index.ts" && form.files[0].content === "";

  const prevDraft = props.originDraft;
  const keepPrev = !isUntouchedPlaceholder && prevDraft !== null && prevDraft.repoPath === repoPath;
  const mergedLinks = new Map<string, BrickOriginFileLink>();
  if (keepPrev && prevDraft) {
    for (const link of prevDraft.files) mergedLinks.set(link.brickPath, link);
  }
  for (const f of imported) {
    mergedLinks.set(f.path, { brickPath: f.path, repoRelPath: f.repoRelPath || f.path });
  }
  emit("update:originDraft", { repoPath, files: [...mergedLinks.values()] });

  if (isUntouchedPlaceholder) {
    form.files = imported.map((f) => ({ path: f.path, content: f.content }));
    activeFileIdx.value = 0;
  } else {
    let focusIdx = activeFileIdx.value;
    for (const entry of imported) {
      const existingIdx = form.files.findIndex((f) => f.path.trim() === entry.path);
      if (existingIdx >= 0) {
        form.files[existingIdx].content = entry.content;
        focusIdx = existingIdx;
      } else {
        form.files.push({ path: entry.path, content: entry.content });
        focusIdx = form.files.length - 1;
      }
    }
    activeFileIdx.value = focusIdx;
  }

  if (!form.title.trim()) {
    const firstBase = imported[0].path.split("/").pop() || "";
    const stem = firstBase.replace(/\.[^.]+$/, "");
    if (stem) form.title = stem;
  }
  if (!form.categoryLabel.trim()) {
    form.categoryLabel = inferCategoryLabel(imported);
  }
  emit("notify", `已导入 ${imported.length} 个源码文件`);
}
</script>

<style scoped>
.field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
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
  height: 22px;
  padding: 0 8px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-2);
  font-size: 11.5px;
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

.md-split-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  min-height: 200px;
}

.md-split-textarea {
  min-height: 200px;
  resize: vertical;
  font-family: Consolas, "Cascadia Code", monospace;
  font-size: 12.5px;
  line-height: 1.55;
}

.md-split-preview {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--bg-list);
  min-height: 200px;
  max-height: 360px;
  overflow-y: auto;
  font-size: 13px;
}

.md-split-preview::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}

.md-split-preview::-webkit-scrollbar-track {
  background: transparent;
}

.md-split-preview::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.md-split-preview:hover::-webkit-scrollbar-thumb {
  background: rgba(22, 29, 41, 0.18);
}

.btn.is-active-tool {
  background: var(--bg-active);
  border-color: var(--btn-ink);
}

@media (max-width: 900px) {
  .md-split-grid {
    grid-template-columns: 1fr;
  }
}
</style>
