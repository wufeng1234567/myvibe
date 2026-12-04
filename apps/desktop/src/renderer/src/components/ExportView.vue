<template>
  <div class="export-scroll">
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
            <div
              v-for="act in card1DirActions"
              :key="act.key"
              :ref="(el) => setPopoverWrapRef(act.key, el)"
              class="dir-popover-anchor"
              :class="{ 'action-btn-full': act.primary }"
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

              <div v-if="activeDirPopover === act.key" class="dir-popover dir-popover-down">
                <div class="dir-pop-list">
                  <div class="dir-pop-head">一键纳管本机候选目录</div>
                  <div v-if="loadingCandidates && localCandidateDirs.length === 0" class="dir-pop-empty">
                    正在扫描候选目录…
                  </div>
                  <template v-else-if="localCandidateDirs.length > 0">
                    <button
                      v-for="repo in localCandidateDirs"
                      :key="repo.path"
                      type="button"
                      class="dir-pop-item"
                      :title="repo.path"
                      @click="selectCandidateDir(repo.path, act.mode)"
                    >
                      <LineIcon name="folder" :size="13" />
                      <span class="dir-pop-name">{{ repo.name }}</span>
                      <span class="dir-pop-path">{{ repo.path }}</span>
                      <span v-if="isDirWatched(repo.path)" class="dir-watched-pill">已监听</span>
                    </button>
                  </template>
                  <div v-else class="dir-pop-empty">未发现候选项目目录</div>
                </div>
                <div class="dir-pop-foot">
                  <button type="button" class="dir-pop-other" @click="pickOtherIngestDir(act.mode)">
                    选择其他文件夹…
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              class="btn"
              data-tip="从外部拾叶资产包目录导入"
              @click="importBundleDir"
            >
              导入资产包
            </button>
          </div>
        </section>

        <!-- 2. 出口安检与打包 -->
        <section class="action-card">
          <div class="action-card-body">
            <div class="action-card-head">
              <div class="action-card-title">
                <LineIcon name="shield" :size="18" />
                <h3>出口安检与打包</h3>
              </div>
              <span
                class="badge"
                :class="!auditReport ? '' : auditReport.passed ? 'ok' : 'danger'"
              >
                {{
                  !auditReport
                    ? "未自检"
                    : auditReport.passed
                      ? `绿灯 · ${auditReport.checkedCount} 项`
                      : `红灯 · ${auditReport.alerts.length} 项`
                }}
              </span>
            </div>

            <div v-if="auditReport" class="audit-result-wrap">
              <div v-if="auditReport.passed" class="alert-box ok compact-status">
                <LineIcon name="check" :size="14" />
                <span>
                  绿灯通过（扫描 {{ auditReport.checkedCount }} 项）
                  <span v-if="lastAuditAt" class="audit-time">{{ lastAuditAt }}</span>
                </span>
              </div>
              <div v-else class="alert-box danger compact-danger">
                <div class="danger-summary">
                  <LineIcon name="alert" :size="14" />
                  <span>
                    红灯告警（{{ auditReport.alerts.length }} 项敏感内容）
                    <span v-if="lastAuditAt" class="audit-time">{{ lastAuditAt }}</span>
                  </span>
                </div>
                <div class="redlight-list">
                  <div v-for="a in auditReport.alerts" :key="a.id" class="redlight-row">
                    <div class="redlight-row-text">
                      • [{{ formatAssetKind(a.kind) }}] <strong>{{ a.title }}</strong> —
                      {{ a.reasons.map(formatSecurityReason).join("；") }}
                    </div>
                    <button type="button" class="btn btn-sm" @click="jumpToAlertTarget(a)">去处理 →</button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="action-footer">
            <button
              type="button"
              class="btn btn-primary action-btn-full"
              :disabled="auditing"
              data-tip="扫描密钥与敏感配置泄露"
              @click="runOutboundAudit"
            >
              <LineIcon name="shield" :size="14" />
              <span>{{ auditing ? "自检中…" : "红灯自检" }}</span>
            </button>
            <button
              type="button"
              class="btn"
              data-tip="安检脱敏后导出对外分享包"
              @click="startShareExport"
            >
              <LineIcon name="upload" :size="14" />
              <span>分享打包</span>
            </button>
            <button
              type="button"
              class="btn"
              data-tip="含原件的本地完整备份导出"
              @click="runBackupExport"
            >
              全量备份
            </button>
          </div>
        </section>

        <!-- 3. 数据仓 Git 同步（myvibe-data） -->
        <section class="action-card">
          <div class="action-card-body">
            <div class="action-card-head">
              <div class="action-card-title">
                <LineIcon name="git-branch" :size="18" />
                <h3>数据仓 Git 同步</h3>
                <span class="git-branch-pill">{{ gitStatus?.branch || "main" }}</span>
              </div>
              <span class="badge" :class="gitStatusBadge.tone">
                {{ gitStatusBadge.text }}
              </span>
            </div>

            <div class="git-meta-box">
              <div class="git-meta-row">
                <span class="git-repo-path" :title="gitStatus?.rootPath || ''">
                  {{ gitStatus?.rootPath || "myvibe-data" }}
                </span>
                <span
                  v-if="compactRemoteLabel"
                  class="git-remote-pill"
                  :data-tip="sanitizedRemoteUrl"
                >
                  {{ compactRemoteLabel }}
                </span>
                <span v-else-if="gitStatus?.isGitRepo" class="git-remote-pill is-muted">
                  未配远端
                </span>
              </div>
              <div class="git-last-commit" :title="gitStatus?.lastCommitSubject || ''">
                <span class="git-commit-label">最近提交</span>
                <span class="git-commit-subject">
                  {{ gitStatus?.lastCommitSubject || "暂无提交记录" }}
                </span>
                <span v-if="gitStatus?.lastCommitAt" class="git-commit-time">
                  {{ formatSyncTime(gitStatus.lastCommitAt) }}
                </span>
              </div>
            </div>
          </div>

          <div class="action-footer">
            <button
              type="button"
              class="btn btn-primary action-btn-full"
              :disabled="gitSyncing"
              data-tip="先跑红灯自检，绿灯后提交并推送"
              @click="runGitSync"
            >
              <LineIcon name="git-branch" :size="14" />
              <span>{{ gitSyncing ? "推送中…" : "安检并推送" }}</span>
            </button>
            <button
              type="button"
              class="btn"
              :disabled="gitLoading || gitSyncing"
              data-tip="刷新仓库与同步状态"
              @click="loadDataRepoGitStatus(true)"
            >
              <LineIcon name="refresh" :size="13" />
              <span>{{ gitLoading ? "刷新中…" : "刷新" }}</span>
            </button>
            <button
              type="button"
              class="btn"
              data-tip="打开个人数据仓目录"
              @click="openDataRepoDir"
            >
              <LineIcon name="folder-open" :size="13" />
              <span>打开目录</span>
            </button>
          </div>
        </section>

        <!-- 4. 外链实时监听目录 -->
        <section class="action-card">
          <div class="action-card-body">
            <div class="action-card-head">
              <div class="action-card-title">
                <LineIcon name="refresh" :size="18" />
                <h3>外链实时监听目录</h3>
              </div>
              <span class="badge">
                {{ watchedFolders.length > 0 ? `${watchedFolders.length} 个目录` : "未挂载" }}
              </span>
            </div>

            <div v-if="watchedFolders.length > 0" class="watched-list">
              <div v-for="wf in watchedFolders" :key="wf.dirPath" class="watched-row">
                <div class="watched-row-main">
                  <div class="watched-dir-path" :title="wf.dirPath">{{ wf.dirPath }}</div>
                  <div class="watched-row-sub">
                    <span>同步：{{ formatSyncTime(wf.lastSyncedAt) }}</span>
                    <span v-if="wf.tags.length > 0"> · {{ wf.tags.join(", ") }}</span>
                  </div>
                </div>
                <div class="watched-row-actions">
                  <button
                    type="button"
                    class="btn btn-sm"
                    data-tip="在资源管理器中打开目录"
                    @click="openWatchedDir(wf.dirPath)"
                  >
                    <LineIcon name="folder-open" :size="13" />
                    <span>打开</span>
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm btn-danger"
                    data-tip="保留索引，仅移除后台监听"
                    @click="unwatchFolder(wf.dirPath)"
                  >
                    取消监听
                  </button>
                </div>
              </div>
            </div>
            <div v-else class="watched-empty">
              暂无外链监听目录，点击「添加目录」挂载。
            </div>
          </div>

          <div class="action-footer">
            <button
              type="button"
              class="btn btn-primary"
              :disabled="syncingHealth"
              data-tip="扫描并同步外链监听目录变更"
              @click="syncAllWatchedNow"
            >
              <LineIcon name="refresh" :size="14" />
              <span>{{ syncingHealth ? "巡检中…" : "全量巡检" }}</span>
            </button>

            <div
              :ref="(el) => setPopoverWrapRef('card4-linked', el)"
              class="dir-popover-anchor"
            >
              <button
                type="button"
                class="btn"
                :disabled="ingesting"
                data-tip="选择本地目录建立外链监听"
                @click="toggleDirPopover('card4-linked')"
              >
                <LineIcon name="folder-plus" :size="14" />
                <span>添加目录</span>
                <LineIcon name="chevron-down" :size="12" />
              </button>

              <div v-if="activeDirPopover === 'card4-linked'" class="dir-popover dir-popover-up">
                <div class="dir-pop-list">
                  <div class="dir-pop-head">一键添加外链监听目录</div>
                  <div v-if="loadingCandidates && localCandidateDirs.length === 0" class="dir-pop-empty">
                    正在扫描候选目录…
                  </div>
                  <template v-else-if="localCandidateDirs.length > 0">
                    <button
                      v-for="repo in localCandidateDirs"
                      :key="repo.path"
                      type="button"
                      class="dir-pop-item"
                      :title="repo.path"
                      @click="selectCandidateDir(repo.path, 'linked')"
                    >
                      <LineIcon name="folder" :size="13" />
                      <span class="dir-pop-name">{{ repo.name }}</span>
                      <span class="dir-pop-path">{{ repo.path }}</span>
                      <span v-if="isDirWatched(repo.path)" class="dir-watched-pill">已监听</span>
                    </button>
                  </template>
                  <div v-else class="dir-pop-empty">未发现候选项目目录</div>
                </div>
                <div class="dir-pop-foot">
                  <button type="button" class="dir-pop-other" @click="pickOtherIngestDir('linked')">
                    选择其他文件夹…
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>

    <!-- 对外分享红灯拦截确认弹窗 -->
    <div v-if="redLightModal && auditReport" class="modal-mask" @click.self="redLightModal = false">
      <div class="modal-card">
        <h3 class="modal-danger-title">
          <LineIcon name="alert" :size="18" />
          <span>对外分享红灯拦截</span>
        </h3>
        <div class="alert-box danger">
          <div v-for="a in auditReport.alerts" :key="a.id" class="redlight-row">
            <div class="redlight-row-text">
              • [{{ formatAssetKind(a.kind) }}] {{ a.title }}：{{ a.reasons.map(formatSecurityReason).join("；") }}
            </div>
            <button type="button" class="btn btn-sm" @click="jumpFromModal(a)">去处理 →</button>
          </div>
        </div>
        <div class="meta-line modal-dest-line">
          导出目标：{{ pendingDestDir }}
        </div>
        <div class="modal-actions">
          <button type="button" class="btn" @click="redLightModal = false">取消</button>
          <button type="button" class="btn btn-primary" @click="finishShareExport(true, false)">
            排除敏感项后导出
          </button>
          <button type="button" class="btn btn-danger" @click="finishShareExport(false, true)">
            已脱敏，强制导出
          </button>
        </div>
      </div>
    </div>

    <!-- Web 调试模式下粘贴目录路径批量纳管弹窗 -->
    <div v-if="webDirModalOpen" class="modal-mask" @click.self="webDirModalOpen = false">
      <div class="modal-card">
        <h3 class="modal-plain-title">
          {{ webDirSourceMode === "managed" ? "输入文件夹路径（拷贝托管）" : "输入文件夹路径（原地链接）" }}
        </h3>
        <input
          v-model="webDirPathDraft"
          class="input"
          placeholder="例如：D:\资料\项目文档"
          @keydown.enter="confirmWebIngestDir"
        />
        <div class="modal-actions" style="margin-top: 14px">
          <button type="button" class="btn" @click="webDirModalOpen = false">取消</button>
          <button type="button" class="btn btn-primary" @click="confirmWebIngestDir">确认纳管</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 批量纳管、出口红灯安检、个人数据仓 Git 同步与外链实时监听视图。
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
const popoverWraps = new Map<DirPopoverKey, HTMLElement>();

function setPopoverWrapRef(key: DirPopoverKey, el: unknown) {
  if (el instanceof HTMLElement) {
    popoverWraps.set(key, el);
  } else {
    popoverWraps.delete(key);
  }
}

function normalizeDirKey(dirPath: string): string {
  return dirPath.trim().replace(/[\\/]+$/, "").toLowerCase();
}

const watchedDirSet = computed(
  () => new Set(watchedFolders.value.map((wf) => normalizeDirKey(wf.dirPath)))
);

function isDirWatched(dirPath: string): boolean {
  return watchedDirSet.value.has(normalizeDirKey(dirPath));
}

function sanitizeRemoteUrl(raw: string): string {
  if (!raw) return "";
  return raw.replace(/^(https?:\/\/)([^/@\s]+)@/i, "$1").trim();
}

const sanitizedRemoteUrl = computed(() => sanitizeRemoteUrl(gitStatus.value?.remoteUrl || ""));

const compactRemoteLabel = computed(() => {
  const url = sanitizedRemoteUrl.value;
  if (!url) return "";
  return url
    .replace(/^https?:\/\//i, "")
    .replace(/^ssh:\/\//i, "")
    .replace(/^git@([^:]+):/i, "$1/")
    .replace(/\.git$/i, "");
});

const gitStatusBadge = computed<{ text: string; tone: "ok" | "warn" | "" }>(() => {
  const st = gitStatus.value;
  if (!st) return { text: "读取中…", tone: "" };
  if (!st.isGitRepo) return { text: "未建仓", tone: "warn" };
  if (st.dirtyCount > 0) return { text: `${st.dirtyCount} 未提交`, tone: "warn" };
  if (st.aheadCount > 0) return { text: `待推 ${st.aheadCount}`, tone: "warn" };
  return { text: "已同步", tone: "ok" };
});

function formatSyncTime(iso: string): string {
  if (!iso) return "尚未同步";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", { hour12: false });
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

function handleOutsidePopover(e: MouseEvent) {
  const key = activeDirPopover.value;
  if (!key) return;
  const wrap = popoverWraps.get(key);
  if (wrap && !wrap.contains(e.target as Node)) {
    activeDirPopover.value = null;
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

// 仅在本页活跃时监听全局键鼠：KeepAlive 后台页不再响应 Escape / 外部点击
useActiveDomListeners(() => {
  document.addEventListener("mousedown", handleOutsidePopover, true);
  window.addEventListener("keydown", handleKeyDown);
  return () => {
    document.removeEventListener("mousedown", handleOutsidePopover, true);
    window.removeEventListener("keydown", handleKeyDown);
  };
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

.action-card {
  padding: 16px 18px;
  gap: 14px;
  min-width: 0;
}

.action-card-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.action-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.action-card-title {
  margin-bottom: 0;
  min-width: 0;
}

.action-card-title h3 {
  white-space: nowrap;
}

.badge.ok {
  background: var(--ok-bg);
  border-color: var(--ok-border);
  color: var(--ok-text);
}

.compact-status {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  padding: 8px 10px;
  font-size: 12px;
}

.compact-danger {
  margin: 0;
  padding: 9px 11px;
  font-size: 12px;
}

.danger-summary {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}

.audit-time {
  margin-left: 6px;
  font-size: 11px;
  font-weight: 400;
  opacity: 0.78;
}

.redlight-list {
  max-height: 132px;
  overflow-y: auto;
  margin-top: 6px;
  padding-right: 2px;
}

.redlight-list::-webkit-scrollbar,
.watched-list::-webkit-scrollbar,
.dir-pop-list::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}

.redlight-list::-webkit-scrollbar-track,
.watched-list::-webkit-scrollbar-track,
.dir-pop-list::-webkit-scrollbar-track {
  background: transparent;
}

.redlight-list::-webkit-scrollbar-thumb,
.watched-list::-webkit-scrollbar-thumb,
.dir-pop-list::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.redlight-list:hover::-webkit-scrollbar-thumb,
.watched-list:hover::-webkit-scrollbar-thumb,
.dir-pop-list:hover::-webkit-scrollbar-thumb {
  background: rgba(22, 29, 41, 0.16);
}

.redlight-list::-webkit-scrollbar-thumb:hover,
.watched-list::-webkit-scrollbar-thumb:hover,
.dir-pop-list::-webkit-scrollbar-thumb:hover {
  background: rgba(22, 29, 41, 0.28);
}

/* Git 仓库卡片状态区 */
.git-branch-pill {
  font-size: 11px;
  font-weight: 600;
  font-family: Consolas, "Cascadia Code", monospace;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  color: var(--text-1);
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.git-meta-box {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--bg-sidebar);
  border: 1px solid var(--border);
  min-width: 0;
}

.git-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.git-repo-path {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 600;
  font-family: Consolas, "Cascadia Code", monospace;
  color: var(--text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.git-remote-pill {
  flex: none;
  max-width: 180px;
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--bg-canvas);
  border: 1px solid var(--border);
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.git-remote-pill.is-muted {
  color: var(--text-3);
}

.git-last-commit {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text-2);
  min-width: 0;
}

.git-commit-label {
  flex: none;
  color: var(--text-3);
}

.git-commit-subject {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-1);
}

.git-commit-time {
  flex: none;
  font-size: 11px;
  color: var(--text-3);
}

/* 外链监听列表 */
.watched-list {
  margin-top: 0;
  max-height: 152px;
  overflow-y: auto;
  gap: 6px;
}

.watched-row {
  padding: 7px 10px;
}

.watched-row-sub {
  margin-top: 2px;
  font-size: 11px;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.watched-empty {
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--bg-sidebar);
  border: 1px solid var(--border);
  color: var(--text-2);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 按钮组与候选目录 Popover */
.action-footer {
  padding-top: 12px;
}

.dir-popover-anchor {
  position: relative;
  display: flex;
  width: 100%;
  min-width: 0;
}

.dir-popover-anchor > .btn {
  width: 100%;
  justify-content: center;
}

.dir-popover {
  position: absolute;
  left: 0;
  z-index: 65;
  width: 320px;
  max-width: min(360px, 85vw);
  border: none;
  border-radius: 10px;
  background: var(--bg-canvas);
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14), 0 0 0 1px rgba(15, 23, 42, 0.06);
  overflow: hidden;
}

.dir-popover-down {
  top: calc(100% + 6px);
}

.dir-popover-up {
  left: auto;
  right: 0;
  bottom: calc(100% + 6px);
}

.dir-pop-list {
  max-height: 220px;
  overflow-y: auto;
  padding: 0 4px 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dir-pop-head {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--bg-canvas);
  margin: 0 -4px 4px;
  padding: 8px 11px 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-3);
  border-bottom: 1px solid var(--border);
}

.dir-pop-item {
  width: 100%;
  border: none;
  background: transparent;
  padding: 7px 9px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  color: var(--text-1);
  text-align: left;
  font-family: inherit;
  transition: background 0.12s ease;
}

.dir-pop-item:hover {
  background: var(--bg-hover);
}

.dir-pop-name {
  font-size: 12.5px;
  font-weight: 600;
  flex: none;
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dir-pop-path {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dir-watched-pill {
  flex: none;
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ok-bg);
  border: 1px solid var(--ok-border);
  color: var(--ok-text);
}

.dir-pop-empty {
  padding: 14px 10px;
  font-size: 12px;
  color: var(--text-3);
  text-align: center;
}

.dir-pop-foot {
  border-top: 1px solid var(--border);
  padding: 4px;
  background: var(--bg-canvas);
}

.dir-pop-other {
  width: 100%;
  border: none;
  background: transparent;
  padding: 7px 9px;
  border-radius: 7px;
  text-align: left;
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  color: var(--text-2);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.dir-pop-other:hover {
  background: var(--bg-hover);
  color: var(--text-1);
}

/* 弹窗细节 */
.modal-danger-title {
  margin: 0 0 10px;
  color: var(--danger-text);
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 15px;
}

.modal-plain-title {
  margin: 0 0 10px;
  font-size: 15px;
}

.modal-dest-line {
  margin-bottom: 14px;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}

@media (max-width: 820px) {
  .export-page {
    padding: 16px;
  }
  .action-grid {
    grid-template-columns: 1fr;
  }
  .dir-popover {
    width: 280px;
  }
  .dir-popover-up {
    left: 0;
    right: auto;
  }
}
</style>
