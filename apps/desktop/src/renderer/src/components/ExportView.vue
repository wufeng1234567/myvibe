<template>
  <div ref="exportScrollRef" class="export-scroll">
    <div class="export-page">
      <div v-if="!isElectron" class="dev-notice">
        <LineIcon name="alert" :size="14" />
        <span>浏览器调试模式：支持红灯自检、Git 同步、目录巡检与路径纳管；原生弹窗请在桌面端使用。</span>
      </div>

      <div class="action-grid">
        <!-- 1. 批量纳管与导入 -->
        <section class="action-card">
          <div class="action-card-body">
            <div class="action-card-head">
              <div class="action-card-title">
                <LineIcon name="folder-open" :size="18" />
                <h3>批量纳管与导入</h3>
              </div>
              <span class="badge" :class="{ ok: Boolean(batchMsg) }">
                {{ batchMsg ? "已入库" : `${localCandidateDirs.length} 候选目录` }}
              </span>
            </div>

            <div v-if="batchMsg" class="alert-box ok compact-status">
              <LineIcon name="check" :size="14" />
              <span>{{ batchMsg }}</span>
            </div>
          </div>

          <div class="action-footer">
            <DirCandidatePopover
              v-for="act in card1DirActions"
              :key="act.key"
              :class="{ 'action-btn-full': act.primary }"
              :open="activeDirPopover === act.key"
              direction="down"
              heading="一键纳管本机候选目录"
              :candidates="localCandidateDirs"
              :loading="loadingCandidates"
              :is-watched="isDirWatched"
              @select="(p) => selectCandidateDir(p, act.mode)"
              @pick-other="pickOtherIngestDir(act.mode)"
              @close="closePopover(act.key)"
            >
              <button
                type="button"
                class="btn"
                :class="{ 'btn-primary': act.primary }"
                :disabled="ingesting"
                :data-tip="act.tip"
                @click="toggleDirPopover(act.key)"
              >
                <LineIcon :name="act.icon" :size="14" />
                <span>{{ ingesting && activeIngestMode === act.mode ? "纳管中…" : act.label }}</span>
                <LineIcon name="chevron-down" :size="12" />
              </button>
            </DirCandidatePopover>

            <button type="button" class="btn" data-tip="从外部拾叶资产包目录导入" @click="importBundleDir">
              导入资产包
            </button>
          </div>
        </section>

        <!-- 2. 出口安检与打包 -->
        <OutboundSecurityCard
          :audit-report="auditReport"
          :last-audit-at="lastAuditAt"
          :auditing="auditing"
          @run-audit="runOutboundAudit"
          @share-export="startShareExport"
          @backup-export="runBackupExport"
          @jump-alert="jumpToAlertTarget"
        />

        <!-- 3. 数据仓 Git 同步（myvibe-data） -->
        <DataRepoGitCard
          :git-status="gitStatus"
          :loading="gitLoading"
          :syncing="gitSyncing"
          @sync="runGitSync"
          @refresh="loadDataRepoGitStatus(true)"
          @open-dir="openDataRepoDir"
        />

        <!-- 4. 外链实时监听目录 -->
        <WatchedFoldersCard
          :watched-folders="watchedFolders"
          :syncing-health="syncingHealth"
          :ingesting="ingesting"
          :popover-open="activeDirPopover === 'card4-linked'"
          :candidates="localCandidateDirs"
          :loading-candidates="loadingCandidates"
          :is-dir-watched="isDirWatched"
          @sync-all="syncAllWatchedNow"
          @open-dir="openWatchedDir"
          @unwatch="unwatchFolder"
          @toggle-popover="toggleDirPopover('card4-linked')"
          @close-popover="closePopover('card4-linked')"
          @select-candidate="(p) => selectCandidateDir(p, 'linked')"
          @pick-other="pickOtherIngestDir('linked')"
        />
      </div>
    </div>

    <!-- 对外分享红灯拦截确认弹窗 -->
    <RedLightModal
      v-if="auditReport"
      :open="redLightModal"
      :report="auditReport"
      :dest-dir="pendingDestDir"
      @close="redLightModal = false"
      @jump-alert="jumpFromModal"
      @finish="finishShareExport"
    />

    <!-- Web 调试模式下粘贴目录路径批量纳管弹窗 -->
    <WebDirModal
      v-model:path-draft="webDirPathDraft"
      :open="webDirModalOpen"
      :source-mode="webDirSourceMode"
      @close="webDirModalOpen = false"
      @confirm="confirmWebIngestDir"
    />  </div>
</template>

<script setup lang="ts">
/**
 * 批量纳管、出口红灯安检、个人数据仓 Git 同步与外链实时监听视图（壳组件）。
 * - 持有全部状态与 IPC 调用；四张卡片/候选目录 Popover 拆分在 ./export/ 下，仅通过 props/事件通信。
 * - 全局 Escape 监听通过 useActiveDomListeners 绑定，KeepAlive 后台页不响应；
 *   「点击外部关闭 Popover」由 DirCandidatePopover 自身处理。
 */
import type {
  DataRepoGitStatus,
  DiscoveredGitRepo,
  OutboundSecurityReport,
  RedLightAlert,
  SourceMode,
  WatchedVaultFolder
} from "@myvibe/core";
import { computed, onActivated, onMounted, ref } from "vue";
import { useActiveDomListeners } from "../composables/useActiveDomListeners.js";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatAssetKind, formatSecurityReason } from "../utils/i18nLabels.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import { useScrollAnchor } from "../utils/useScrollAnchor.js";
import DataRepoGitCard from "./export/DataRepoGitCard.vue";
import DirCandidatePopover from "./export/DirCandidatePopover.vue";
import { normalizeDirKey } from "./export/exportFormatters.js";
import OutboundSecurityCard from "./export/OutboundSecurityCard.vue";
import RedLightModal from "./export/RedLightModal.vue";
import WebDirModal from "./export/WebDirModal.vue";
import WatchedFoldersCard from "./export/WatchedFoldersCard.vue";
import LineIcon from "./icons/LineIcon.vue";

type DirPopoverKey = "card1-linked" | "card1-managed" | "card4-linked";

const isElectron = window.myvibe.isElectron !== false;

const emit = defineEmits<{
  (e: "refresh-status"): void;
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "jump-vault", payload: { id: string; query?: string; locator?: string }): void;
  (e: "jump-brick", id: string): void;
  (e: "jump-note", id: string): void;
  (e: "jump-persona"): void;
  (e: "jump-ai"): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);
const exportScrollRef = ref<HTMLElement | null>(null);
useScrollAnchor("export:main", exportScrollRef);

const card1DirActions = [
  {
    key: "card1-linked" as const,
    mode: "linked" as const,
    label: "原地链接",
    tip: "不拷贝原件，建索引并监听变更",
    primary: true,
    icon: "folder-plus" as const
  },
  {
    key: "card1-managed" as const,
    mode: "managed" as const,
    label: "拷贝托管",
    tip: "拷贝文件进个人仓库统一托管",
    primary: false,
    icon: "folder" as const
  }
];

const batchMsg = ref("");
const ingesting = ref(false);
const activeIngestMode = ref<SourceMode>("linked");
const auditReport = ref<OutboundSecurityReport | null>(null);
const auditing = ref(false);
const lastAuditAt = ref("");
const redLightModal = ref(false);
const pendingDestDir = ref("");
const watchedFolders = ref<WatchedVaultFolder[]>([]);
const syncingHealth = ref(false);
const webDirModalOpen = ref(false);
const webDirSourceMode = ref<SourceMode>("linked");
const webDirPathDraft = ref("");

const gitStatus = ref<DataRepoGitStatus | null>(null);
const gitLoading = ref(false);
const gitSyncing = ref(false);

const activeDirPopover = ref<DirPopoverKey | null>(null);
const localCandidateDirs = ref<DiscoveredGitRepo[]>([]);
const loadingCandidates = ref(false);

const watchedDirSet = computed(
  () => new Set(watchedFolders.value.map((wf) => normalizeDirKey(wf.dirPath)))
);

function isDirWatched(dirPath: string): boolean {
  return watchedDirSet.value.has(normalizeDirKey(dirPath));
}

/** 仅当该 key 仍是当前展开项时才关闭，避免误关刚打开的另一个 Popover。 */
function closePopover(key: DirPopoverKey) {
  if (activeDirPopover.value === key) activeDirPopover.value = null;
}

async function loadWatched() {
  try {
    watchedFolders.value = await window.myvibe.listWatchedFolders();
  } catch {
    watchedFolders.value = [];
  }
}

async function loadDataRepoGitStatus(showToast = false) {
  if (gitLoading.value) return;
  gitLoading.value = true;
  try {
    const status = showToast
      ? await runWithErrorToast(notify, () => window.myvibe.getDataRepoGitStatus())
      : await window.myvibe.getDataRepoGitStatus().catch(() => null);
    if (status) {
      gitStatus.value = status;
      if (showToast) {
        notify("数据仓状态已刷新");
      }
    }
  } finally {
    gitLoading.value = false;
  }
}

async function runGitSync() {
  if (gitSyncing.value) return;
  gitSyncing.value = true;
  try {
    const res = await runWithErrorToast(notify, () => window.myvibe.syncDataRepoGit());
    if (!res) return;
    gitStatus.value = res.status;
    auditReport.value = res.report;
    lastAuditAt.value = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    if (res.redLightBlocked) {
      notify(res.message || `红灯拦截：发现 ${res.report.alerts.length} 项敏感内容`, true);
      return;
    }
    emit("refresh-status");
    notify(res.message);
  } finally {
    gitSyncing.value = false;
  }
}

async function openDataRepoDir() {
  await runWithErrorToast(notify, () => window.myvibe.openDataDir());
}

async function toggleDirPopover(key: DirPopoverKey) {
  if (ingesting.value) return;
  if (activeDirPopover.value === key) {
    activeDirPopover.value = null;
    return;
  }
  activeDirPopover.value = key;
  if (localCandidateDirs.value.length === 0) {
    loadingCandidates.value = true;
  }
  try {
    const repos = await window.myvibe.listLocalGitRepos();
    if (Array.isArray(repos)) {
      localCandidateDirs.value = repos;
    }
  } catch {
    // 忽略候选目录扫描异常
  } finally {
    loadingCandidates.value = false;
  }
}

async function executeIngestDir(dir: string, sourceMode: SourceMode) {
  if (ingesting.value) return;
  ingesting.value = true;
  activeIngestMode.value = sourceMode;
  try {
    const payload = toIpcPlain({ dirPath: dir, sourceMode, recursive: true });
    const res = await runWithErrorToast(notify, () => window.myvibe.ingestVaultDir(payload));
    if (!res) return;
    batchMsg.value = `已纳管 ${res.imported.length} 项（跳过 ${res.skipped.length} 项）`;
    emit("refresh-status");
    await loadWatched();
    notify(batchMsg.value);
  } finally {
    ingesting.value = false;
  }
}

async function selectCandidateDir(dirPath: string, sourceMode: SourceMode) {
  activeDirPopover.value = null;
  await executeIngestDir(dirPath, sourceMode);
}

async function pickOtherIngestDir(sourceMode: SourceMode) {
  activeDirPopover.value = null;
  if (!isElectron) {
    webDirSourceMode.value = sourceMode;
    webDirPathDraft.value = "";
    webDirModalOpen.value = true;
    return;
  }
  const dir = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择要批量纳管的文件夹")
  );
  if (!dir) return;
  await executeIngestDir(dir, sourceMode);
}

async function confirmWebIngestDir() {
  const dir = webDirPathDraft.value.trim();
  if (!dir) return;
  webDirModalOpen.value = false;
  await executeIngestDir(dir, webDirSourceMode.value);
}

async function openWatchedDir(dirPath: string) {
  await runWithErrorToast(notify, () => window.myvibe.openDirectory(dirPath));
}

async function unwatchFolder(dirPath: string) {
  const res = await runWithErrorToast(notify, () => window.myvibe.removeWatchedFolder(dirPath));
  if (!res) return;
  await loadWatched();
  notify("已移除后台目录监听");
}

async function syncAllWatchedNow() {
  if (syncingHealth.value) return;
  syncingHealth.value = true;
  try {
    const report = await runWithErrorToast(notify, () => window.myvibe.refreshVaultHealth());
    if (!report) return;
    emit("refresh-status");
    await loadWatched();
    const addedPart = report.added ? `新增 ${report.added} 项，` : "";
    notify(`巡检完成（校验 ${report.checked} 项：${addedPart}更新 ${report.reindexed} 项，断链 ${report.missing} 项）`);
  } finally {
    syncingHealth.value = false;
  }
}

function jumpToAlertTarget(alert: RedLightAlert) {
  if (alert.kind === "brick") {
    emit("jump-brick", alert.id);
  } else if (alert.kind === "note") {
    emit("jump-note", alert.id);
  } else if (alert.kind === "config") {
    emit("jump-ai");
  } else if (alert.kind === "persona") {
    emit("jump-persona");
  } else {
    emit("jump-vault", { id: alert.id.replace(/^file:/, ""), query: "" });
  }
}

function jumpFromModal(alert: RedLightAlert) {
  redLightModal.value = false;
  jumpToAlertTarget(alert);
}

async function importBundleDir() {
  const src = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择导出的拾叶资产包目录")
  );
  if (!src) return;
  const res = await runWithErrorToast(notify, () => window.myvibe.importBundle(src));
  if (!res) return;
  batchMsg.value = `已导入资产包：轮子 ${res.importedBricks} 个，笔记 ${res.importedNotes} 篇`;
  emit("refresh-status");
  notify(batchMsg.value);
}

async function runOutboundAudit() {
  if (auditing.value) return;
  auditing.value = true;
  try {
    const res = await runWithErrorToast(notify, () => window.myvibe.checkOutboundSecurity(true));
    if (!res) return;
    auditReport.value = res;
    lastAuditAt.value = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    if (res.passed) {
      notify(`自检绿灯通过（扫描 ${res.checkedCount} 项）`);
    } else {
      notify(`红灯告警：发现 ${res.alerts.length} 项敏感内容`, true);
    }
  } finally {
    auditing.value = false;
  }
}

async function startShareExport() {
  const dest = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择分享包导出目录")
  );
  if (!dest) return;
  pendingDestDir.value = dest;
  const opts = toIpcPlain({
    destDir: dest,
    mode: "share" as const,
    includeBlobs: false,
    includeVaultCompanionNotes: true
  });
  const res = await runWithErrorToast(notify, () => window.myvibe.exportBundle(opts));
  if (!res) return;
  auditReport.value = res.report;
  lastAuditAt.value = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  if (res.redLightBlocked) {
    redLightModal.value = true;
    return;
  }
  notify(`已导出分享包至 ${dest}`);
}

async function finishShareExport(excludeSensitive: boolean, forceExportSensitive: boolean) {
  redLightModal.value = false;
  const opts = toIpcPlain({
    destDir: pendingDestDir.value,
    mode: "share" as const,
    includeBlobs: false,
    includeVaultCompanionNotes: true,
    excludeSensitive,
    forceExportSensitive
  });
  const res = await runWithErrorToast(notify, () => window.myvibe.exportBundle(opts));
  if (res) {
    notify(`导出完成：轮子 ${res.exportedCounts.bricks}，笔记 ${res.exportedCounts.notes}`);
  }
}

async function runBackupExport() {
  const dest = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择全量备份目录")
  );
  if (!dest) return;
  const opts = toIpcPlain({
    destDir: dest,
    mode: "backup" as const,
    includeBlobs: true,
    includeVaultCompanionNotes: true
  });
  const res = await runWithErrorToast(notify, () => window.myvibe.exportBundle(opts));
  if (res) {
    notify(
      `备份完成：轮子 ${res.exportedCounts.bricks}，笔记 ${res.exportedCounts.notes}，原件 ${res.exportedCounts.blobs}`
    );
  }
}

function handleKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  if (activeDirPopover.value) {
    activeDirPopover.value = null;
  } else if (webDirModalOpen.value) {
    webDirModalOpen.value = false;
  } else if (redLightModal.value) {
    redLightModal.value = false;
  }
}

// 仅在本页活跃时监听全局键盘：KeepAlive 后台页不再响应 Escape
useActiveDomListeners(() => {
  window.addEventListener("keydown", handleKeyDown);
  return () => window.removeEventListener("keydown", handleKeyDown);
});

// 首次挂载时 onActivated 紧随 onMounted 触发，跳过以免重复拉取
let skipFirstActivation = true;

onMounted(() => {
  void loadWatched();
  void loadDataRepoGitStatus(false);
  void window.myvibe
    .listLocalGitRepos()
    .then((repos) => {
      if (Array.isArray(repos)) localCandidateDirs.value = repos;
    })
    .catch(() => {});
});

// KeepAlive 回到本页：静默刷新数据仓 Git 状态与监听目录（其他页编辑后保持最新）
onActivated(() => {
  if (skipFirstActivation) {
    skipFirstActivation = false;
    return;
  }
  void loadDataRepoGitStatus(false);
  void loadWatched();
});
</script>

<style scoped>
.export-page {
  max-width: 960px;
  padding: 22px 28px;
  gap: 14px;
}

.dev-notice {
  padding: 7px 12px;
  gap: 7px;
  line-height: 1.4;
}

.action-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

/* 四张卡片共享的外壳样式：卡片根节点继承本组件 scope，内部节点通过 :deep 命中 */
.action-card {
  padding: 16px 18px;
  gap: 14px;
  min-width: 0;
}

.action-grid :deep(.action-card-body) {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.action-grid :deep(.action-card-head) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.action-grid :deep(.action-card-title) {
  margin-bottom: 0;
  min-width: 0;
}

.action-grid :deep(.action-card-title h3) {
  white-space: nowrap;
}

.action-grid :deep(.badge.ok) {
  background: var(--ok-bg);
  border-color: var(--ok-border);
  color: var(--ok-text);
}

.action-grid :deep(.action-footer) {
  padding-top: 12px;
}

/* 卡片 1（留在壳内）的批量纳管提示条 */
.compact-status {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  padding: 8px 10px;
  font-size: 12px;
}

@media (max-width: 820px) {
  .export-page {
    padding: 16px;
  }
  .action-grid {
    grid-template-columns: 1fr;
  }
}
</style>
