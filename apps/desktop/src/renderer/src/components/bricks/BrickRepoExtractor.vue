<template>
  <!-- 从本机项目勾选源码一键提取面板（无边框融合 + 吸顶过滤 + 悬停细滚动条） -->
  <div v-if="open" class="extract-panel">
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
        <button type="button" class="chip" data-tip="指定其他本机源码目录" @click="pickOtherExtractDir">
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
          <input v-model="extractFilter" class="input extract-filter-input" placeholder="搜索项目源码路径..." />
        </div>
        <div v-if="extractLoading" class="extract-empty">正在读取项目源码列表...</div>
        <div v-else-if="filteredExtractFiles.length === 0" class="extract-empty">
          {{ extractRepoFiles.length === 0 ? "未发现可提取的源码文件" : "无匹配源码路径" }}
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
        <span class="meta-line" style="margin-top: 0">已选 {{ selectedExtractPaths.length }} / {{ MAX_EXTRACT_FILES }}</span>
        <div style="display: flex; align-items: center; gap: 6px">
          <button type="button" class="btn btn-sm" @click="emit('update:open', false)">收起</button>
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
</template>

<script setup lang="ts">
/**
 * 「从本机项目选文件」提取面板：
 * 选择本机 Git 项目 / 自定义目录 → 勾选源码（单次最多 20 个）→ 读取内容后通过 `import` 事件交给编辑区合并。
 * 面板自身维护项目选择、过滤词与勾选状态；开合由父级 `open`（v-model）控制，收起后状态保留。
 */
import type { BrickFileEntry, RepoCandidateFileEntry } from "@myvibe/core";
import { computed, ref, watch } from "vue";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { formatFileSize } from "../../utils/i18nLabels.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { extractRepoName } from "./brickFormUtils.js";
import { useLocalGitRepos } from "./useLocalGitRepos.js";

const MAX_EXTRACT_FILES = 20;

const props = defineProps<{ open: boolean }>();

const emit = defineEmits<{
  (e: "update:open", value: boolean): void;
  (e: "notify", msg: string, isError?: boolean): void;
  /** 已读取到选中文件内容，交由编辑区合并进表单与来源草稿 */
  (e: "import", payload: { repoPath: string; files: BrickFileEntry[] }): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);
const { localGitRepos, ensureLoaded } = useLocalGitRepos();

const extractRepoPath = ref("");
const extractRepoFiles = ref<RepoCandidateFileEntry[]>([]);
const extractFilter = ref("");
const selectedExtractPaths = ref<string[]>([]);
const extractLoading = ref(false);
const extractImporting = ref(false);
const showCustomRepoInput = ref(false);
const customRepoPathDraft = ref("");

const selectedExtractSet = computed(() => new Set(selectedExtractPaths.value));
const filteredExtractFiles = computed(() => {
  const q = extractFilter.value.trim().toLowerCase();
  if (!q) return extractRepoFiles.value;
  return extractRepoFiles.value.filter((f) => f.path.toLowerCase().includes(q));
});

/** 面板展开时：补全本机项目列表，并在尚未选择项目时默认选中 myvibe 或第一个项目 */
async function initOnOpen() {
  await ensureLoaded();
  if (!extractRepoPath.value && localGitRepos.value.length > 0) {
    const preferred =
      localGitRepos.value.find((r) => r.name.toLowerCase() === "myvibe") || localGitRepos.value[0];
    await selectExtractRepo(preferred.path);
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) void initOnOpen();
  },
  { immediate: true }
);

/** 切换提取的源码项目并读取其候选源码文件列表 */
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
    // 读取期间若用户又切换了项目，丢弃过期结果
    if (extractRepoPath.value !== target) return;
    extractRepoFiles.value = Array.isArray(res) ? res : [];
  } finally {
    if (extractRepoPath.value === target) extractLoading.value = false;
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
  const picked = await runWithErrorToast(notify, () => window.myvibe.pickDirectory("选择源码项目目录"));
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
  if (selectedExtractPaths.value.length >= MAX_EXTRACT_FILES) {
    notify(`单次最多选择 ${MAX_EXTRACT_FILES} 个源码文件`, true);
    return;
  }
  selectedExtractPaths.value.push(relPath);
}

/** 读取勾选文件内容并上抛 `import`，成功后清空勾选并收起面板 */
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
    emit("import", { repoPath: extractRepoPath.value, files: imported });
    selectedExtractPaths.value = [];
    emit("update:open", false);
  } finally {
    extractImporting.value = false;
  }
}
</script>

<style scoped>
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

.extract-file-scroll::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}

.extract-file-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.extract-file-scroll::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.extract-file-scroll:hover::-webkit-scrollbar-thumb {
  background: rgba(22, 29, 41, 0.18);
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
</style>
