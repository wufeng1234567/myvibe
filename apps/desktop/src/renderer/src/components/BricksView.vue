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
                <label class="field-label">唯一标识（如 utils/my-helper）</label>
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
              <label class="field-label">使用说明（Markdown）</label>
              <textarea v-model="form.brickMd" class="textarea" rows="6" placeholder="接入说明书正文（支持 Markdown）" />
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
                v-if="form.files.length > 1"
                type="button"
                class="btn btn-sm btn-danger"
                @click="removeCurrentFileEntry"
              >
                移除当前文件
              </button>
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
            <div v-for="f in detail.files" :key="f.path" style="margin-bottom: 14px">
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
  SensitiveWarning
} from "@myvibe/core";
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatSecurityRule } from "../utils/i18nLabels.js";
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
  deliverPopoverOpen.value = false;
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
    window.myvibe.applyBrickToDir({ id, targetDir, overwrite: true })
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
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && creating.value) {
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
