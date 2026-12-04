<template>
  <div class="split-pane" :class="{ 'has-detail': Boolean(detail || creating) }">
    <aside class="list-pane">
      <div class="list-toolbar">
        <div class="search-row">
          <div class="search-box">
            <span class="search-icon"><LineIcon name="search" :size="14" /></span>
            <input
              :value="query"
              class="input"
              placeholder="搜索代码轮子..."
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

        <div v-if="knownCategories.length > 0" class="chips">
          <button
            type="button"
            class="chip"
            :class="{ active: category === '' }"
            @click="setCategory('')"
          >
            全部
          </button>
          <button
            v-for="cat in knownCategories"
            :key="cat.key"
            type="button"
            class="chip"
            :class="{ active: category === cat.key }"
            @click="setCategory(cat.key)"
          >
            {{ cat.label }}
          </button>
        </div>
      </div>

      <div class="list-scroll">
        <div v-if="bricks.length === 0" class="empty-state">
          <div class="empty-icon-well"><LineIcon name="blocks" :size="22" /></div>
          <div>暂无匹配的代码轮子</div>
        </div>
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
            <span v-else class="badge">v{{ b.version }}</span>
          </div>
          <div class="meta-line">{{ b.id }} · {{ (b.stack || []).join(' / ') || b.categoryLabel }}</div>
          <div class="meta-line">{{ b.summary }}</div>
        </div>
      </div>
    </aside>

    <PaneResizer
      storage-key="myvibe:pane-width:bricks"
      :default-width="332"
      :min-width="240"
      :max-width="580"
    />

    <section class="detail-pane">
      <template v-if="creating">
        <div class="detail-header">
          <div class="detail-header-left">
            <button type="button" class="btn btn-sm mobile-back-btn" @click="creating = false">
              <LineIcon name="arrow-left" :size="14" />
              <span>返回</span>
            </button>
            <div class="detail-header-main">
              <div class="detail-title">新建 / 更新代码轮子</div>
            </div>
          </div>
          <div class="detail-header-actions">
            <button type="button" class="btn btn-sm" @click="creating = false">取消</button>
            <button type="button" class="btn btn-sm btn-primary" @click="submitBrick(false)">保存代码轮子</button>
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
                @click="openRepoExtractPopover"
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

            <!-- 从本机项目勾选源码一键提取面板（无边框融合 + 吸顶过滤 + 悬停细滚动条） -->
            <div v-if="extractPanelOpen" class="extract-panel">
              <div class="extract-repo-bar">
                <span class="extract-bar-label">本机项目</span>
                <div class="extract-repo-pills">
                  <button
                    v-for="repo in localGitRepos"
                    :key="repo.path"
                    type="button"
                    class="chip"
                    :class="{ active: extractRepoPath === repo.path }"
                    :title="repo.path"
                    @click="selectExtractRepo(repo.path)"
                  >
                    {{ repo.name }}
                  </button>
                  <button
                    v-if="extractRepoPath && !localGitRepos.some((r) => r.path === extractRepoPath)"
                    type="button"
                    class="chip active"
                    :title="extractRepoPath"
                    @click="selectExtractRepo(extractRepoPath)"
                  >
                    {{ extractRepoName(extractRepoPath) }}
                  </button>
                  <button
                    type="button"
                    class="chip"
                    data-tip="指定其他本机源码目录"
                    @click="pickOtherExtractDir"
                  >
                    选择其他文件夹…
                  </button>
                </div>
              </div>

              <div v-if="showCustomRepoInput" class="extract-custom-dir">
                <input
                  v-model="customRepoPathDraft"
                  class="input"
                  style="height: 30px; font-size: 12px"
                  placeholder="输入本地项目路径，如 D:\projects\my-app"
                  @keydown.enter.prevent="confirmCustomExtractDir"
                />
                <button type="button" class="btn btn-sm" @click="confirmCustomExtractDir">读取</button>
              </div>

              <template v-if="extractRepoPath">
                <div class="extract-file-scroll">
                  <div class="extract-filter-sticky">
                    <input
                      v-model="extractFilter"
                      class="input extract-filter-input"
                      placeholder="搜索项目源码路径..."
                    />
                  </div>
                  <div v-if="extractLoading" class="extract-empty">正在读取项目源码列表...</div>
                  <div v-else-if="filteredExtractFiles.length === 0" class="extract-empty">
                    {{ extractRepoFiles.length === 0 ? '未发现可提取的源码文件' : '无匹配源码路径' }}
                  </div>
                  <label
                    v-for="item in filteredExtractFiles"
                    :key="item.path"
                    class="extract-file-row"
                    :class="{ checked: selectedExtractSet.has(item.path) }"
                  >
                    <input
                      type="checkbox"
                      :checked="selectedExtractSet.has(item.path)"
                      @change="toggleExtractFile(item.path)"
                    />
                    <span class="extract-file-path" :title="item.path">{{ item.path }}</span>
                    <span class="badge extract-size-badge">{{ formatFileSize(item.sizeBytes) }}</span>
                  </label>
                </div>

                <div class="extract-panel-foot">
                  <span class="meta-line" style="margin-top: 0">
                    已选 {{ selectedExtractPaths.length }} / 20
                  </span>
                  <div style="display: flex; align-items: center; gap: 6px">
                    <button type="button" class="btn btn-sm" @click="extractPanelOpen = false">收起</button>
                    <button
                      type="button"
                      class="btn btn-sm btn-primary"
                      :disabled="selectedExtractPaths.length === 0 || extractImporting"
                      @click="importSelectedRepoFiles"
                    >
                      导入选中 ({{ selectedExtractPaths.length }})
                    </button>
                  </div>
                </div>
              </template>
              <div v-else-if="localGitRepos.length === 0 && !showCustomRepoInput" class="extract-empty">
                请点击“选择其他文件夹…”指定本地项目目录
              </div>
            </div>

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

      <template v-else-if="detail">
        <div class="detail-header">
          <div class="detail-header-left">
            <button type="button" class="btn btn-sm mobile-back-btn" @click="clearSelection">
              <LineIcon name="arrow-left" :size="14" />
              <span>返回</span>
            </button>
            <div class="detail-header-main">
              <div class="detail-title">
                <span>{{ detail.meta.title }}</span>
                <span class="badge">v{{ detail.meta.version }}</span>
              </div>
              <div class="detail-sub" :title="`${detail.meta.id} · ${detail.meta.summary}`">
                {{ detail.meta.id }} · {{ detail.meta.summary }}
              </div>
            </div>
          </div>
          <div class="detail-header-actions">
            <div ref="deliverPopoverWrapRef" class="persona-repo-anchor">
              <button
                type="button"
                class="btn btn-sm btn-primary"
                data-tip="一键投递源码到本机项目子目录"
                @click="toggleDeliverPopover"
              >
                <LineIcon name="folder-open" :size="14" />
                <span>投递到项目</span>
                <LineIcon name="chevron-down" :size="11" />
              </button>

              <div v-if="deliverPopoverOpen" class="persona-repo-popover">
                <div class="persona-repo-head">选择目标项目并投递源码</div>
                <div class="brick-deliver-subdir">
                  <span class="meta-line" style="margin-top: 0; white-space: nowrap">目标子目录</span>
                  <input
                    v-model="deliverSubDir"
                    class="input"
                    style="height: 26px; font-size: 12px"
                    placeholder="如 src/components"
                  />
                </div>
                <div v-if="localGitRepos.length > 0" class="persona-repo-list">
                  <button
                    v-for="repo in localGitRepos"
                    :key="repo.path"
                    type="button"
                    class="persona-repo-item"
                    @click="deliverToRepo(repo.path)"
                  >
                    <LineIcon name="folder" :size="13" />
                    <span class="persona-repo-name">{{ repo.name }}</span>
                    <span class="persona-repo-path">{{ repo.path }}</span>
                  </button>
                </div>
                <div v-else class="persona-repo-empty">未在旁路目录发现本地项目</div>
                <div class="persona-repo-foot">
                  <button type="button" class="persona-repo-other" @click="pickOtherDeliverDir">
                    选择其他文件夹…
                  </button>
                </div>
              </div>
            </div>
            <button type="button" class="btn btn-sm" @click="editCurrent">
              <LineIcon name="edit" :size="14" />
              <span>更新版本</span>
            </button>
            <button type="button" class="btn btn-sm btn-danger" @click="removeBrick">
              <LineIcon name="trash" :size="14" />
              <span>删除</span>
            </button>
          </div>
        </div>

        <div class="detail-scroll">
          <div class="prose-wrap">
            <div v-if="detail.meta.hasSensitiveHint" class="alert-box warn">
              该代码轮子在本地保存时触发了敏感信息软警告（本地允许留存，对外分享或推外部 Git 时将亮红灯提醒）。
            </div>
            <div v-if="referencingNotes.length > 0" class="knowledge-link-bar">
              <span class="knowledge-link-label">关联经验笔记</span>
              <button
                v-for="note in referencingNotes"
                :key="note.id"
                type="button"
                class="knowledge-jump-pill"
                :title="note.summary"
                @click="$emit('jump-note', note.id)"
              >
                <LineIcon name="book" :size="12" />
                <span>{{ note.title }} →</span>
              </button>
            </div>
            <div class="md-body" v-html="brickHtml" />
            <h4 style="margin: 20px 0 10px">源码文件（共 {{ detail.files.length }} 个）</h4>
            <div v-if="detail.files.length > 1" class="file-tabs detail-file-tabs">
              <button
                type="button"
                class="file-tab"
                :class="{ active: viewFileTab === '__all__' }"
                @click="viewFileTab = '__all__'"
              >
                全部 ({{ detail.files.length }})
              </button>
              <button
                v-for="f in detail.files"
                :key="f.path"
                type="button"
                class="file-tab"
                :class="{ active: viewFileTab === f.path }"
                @click="viewFileTab = f.path"
              >
                {{ f.path }}
              </button>
            </div>
            <div v-for="f in displayedDetailFiles" :key="f.path" style="margin-bottom: 14px">
              <div class="brick-file-head">
                <span class="brick-file-path">{{ f.path }}</span>
                <button type="button" class="btn btn-sm" @click="copySourceFile(f.path, f.content)">
                  <LineIcon :name="copiedFilePath === f.path ? 'check' : 'clipboard'" :size="13" />
                  <span>{{ copiedFilePath === f.path ? '已复制' : '复制' }}</span>
                </button>
              </div>
              <pre class="code-block">{{ f.content }}</pre>
            </div>
          </div>
        </div>
      </template>

      <div v-else class="empty-state">
        <div class="empty-icon-well"><LineIcon name="blocks" :size="22" /></div>
        <div>从左侧选择一个代码轮子查看说明与源码</div>
      </div>
    </section>

    <!-- 本地软警告二次确认弹窗 -->
    <div v-if="pendingWarnings.length > 0" class="modal-mask">
      <div class="modal-card">
        <h3 style="margin: 0 0 8px; color: var(--warn-text)">检测到疑似敏感信息（软警告）</h3>
        <div class="alert-box warn">
          <div v-for="(w, idx) in pendingWarnings" :key="idx">
            • {{ w.label }}：{{ formatSecurityRule(w.rule) }}（{{ w.sample }}）
          </div>
        </div>
        <div class="meta-line" style="margin-bottom: 14px">
          本地开发调试可确认后继续保存（将自动标记为“对外导出前需处理”）。确认仍保存到本地吗？
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 8px">
          <button type="button" class="btn" @click="pendingWarnings = []">返回脱敏</button>
          <button type="button" class="btn btn-warn" @click="submitBrick(true)">确认仍保存到本地</button>
        </div>
      </div>
    </div>

    <!-- Web 调试模式下输入目标目录路径投递代码轮子 -->
    <div v-if="deliverModalOpen" class="modal-mask" @click.self="deliverModalOpen = false">
      <div class="modal-card">
        <h3 style="margin: 0 0 8px; font-size: 15px">投递代码轮子到目录</h3>
        <div class="meta-line" style="margin-bottom: 10px">
          输入目标项目文件夹路径，将把「{{ detail?.meta.title }}」的全部源码文件写入该目录：
        </div>
        <input
          v-model="deliverDirDraft"
          class="input"
          placeholder="例如：D:\projects\my-app\src\components"
          @keydown.enter="confirmWebDeliver"
        />
        <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px">
          <button type="button" class="btn" @click="deliverModalOpen = false">取消</button>
          <button type="button" class="btn btn-primary" @click="confirmWebDeliver">确认投递</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 代码轮子管理视图：
 * 支持实时检索、多文件源码标签页新建/更新（保留已有 stack/tags/aliases）、Markdown 契约预览及软警告放行保存。
 */
import type {
  BrickFileEntry,
  BrickMeta,
  DiscoveredGitRepo,
  NoteMeta,
  RepoCandidateFileEntry,
  SensitiveWarning
} from "@myvibe/core";
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatFileSize, formatSecurityRule } from "../utils/i18nLabels.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import { renderMarkdown } from "../utils/markdown.js";
import PaneResizer from "./common/PaneResizer.vue";
import LineIcon from "./icons/LineIcon.vue";

const props = defineProps<{
  focusTargetId?: string | null;
  focusSeq?: number;
}>();

const emit = defineEmits<{
  (e: "refresh-status"): void;
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "jump-note", id: string): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

const query = ref("");
const isComposing = ref(false);
const category = ref("");
const knownCategories = ref<Array<{ key: string; label: string }>>([]);
const bricks = ref<BrickMeta[]>([]);
const allNotes = ref<NoteMeta[]>([]);
const selectedId = ref<string | null>(null);
const detail = ref<{ meta: BrickMeta; brickMd: string; files: BrickFileEntry[] } | null>(null);
const creating = ref(false);
const pendingWarnings = ref<SensitiveWarning[]>([]);
const activeFileIdx = ref(0);
const viewFileTab = ref("__all__");
const brickMdMode = ref<"edit" | "split">("edit");
const extractPanelOpen = ref(false);
const extractRepoPath = ref("");
const extractRepoFiles = ref<RepoCandidateFileEntry[]>([]);
const extractFilter = ref("");
const selectedExtractPaths = ref<string[]>([]);
const extractLoading = ref(false);
const extractImporting = ref(false);
const showCustomRepoInput = ref(false);
const customRepoPathDraft = ref("");
const copiedFilePath = ref("");
const deliverModalOpen = ref(false);
const deliverDirDraft = ref("");
const deliverPopoverOpen = ref(false);
const deliverPopoverWrapRef = ref<HTMLElement | null>(null);
const localGitRepos = ref<DiscoveredGitRepo[]>([]);
const deliverSubDir = ref("src");
let copyTimer: number | undefined;
let searchTimer: number | undefined;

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
const draftBrickHtml = computed(() => renderMarkdown(form.brickMd || ""));
const displayedDetailFiles = computed(() => {
  if (!detail.value) return [];
  if (detail.value.files.length <= 1 || viewFileTab.value === "__all__") {
    return detail.value.files;
  }
  const matched = detail.value.files.filter((f) => f.path === viewFileTab.value);
  return matched.length > 0 ? matched : detail.value.files;
});
const selectedExtractSet = computed(() => new Set(selectedExtractPaths.value));
const filteredExtractFiles = computed(() => {
  const q = extractFilter.value.trim().toLowerCase();
  if (!q) return extractRepoFiles.value;
  return extractRepoFiles.value.filter((f) => f.path.toLowerCase().includes(q));
});
const referencingNotes = computed(() => {
  if (!detail.value) return [];
  const bid = detail.value.meta.id;
  return allNotes.value.filter((n) => Array.isArray(n.relatedBricks) && n.relatedBricks.includes(bid));
});

function splitList(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function clearSelection() {
  detail.value = null;
  selectedId.value = null;
  viewFileTab.value = "__all__";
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

function setCategory(next: string) {
  category.value = next;
  void reload();
}

async function reloadNotesIndex() {
  try {
    allNotes.value = await window.myvibe.listNotes();
  } catch {
    // 忽略次要反向关联加载异常
  }
}

async function reload() {
  const q = query.value.trim() || undefined;
  const c = category.value || undefined;
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.listBricks({ query: q, category: c })
  );
  if (res) {
    bricks.value = res;
    if (!q && !c) {
      const catMap = new Map<string, string>();
      for (const b of res) {
        if (b.category && !catMap.has(b.category)) {
          catMap.set(b.category, b.categoryLabel || b.category);
        }
      }
      knownCategories.value = [...catMap.entries()].map(([key, label]) => ({ key, label }));
    }
  }
}

async function selectBrick(id: string) {
  creating.value = false;
  extractPanelOpen.value = false;
  deliverPopoverOpen.value = false;
  viewFileTab.value = "__all__";
  selectedId.value = id;
  void reloadNotesIndex();
  const res = await runWithErrorToast(notify, () => window.myvibe.getBrick(id, true));
  if (res) {
    detail.value = {
      meta: res.meta,
      brickMd: res.brickMd,
      files: res.files || []
    };
    const cat = (res.meta.category || "").toLowerCase();
    deliverSubDir.value =
      cat === "vue" || cat === "uniapp"
        ? "src/components"
        : cat === "utils"
          ? "src/utils"
          : "src";
  }
}

function resetExtractState() {
  extractPanelOpen.value = false;
  extractFilter.value = "";
  selectedExtractPaths.value = [];
  showCustomRepoInput.value = false;
  customRepoPathDraft.value = "";
}

function startNew() {
  creating.value = true;
  activeFileIdx.value = 0;
  brickMdMode.value = "edit";
  resetExtractState();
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
  brickMdMode.value = "edit";
  resetExtractState();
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

function extractRepoName(dirPath: string): string {
  const cleaned = dirPath.replace(/[/\\]+$/, "");
  const parts = cleaned.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] || dirPath;
}

async function openRepoExtractPopover() {
  const next = !extractPanelOpen.value;
  extractPanelOpen.value = next;
  if (!next) return;
  if (localGitRepos.value.length === 0) {
    try {
      const repos = await window.myvibe.listLocalGitRepos();
      if (Array.isArray(repos)) localGitRepos.value = repos;
    } catch {
      // 忽略自动发现异常
    }
  }
  if (!extractRepoPath.value && localGitRepos.value.length > 0) {
    const preferred =
      localGitRepos.value.find((r) => r.name.toLowerCase() === "myvibe") ||
      localGitRepos.value[0];
    await selectExtractRepo(preferred.path);
  }
}

async function selectExtractRepo(repoPath: string) {
  const target = repoPath.trim();
  if (!target) return;
  extractRepoPath.value = target;
  extractFilter.value = "";
  selectedExtractPaths.value = [];
  showCustomRepoInput.value = false;
  extractLoading.value = true;
  try {
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.listRepoFiles(toIpcPlain({ repoPath: target }))
    );
    extractRepoFiles.value = Array.isArray(res) ? res : [];
  } finally {
    extractLoading.value = false;
  }
}

async function pickOtherExtractDir() {
  if (window.myvibe.isElectron === false) {
    showCustomRepoInput.value = !showCustomRepoInput.value;
    if (showCustomRepoInput.value) {
      customRepoPathDraft.value = extractRepoPath.value || "";
    }
    return;
  }
  const picked = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择源码项目目录")
  );
  if (picked) {
    await selectExtractRepo(picked);
  }
}

async function confirmCustomExtractDir() {
  const dir = customRepoPathDraft.value.trim();
  if (!dir) return;
  await selectExtractRepo(dir);
}

function toggleExtractFile(relPath: string) {
  const idx = selectedExtractPaths.value.indexOf(relPath);
  if (idx >= 0) {
    selectedExtractPaths.value.splice(idx, 1);
    return;
  }
  if (selectedExtractPaths.value.length >= 20) {
    notify("单次最多选择 20 个源码文件", true);
    return;
  }
  selectedExtractPaths.value.push(relPath);
}

function inferCategoryLabel(files: BrickFileEntry[]): string {
  const exts = new Set(
    files.map((f) => {
      const idx = f.path.lastIndexOf(".");
      return idx >= 0 ? f.path.slice(idx).toLowerCase() : "";
    })
  );
  if (exts.has(".vue")) return "Vue 组件";
  if (exts.has(".tsx") || exts.has(".jsx")) return "React 组件";
  if (exts.has(".ts") || exts.has(".js") || exts.has(".mjs")) return "TS 工具";
  if (exts.has(".css") || exts.has(".scss")) return "样式表";
  if (exts.has(".py")) return "Python 模块";
  return "源码模块";
}

async function importSelectedRepoFiles() {
  if (!extractRepoPath.value || selectedExtractPaths.value.length === 0) return;
  extractImporting.value = true;
  try {
    const imported = await runWithErrorToast(notify, () =>
      window.myvibe.readRepoFiles(
        toIpcPlain({
          repoPath: extractRepoPath.value,
          relPaths: selectedExtractPaths.value
        })
      )
    );
    if (!imported || imported.length === 0) return;

    const isUntouchedPlaceholder =
      form.files.length === 1 &&
      form.files[0].path.trim() === "index.ts" &&
      form.files[0].content === "";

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

    extractPanelOpen.value = false;
    selectedExtractPaths.value = [];
    notify(`已导入 ${imported.length} 个源码文件`);
  } finally {
    extractImporting.value = false;
  }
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
    window.myvibe.publishBrick(
      toIpcPlain({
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
    )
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
  notify(res.hasSensitiveHint ? "代码轮子已保存（含敏感软警告标记）" : "代码轮子已保存到本地");
}

async function removeBrick() {
  if (!detail.value) return;
  const id = detail.value.meta.id;
  const res = await runWithErrorToast(notify, () => window.myvibe.deleteBrick(id));
  if (!res) return;
  clearSelection();
  await reload();
  emit("refresh-status");
  notify("已删除代码轮子");
}

async function copySourceFile(filePath: string, content: string) {
  try {
    await navigator.clipboard.writeText(content);
    copiedFilePath.value = filePath;
    if (copyTimer) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copiedFilePath.value = "";
    }, 1500);
    notify(`已复制：${filePath}`);
  } catch {
    notify("剪贴板写入失败，请手动复制", true);
  }
}

async function deliverToDir(targetDir: string) {
  if (!detail.value) return;
  const id = detail.value.meta.id;
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.applyBrickToDir(toIpcPlain({ id, targetDir, overwrite: true }))
  );
  if (!res) return;
  notify(`已投递 ${res.writtenFiles.length} 个源码文件至 ${res.targetDir}`);
}

async function toggleDeliverPopover() {
  if (!detail.value) return;
  const next = !deliverPopoverOpen.value;
  deliverPopoverOpen.value = next;
  if (next && localGitRepos.value.length === 0) {
    try {
      localGitRepos.value = await window.myvibe.listLocalGitRepos();
    } catch {
      // 忽略自动发现异常
    }
  }
}

async function deliverToRepo(repoRoot: string) {
  deliverPopoverOpen.value = false;
  const sub = deliverSubDir.value.trim().replace(/^[/\\]+|[/\\]+$/g, "");
  const sep = repoRoot.includes("\\") ? "\\" : "/";
  const normalizedSub = sub.replace(/[/\\]+/g, sep);
  const fullTarget = normalizedSub ? `${repoRoot.replace(/[/\\]+$/, "")}${sep}${normalizedSub}` : repoRoot;
  await deliverToDir(fullTarget);
}

async function pickOtherDeliverDir() {
  deliverPopoverOpen.value = false;
  if (!detail.value) return;
  if (window.myvibe.isElectron === false) {
    deliverDirDraft.value = "";
    deliverModalOpen.value = true;
    return;
  }
  const picked = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择投递代码轮子的目标文件夹")
  );
  if (picked) {
    await deliverToDir(picked);
  }
}

async function confirmWebDeliver() {
  const dir = deliverDirDraft.value.trim();
  if (!dir) return;
  deliverModalOpen.value = false;
  await deliverToDir(dir);
}

function handleOutsideDeliverPopover(e: MouseEvent) {
  if (!deliverPopoverOpen.value) return;
  const wrap = deliverPopoverWrapRef.value;
  if (wrap && !wrap.contains(e.target as Node)) {
    deliverPopoverOpen.value = false;
  }
}

function onBrickKeyDown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && creating.value && pendingWarnings.value.length === 0) {
    e.preventDefault();
    void submitBrick(false);
  }
}

watch(
  [() => props.focusTargetId, () => props.focusSeq],
  ([id]) => {
    if (id) {
      void selectBrick(id);
    }
  },
  { immediate: true }
);

onMounted(() => {
  document.addEventListener("mousedown", handleOutsideDeliverPopover, true);
  window.addEventListener("keydown", onBrickKeyDown);
  void reload();
  void reloadNotesIndex();
  void window.myvibe
    .listLocalGitRepos()
    .then((repos) => {
      if (Array.isArray(repos)) localGitRepos.value = repos;
    })
    .catch(() => {});
});

onBeforeUnmount(() => {
  document.removeEventListener("mousedown", handleOutsideDeliverPopover, true);
  window.removeEventListener("keydown", onBrickKeyDown);
  if (searchTimer) window.clearTimeout(searchTimer);
  if (copyTimer) window.clearTimeout(copyTimer);
});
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

.md-split-preview::-webkit-scrollbar,
.extract-file-scroll::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}

.md-split-preview::-webkit-scrollbar-track,
.extract-file-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.md-split-preview::-webkit-scrollbar-thumb,
.extract-file-scroll::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.md-split-preview:hover::-webkit-scrollbar-thumb,
.extract-file-scroll:hover::-webkit-scrollbar-thumb {
  background: rgba(22, 29, 41, 0.18);
}

.btn.is-active-tool {
  background: var(--bg-active);
  border-color: var(--btn-ink);
}

.extract-panel {
  border-radius: 10px;
  background: var(--bg-sidebar);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.extract-repo-bar {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.extract-bar-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-2);
  line-height: 26px;
  white-space: nowrap;
  flex: none;
}

.extract-repo-pills {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
}

.extract-custom-dir {
  display: flex;
  align-items: center;
  gap: 6px;
}

.extract-file-scroll {
  max-height: 240px;
  overflow-y: auto;
  padding: 0 2px 4px;
  border-radius: 8px;
  background: var(--bg-canvas);
}

.extract-filter-sticky {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--bg-canvas);
  padding: 6px 6px 6px;
  border-bottom: 1px solid var(--border);
}

.extract-filter-input {
  height: 28px;
  font-size: 12px;
}

.extract-file-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-1);
  transition: background 0.1s ease;
}

.extract-file-row:hover {
  background: var(--bg-hover);
}

.extract-file-row.checked {
  background: var(--bg-subtle);
}

.extract-file-row input[type="checkbox"] {
  margin: 0;
  flex: none;
  accent-color: var(--btn-ink);
}

.extract-file-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: Consolas, "Cascadia Code", monospace;
}

.extract-size-badge {
  flex: none;
  font-size: 10.5px;
}

.extract-empty {
  padding: 16px 8px;
  text-align: center;
  font-size: 12px;
  color: var(--text-3);
}

.extract-panel-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.detail-file-tabs {
  margin-bottom: 12px;
}

@media (max-width: 900px) {
  .md-split-grid {
    grid-template-columns: 1fr;
  }
}
</style>
