<template>
  <div
    class="split-pane"
    :class="{ 'has-detail': Boolean(selectedEntry), 'is-immersive': immersive }"
  >
    <!-- 左侧：本机 AI 客户端与规则清单 -->
    <aside class="list-pane">
      <div class="list-toolbar">
        <div class="search-row">
          <div class="search-box">
            <span class="search-icon"><LineIcon name="search" :size="14" /></span>
            <input
              :value="query"
              class="input"
              placeholder="搜索客户端、文件名或路径..."
              @compositionstart="isComposing = true"
              @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
              @input="onQueryInput(($event.target as HTMLInputElement).value)"
            />
          </div>
          <button
            type="button"
            class="btn btn-icon-only"
            :disabled="scanning"
            data-tip="重新扫描本机安装的客户端"
            @click="rescanAgents"
          >
            <LineIcon name="refresh" :size="15" />
          </button>
        </div>

        <div class="chips">
          <button
            type="button"
            class="chip"
            :class="{ active: filterMode === 'installed' }"
            data-tip="仅显示本机已安装或已有规则文件的客户端"
            @click="filterMode = 'installed'"
          >
            已安装 ({{ installedCount }})
          </button>
          <button
            type="button"
            class="chip"
            :class="{ active: filterMode === 'configured' }"
            data-tip="仅显示已有实际规则内容的客户端"
            @click="filterMode = 'configured'"
          >
            已有规则 ({{ configuredCount }})
          </button>
          <button
            type="button"
            class="chip"
            :class="{ active: filterMode === 'synced' }"
            data-tip="仅显示已开启常驻画像热同步的客户端"
            @click="filterMode = 'synced'"
          >
            已同步 ({{ syncedCount }})
          </button>
          <button
            type="button"
            class="chip"
            :class="{ active: filterMode === 'all' }"
            data-tip="查看全部内置与自动发现客户端"
            @click="filterMode = 'all'"
          >
            全部 ({{ sortedEntries.length }})
          </button>
        </div>
      </div>

      <div class="list-scroll">
        <div v-if="filteredEntries.length === 0" class="empty-state">
          <div class="empty-icon-well"><LineIcon name="terminal" :size="22" /></div>
          <div>{{ query.trim() ? '暂无匹配的客户端或规则路径' : '当前筛选下暂无客户端' }}</div>
        </div>
        <div
          v-for="entry in filteredEntries"
          :id="`agent-card-${entry.id}`"
          :key="entry.id"
          role="button"
          tabindex="0"
          class="item-card agent-list-card"
          :class="{ selected: selectedId === entry.id }"
          @click="selectAgent(entry.id)"
          @keydown.enter.prevent="selectAgent(entry.id)"
        >
          <div class="agent-card-row">
            <div class="agent-icon-frame">
              <img :src="resolveIcon(entry)" :alt="entry.name" class="agent-icon-img" />
            </div>
            <div class="agent-card-body">
              <div class="agent-card-top">
                <span class="agent-card-name" :title="entry.name">{{ entry.name }}</span>
                <span class="badge persona-agent-status" :class="statusClass(entry)">
                  {{ statusLabel(entry) }}
                </span>
              </div>
              <div class="agent-card-path" :title="entry.filePath">
                {{ formatCompactPath(entry.filePath) }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </aside>

    <!-- 右侧：全高 Markdown 预览、原文查看与直编区 -->
    <section class="detail-pane">
      <template v-if="selectedEntry">
        <div class="detail-header">
          <div class="detail-header-left">
            <button type="button" class="btn btn-sm mobile-back-btn" @click="selectedId = ''">
              <LineIcon name="arrow-left" :size="14" />
              <span>返回</span>
            </button>
            <div class="agent-detail-icon-frame">
              <img
                :src="resolveIcon(selectedEntry)"
                :alt="selectedEntry.name"
                class="agent-detail-icon-img"
              />
            </div>
            <div class="detail-header-main">
              <div class="detail-title">
                <span>{{ selectedEntry.name }}</span>
                <span
                  v-if="selectedEntry.detectedForms && selectedEntry.detectedForms.length > 0"
                  class="badge"
                >
                  {{ selectedEntry.detectedForms.join(' · ') }}
                </span>
              </div>
              <div class="detail-sub">{{ selectedEntry.scopeNote }}</div>
            </div>
          </div>

          <div class="detail-header-actions">
            <template v-if="editing">
              <button type="button" class="btn btn-sm" @click="cancelEdit">取消</button>
              <button
                type="button"
                class="btn btn-sm btn-primary"
                :disabled="saving"
                data-tip="保存到磁盘 (Ctrl+S)"
                @click="saveRule"
              >
                <LineIcon name="check" :size="13" />
                <span>{{ saving ? '保存中…' : '保存' }}</span>
              </button>
            </template>
            <template v-else>
              <div
                v-if="selectedEntry.editable && selectedEntry.fileExists && content.trim()"
                class="chips"
                style="margin-top: 0"
              >
                <button
                  type="button"
                  class="view-switch-inline"
                  :class="{ 'is-active': viewMode === 'rendered' }"
                  @click="viewMode = 'rendered'"
                >
                  预览
                </button>
                <button
                  type="button"
                  class="view-switch-inline"
                  :class="{ 'is-active': viewMode === 'raw' }"
                  @click="viewMode = 'raw'"
                >
                  原文
                </button>
              </div>
              <button
                v-if="selectedEntry.editable && selectedEntry.fileExists && content.trim()"
                type="button"
                class="btn btn-sm"
                data-tip="复制当前规则全文"
                @click="copyRuleContent"
              >
                <LineIcon :name="copiedContent ? 'check' : 'clipboard'" :size="13" />
                <span>{{ copiedContent ? '已复制' : '复制内容' }}</span>
              </button>
              <button
                v-if="selectedEntry.syncSupported"
                type="button"
                class="btn btn-sm"
                :class="{ 'is-sync-active': selectedEntry.syncEnabled }"
                :disabled="togglingSync"
                data-tip="自动将常驻画像热同步至该文件，保留原有内容"
                @click="toggleSync"
              >
                <LineIcon v-if="selectedEntry.syncEnabled" name="check" :size="13" />
                <span>{{ selectedEntry.syncEnabled ? '已同步画像' : '同步画像' }}</span>
              </button>
              <button
                v-if="selectedEntry.editable"
                type="button"
                class="btn btn-sm btn-primary"
                @click="startEdit"
              >
                <LineIcon name="edit" :size="13" />
                <span>{{ selectedEntry.fileExists ? '编辑' : '创建并编辑' }}</span>
              </button>
              <button
                type="button"
                class="btn btn-sm btn-icon-only"
                data-tip="全屏阅读 / 退出全屏 (Esc)"
                @click="immersive = !immersive"
              >
                <LineIcon :name="immersive ? 'minimize' : 'maximize'" :size="14" />
              </button>
            </template>
          </div>
        </div>

        <!-- 独立文件路径条：完整展示路径与快捷操作，避免与标题栏按钮挤占 -->
        <div class="agent-path-bar">
          <div class="agent-path-main">
            <LineIcon name="file-code" :size="13" class="agent-path-icon" />
            <code class="agent-path-text" :title="selectedEntry.filePath">{{ selectedEntry.filePath }}</code>
            <span v-if="selectedEntry.fileExists && selectedEntry.editable" class="agent-path-meta">
              {{ contentLineCount }} 行 · {{ formatFileSize(selectedEntry.sizeBytes) }}
            </span>
          </div>
          <div class="agent-path-actions">
            <button
              type="button"
              class="agent-path-btn"
              data-tip="复制该规则文件完整路径"
              @click="copyPath(selectedEntry.filePath)"
            >
              <LineIcon :name="copiedPath ? 'check' : 'clipboard'" :size="12" />
              <span>{{ copiedPath ? '已复制' : '复制路径' }}</span>
            </button>
            <button
              v-if="isElectron"
              type="button"
              class="agent-path-btn"
              data-tip="在资源管理器中定位"
              @click="revealRule(selectedEntry.id)"
            >
              <LineIcon name="folder-open" :size="12" />
              <span>打开目录</span>
            </button>
          </div>
        </div>

        <!-- 正文与编辑器全高舞台 -->
        <div class="agent-stage">
          <div v-if="editing" class="agent-editor-wrap">
            <textarea
              ref="editorRef"
              v-model="editBuffer"
              class="textarea agent-editor-textarea"
              spellcheck="false"
              placeholder="在此编写全局规则（支持 Markdown，按 Ctrl+S 保存）…"
            />
          </div>

          <div v-else-if="!selectedEntry.editable" class="detail-scroll">
            <div class="agent-prose-wrap" :class="{ 'is-wide': immersive }">
              <div class="persona-agent-readonly">
                <div class="meta-line" style="margin-top: 0">
                  Cursor 全局规则保存在客户端内部 SQLite（<code class="persona-inline-code">state.vscdb</code>），可在 Cursor Settings → Rules 查看与修改；项目级规则位于仓库目录 <code class="persona-inline-code">.cursor/rules/*.mdc</code>。
                </div>
                <div style="margin-top: 14px">
                  <button type="button" class="btn btn-primary btn-sm" @click="copyL0ForCursor">
                    <LineIcon name="clipboard" :size="13" />
                    <span>复制常驻画像规则</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div v-else-if="!selectedEntry.fileExists" class="empty-state">
            <div class="empty-icon-well"><LineIcon name="file-text" :size="22" /></div>
            <div>尚未创建 {{ selectedEntry.fileName }}</div>
            <div style="display: flex; align-items: center; gap: 8px; margin-top: 4px">
              <button type="button" class="btn btn-primary btn-sm" @click="startEdit">
                <LineIcon name="edit" :size="13" />
                <span>创建并编辑</span>
              </button>
              <button
                v-if="selectedEntry.syncSupported"
                type="button"
                class="btn btn-sm"
                :disabled="togglingSync"
                @click="toggleSync"
              >
                <span>同步画像自动生成</span>
              </button>
            </div>
          </div>

          <div v-else-if="!content.trim()" class="empty-state">
            <div class="empty-icon-well"><LineIcon name="file-text" :size="22" /></div>
            <div>{{ selectedEntry.fileName }} 内容为空</div>
            <div style="display: flex; align-items: center; gap: 8px; margin-top: 4px">
              <button type="button" class="btn btn-primary btn-sm" @click="startEdit">
                <LineIcon name="edit" :size="13" />
                <span>直接编辑</span>
              </button>
              <button
                v-if="selectedEntry.syncSupported"
                type="button"
                class="btn btn-sm"
                :disabled="togglingSync"
                @click="toggleSync"
              >
                <span>{{ selectedEntry.syncEnabled ? '刷新画像同步' : '同步画像' }}</span>
              </button>
            </div>
          </div>

          <div
            v-else-if="viewMode === 'rendered' && renderedHtml"
            class="detail-scroll"
          >
            <div class="agent-prose-wrap" :class="{ 'is-wide': immersive }">
              <div class="md-body" v-html="renderedHtml" />
            </div>
          </div>

          <div v-else class="detail-scroll">
            <pre class="agent-raw-viewer">{{ content }}</pre>
          </div>
        </div>
      </template>

      <div v-else class="empty-state">
        <div class="empty-icon-well"><LineIcon name="terminal" :size="22" /></div>
        <div>从左侧选择一款 AI 客户端查看或编辑全局规则</div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
/**
 * 本机 AI 客户端全局规则一级工作台：
 * - 自动扫描本机已安装客户端及其全局规则路径（AGENTS.md / CLAUDE.md / USER.md 等）
 * - 左侧固定清单 + 快捷筛选，右侧全高阅读预览、路径直达与按端开关画像热同步
 */
import type { AgentGlobalRuleEntry } from "@myvibe/core";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { getBuiltinAgentIconDataUrl } from "../utils/agentBrandMarks.js";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatFileSize } from "../utils/i18nLabels.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import { renderMarkdown } from "../utils/markdown.js";
import LineIcon from "./icons/LineIcon.vue";

const isElectron = window.myvibe.isElectron !== false;

const props = defineProps<{
  focusAgentId?: string | null;
  focusSeq?: number;
}>();

const emit = defineEmits<{
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "refresh-status"): void;
  (e: "catalog-updated", installedCount: number): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

type AgentFilterMode = "installed" | "configured" | "synced" | "all";

const entries = ref<AgentGlobalRuleEntry[]>([]);
const selectedId = ref("");
const content = ref("");
const editBuffer = ref("");
const editing = ref(false);
const viewMode = ref<"rendered" | "raw">("rendered");
const filterMode = ref<AgentFilterMode>("installed");
const query = ref("");
const isComposing = ref(false);
const immersive = ref(false);
const scanning = ref(false);
const saving = ref(false);
const togglingSync = ref(false);
const copiedPath = ref(false);
const copiedContent = ref(false);
const editorRef = ref<HTMLTextAreaElement | null>(null);
let pathCopyTimer: number | undefined;
let contentCopyTimer: number | undefined;
let stopPersonaWatch: (() => void) | undefined;

// 与核心层保持一致的展示排序，确保有实际规则内容的客户端优先展示（即便主进程尚未重启也能生效）
const sortedEntries = computed(() =>
  [...entries.value].sort(
    (a, b) =>
      Number(b.syncEnabled) - Number(a.syncEnabled) ||
      Number(b.fileExists && b.sizeBytes > 0) - Number(a.fileExists && a.sizeBytes > 0) ||
      Number(b.fileExists) - Number(a.fileExists) ||
      Number(b.clientInstalled) - Number(a.clientInstalled)
  )
);

const installedCount = computed(
  () => sortedEntries.value.filter((e) => e.clientInstalled || e.fileExists).length
);

const configuredCount = computed(
  () => sortedEntries.value.filter((e) => e.fileExists && (e.sizeBytes > 0 || !e.editable)).length
);

const syncedCount = computed(() => sortedEntries.value.filter((e) => e.syncEnabled).length);

const filteredEntries = computed(() => {
  let pool = sortedEntries.value;
  if (filterMode.value === "installed") {
    const installed = pool.filter((e) => e.clientInstalled || e.fileExists);
    if (installed.length > 0) pool = installed;
  } else if (filterMode.value === "configured") {
    pool = pool.filter((e) => e.fileExists && (e.sizeBytes > 0 || !e.editable));
  } else if (filterMode.value === "synced") {
    pool = pool.filter((e) => e.syncEnabled);
  }

  const q = query.value.trim().toLowerCase();
  if (!q) return pool;
  return pool.filter((e) =>
    `${e.name} ${e.fileName} ${e.filePath} ${e.scopeNote} ${(e.detectedForms || []).join(" ")}`
      .toLowerCase()
      .includes(q)
  );
});

const selectedEntry = computed(
  () => entries.value.find((e) => e.id === selectedId.value) || null
);

const contentLineCount = computed(() => {
  if (!content.value) return 0;
  return content.value.split(/\r?\n/).length;
});

// 预览模式下仅临时剥离独立行的 HTML 同步锚点注释，避免 markdown-it(html: false) 将 <!-- ... --> 转义为可见字符
const renderedHtml = computed(() => {
  const cleaned = (content.value || "").replace(/^\s*<!--[\s\S]*?-->\s*$/gm, "").trim();
  if (!cleaned) return "";
  return renderMarkdown(cleaned);
});

function resolveIcon(entry: AgentGlobalRuleEntry): string {
  return entry.iconDataUrl || getBuiltinAgentIconDataUrl(entry.id, entry.name);
}

function formatCompactPath(fp: string): string {
  return (fp || "")
    .replace(/^[A-Za-z]:\\Users\\[^\\]+\\/i, "~/")
    .replace(/^\/(?:Users|home)\/[^/]+\//, "~/")
    .replace(/\\/g, "/");
}

function statusLabel(entry: AgentGlobalRuleEntry): string {
  if (entry.syncEnabled) return "已同步";
  if (!entry.editable) return "内置库";
  if (entry.fileExists) return entry.sizeBytes > 0 ? "已配置" : "空文件";
  if (entry.clientInstalled) return "待创建";
  return "未安装";
}

function statusClass(entry: AgentGlobalRuleEntry): string {
  if (entry.syncEnabled) return "is-synced";
  if (entry.fileExists && entry.sizeBytes > 0) return "is-existing";
  if (entry.fileExists) return "is-installed";
  if (entry.clientInstalled) return "is-installed";
  return "is-absent";
}

function onQueryInput(val: string) {
  query.value = val;
}

function onCompositionEnd(val: string) {
  isComposing.value = false;
  query.value = val;
}

async function loadEntries(preserveSelected = true, forceRefresh = false) {
  const list = await runWithErrorToast(notify, () =>
    window.myvibe.listAgentRuleFiles(
      forceRefresh ? toIpcPlain({ forceRefresh: true }) : undefined
    )
  );
  if (!list) return;
  entries.value = list;
  emit("catalog-updated", installedCount.value);

  const visible = filteredEntries.value.length > 0 ? filteredEntries.value : sortedEntries.value;
  const nextId =
    preserveSelected && selectedId.value && list.some((e) => e.id === selectedId.value)
      ? selectedId.value
      : visible[0]?.id || "";
  if (nextId) {
    await selectAgent(nextId);
  }
}

async function rescanAgents() {
  if (scanning.value) return;
  scanning.value = true;
  try {
    await loadEntries(true, true);
    notify(`已扫描本机，共检测到 ${installedCount.value} 款 Agent`);
  } finally {
    scanning.value = false;
  }
}

async function selectAgent(agentId: string) {
  editing.value = false;
  selectedId.value = agentId;
  const detail = await runWithErrorToast(notify, () => window.myvibe.readAgentRuleFile(agentId));
  if (!detail) return;
  entries.value = entries.value.map((e) => (e.id === detail.entry.id ? detail.entry : e));
  content.value = detail.content;
  editBuffer.value = detail.content;
}

function startEdit() {
  if (!selectedEntry.value?.editable) return;
  editBuffer.value = content.value;
  editing.value = true;
  void nextTick(() => {
    editorRef.value?.focus();
  });
}

function cancelEdit() {
  editing.value = false;
  editBuffer.value = content.value;
}

async function saveRule() {
  const target = selectedEntry.value;
  if (!target?.editable || saving.value) return;
  saving.value = true;
  try {
    const detail = await runWithErrorToast(notify, () =>
      window.myvibe.saveAgentRuleFile(
        toIpcPlain({
          agentId: target.id,
          content: editing.value ? editBuffer.value : content.value
        })
      )
    );
    if (!detail) return;
    content.value = detail.content;
    editBuffer.value = detail.content;
    editing.value = false;
    entries.value = entries.value.map((e) => (e.id === detail.entry.id ? detail.entry : e));
    emit("catalog-updated", installedCount.value);
    emit("refresh-status");
    notify(`已保存：${detail.entry.name}`);
  } finally {
    saving.value = false;
  }
}

async function toggleSync() {
  const target = selectedEntry.value;
  if (!target?.syncSupported || togglingSync.value) return;
  togglingSync.value = true;
  try {
    const nextEnabled = !target.syncEnabled;
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.toggleAgentRuleSync(
        toIpcPlain({
          agentId: target.id,
          enabled: nextEnabled
        })
      )
    );
    if (!res) return;
    entries.value = res.entries;
    content.value = res.detail.content;
    editBuffer.value = res.detail.content;
    emit("catalog-updated", installedCount.value);
    emit("refresh-status");
    notify(nextEnabled ? `已开启 ${target.name} 画像同步` : `已关闭 ${target.name} 画像同步`);
  } finally {
    togglingSync.value = false;
  }
}

async function copyPath(filePath: string) {
  try {
    await navigator.clipboard.writeText(filePath);
    copiedPath.value = true;
    if (pathCopyTimer) window.clearTimeout(pathCopyTimer);
    pathCopyTimer = window.setTimeout(() => {
      copiedPath.value = false;
    }, 1500);
    notify(`已复制路径：${filePath}`);
  } catch {
    notify("写入剪贴板失败", true);
  }
}

async function copyRuleContent() {
  if (!content.value) return;
  try {
    await navigator.clipboard.writeText(content.value);
    copiedContent.value = true;
    if (contentCopyTimer) window.clearTimeout(contentCopyTimer);
    contentCopyTimer = window.setTimeout(() => {
      copiedContent.value = false;
    }, 1500);
    notify("已复制规则全文");
  } catch {
    notify("写入剪贴板失败", true);
  }
}

async function revealRule(agentId: string) {
  await runWithErrorToast(notify, () => window.myvibe.revealAgentRuleFile(agentId));
}

async function copyL0ForCursor() {
  try {
    const l0 = await window.myvibe.compilePersonaPreview(toIpcPlain({ mode: "l0" }));
    const text = l0?.promptBlock || "";
    if (!text) {
      notify("暂无常驻画像规则可复制", true);
      return;
    }
    await navigator.clipboard.writeText(text);
    notify("已复制常驻画像规则，可粘贴至 Cursor Rules");
  } catch {
    notify("复制常驻画像规则失败", true);
  }
}

function onKeyDown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    if (editing.value && selectedEntry.value?.editable) {
      e.preventDefault();
      void saveRule();
    }
    return;
  }
  if (e.key === "Escape") {
    if (immersive.value) {
      e.preventDefault();
      immersive.value = false;
      return;
    }
    if (editing.value && editBuffer.value === content.value) {
      e.preventDefault();
      cancelEdit();
    }
  }
}

watch(
  () => props.focusSeq,
  async () => {
    const targetId = props.focusAgentId;
    if (!targetId) return;
    if (entries.value.length === 0) {
      await loadEntries(false);
    }
    const found = entries.value.find((e) => e.id === targetId);
    if (found) {
      if (!found.clientInstalled && !found.fileExists) {
        filterMode.value = "all";
      } else if (
        filterMode.value === "synced" && !found.syncEnabled ||
        filterMode.value === "configured" && (!found.fileExists || found.sizeBytes === 0)
      ) {
        filterMode.value = "installed";
      }
      await selectAgent(targetId);
      await nextTick();
      document
        .getElementById(`agent-card-${targetId}`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  },
  { immediate: true }
);

onMounted(() => {
  window.addEventListener("keydown", onKeyDown);
  stopPersonaWatch = window.myvibe.onPersonaUpdated(() => {
    if (!editing.value) {
      void loadEntries(true);
    }
  });
  void loadEntries(true);
});

onBeforeUnmount(() => {
  if (pathCopyTimer) window.clearTimeout(pathCopyTimer);
  if (contentCopyTimer) window.clearTimeout(contentCopyTimer);
  window.removeEventListener("keydown", onKeyDown);
  stopPersonaWatch?.();
});
</script>
