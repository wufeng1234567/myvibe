<template>
  <div class="export-scroll">
    <div class="export-page">
      <!-- 浏览器调试模式下提示本地原生目录选择功能依赖桌面端 -->
      <div v-if="!isElectron" class="dev-notice">
        <LineIcon name="alert" :size="15" />
        <span>当前处于浏览器实时调试模式：可执行实时出口红灯自检、巡检监听目录与手动粘贴路径纳管；导出打包请在桌面端运行。</span>
      </div>

      <div class="action-grid">
        <!-- 1. 批量扫描文件夹与资产导入 -->
        <section class="action-card">
          <div>
            <div class="action-card-title">
              <LineIcon name="folder-open" :size="18" />
              <h3>批量纳管本地文件夹与导入资产包</h3>
            </div>
            <p class="meta-line">
              支持一次性扫描指定目录下的文档、网页与源码；推荐优先选用「原地链接」，无需拷贝大原件即可全文检索。
            </p>
            <div v-if="batchMsg" class="alert-box ok" style="margin-top: 12px; margin-bottom: 0">
              {{ batchMsg }}
            </div>
          </div>
          <div class="action-footer">
            <button type="button" class="btn btn-primary action-btn-full" @click="batchImportDir('managed')">
              选择目录并拷贝托管
            </button>
            <button type="button" class="btn" @click="batchImportDir('linked')">选择目录并原地链接</button>
            <button type="button" class="btn" @click="importBundleDir">从外部资产包导入</button>
          </div>
        </section>

        <!-- 2. 出口红灯安检与分享/备份导出 -->
        <section class="action-card">
          <div>
            <div class="action-card-title">
              <LineIcon name="shield" :size="18" />
              <h3>对外分享打包与推送前红灯自检</h3>
            </div>
            <p class="meta-line">
              本地开发写作不硬拦；准备<strong>对外分享资产包</strong>或<strong>推送外部 Git 仓库</strong>前，请先执行出口红灯自检。
            </p>

            <div v-if="auditReport" style="margin-top: 12px">
              <div
                v-if="auditReport.passed"
                class="alert-box ok"
                style="display: flex; align-items: center; gap: 8px; margin-bottom: 0"
              >
                <LineIcon name="check" :size="16" />
                <span>
                  自检绿灯通过（共扫描 {{ auditReport.checkedCount }} 项）：未发现疑似密钥泄露，可放心分享或推送。
                  <span v-if="lastAuditAt" style="margin-left: 6px; font-size: 12px; opacity: 0.78">
                    （检查时间：{{ lastAuditAt }}）
                  </span>
                </span>
              </div>
              <div v-else class="alert-box danger" style="margin-bottom: 0">
                <div style="display: flex; align-items: center; gap: 6px; font-weight: 700">
                  <LineIcon name="alert" :size="16" />
                  <span>
                    红灯告警：共发现 {{ auditReport.alerts.length }} 项敏感内容
                    <span v-if="lastAuditAt" style="margin-left: 6px; font-size: 12px; font-weight: 400; opacity: 0.8">
                      （检查时间：{{ lastAuditAt }}）
                    </span>
                  </span>
                </div>
                <div v-for="a in auditReport.alerts" :key="a.id" class="redlight-row">
                  <div class="redlight-row-text">
                    • [{{ formatAssetKind(a.kind) }}] <strong>{{ a.title }}</strong>（{{ a.id }}）—
                    {{ a.reasons.map(formatSecurityReason).join('；') }}
                  </div>
                  <button type="button" class="btn btn-sm" @click="jumpToAlertTarget(a)">去处理 →</button>
                </div>
              </div>
            </div>
          </div>

          <div class="action-footer">
            <button type="button" class="btn btn-primary action-btn-full" :disabled="auditing" @click="runOutboundAudit">
              <LineIcon name="shield" :size="14" />
              <span>{{ auditing ? '正在自检...' : '执行出口红灯自检' }}</span>
            </button>
            <button type="button" class="btn" @click="startShareExport">
              <LineIcon name="upload" :size="14" />
              <span>对外分享打包</span>
            </button>
            <button type="button" class="btn" @click="runBackupExport">本地全量备份（含原件）</button>
          </div>
        </section>

        <!-- 3. 受监听外部文件夹（自动增量同步与巡检） -->
        <section class="action-card action-card-wide">
          <div>
            <div class="action-card-title">
              <LineIcon name="refresh" :size="18" />
              <h3>受监听外部文件夹（自动增量同步）</h3>
              <span v-if="watchedFolders.length > 0" class="badge">{{ watchedFolders.length }} 个目录</span>
            </div>
            <p class="meta-line">
              以外链模式导入文件夹后将自动登记实时增量监听，磁盘新增、修改或移动文件会静默同步进索引库。
            </p>

            <div v-if="watchedFolders.length > 0" class="watched-list">
              <div v-for="wf in watchedFolders" :key="wf.dirPath" class="watched-row">
                <div class="watched-row-main">
                  <div class="watched-dir-path" :title="wf.dirPath">{{ wf.dirPath }}</div>
                  <div class="meta-line" style="margin-top: 2px">
                    最近同步：{{ formatSyncTime(wf.lastSyncedAt) }}
                    <span v-if="wf.tags.length > 0"> · 标签：{{ wf.tags.join(', ') }}</span>
                  </div>
                </div>
                <div class="watched-row-actions">
                  <button type="button" class="btn btn-sm" title="在资源管理器中打开" @click="openWatchedDir(wf.dirPath)">
                    <LineIcon name="folder-open" :size="13" />
                    <span>打开</span>
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm btn-danger"
                    title="保留已入库文件索引，仅移除后台目录监听"
                    @click="unwatchFolder(wf.dirPath)"
                  >
                    取消监听
                  </button>
                </div>
              </div>
            </div>
            <div v-else class="alert-box ok" style="margin-top: 12px; margin-bottom: 0; background: var(--bg-sidebar); border-color: var(--border); color: var(--text-2)">
              暂无活跃外链监听目录，可通过下方「添加监听文件夹」或直接在文件台拖放/粘贴外链目录自动挂载。
            </div>
          </div>

          <div class="action-footer">
            <button type="button" class="btn btn-primary" :disabled="syncingHealth" @click="syncAllWatchedNow">
              <LineIcon name="refresh" :size="14" />
              <span>{{ syncingHealth ? '巡检同步中…' : '立即全量巡检同步' }}</span>
            </button>
            <button type="button" class="btn" @click="batchImportDir('linked')">
              <LineIcon name="folder-plus" :size="14" />
              <span>添加监听文件夹</span>
            </button>
          </div>
        </section>
      </div>
    </div>

    <!-- 对外分享红灯拦截确认弹窗 -->
    <div v-if="redLightModal && auditReport" class="modal-mask">
      <div class="modal-card">
        <h3 style="margin: 0 0 8px; color: var(--danger-text); display: flex; align-items: center; gap: 6px">
          <LineIcon name="alert" :size="18" />
          <span>对外分享红灯拦截提醒</span>
        </h3>
        <div class="alert-box danger">
          <div v-for="a in auditReport.alerts" :key="a.id" class="redlight-row">
            <div class="redlight-row-text">
              • [{{ formatAssetKind(a.kind) }}] {{ a.title }}：{{ a.reasons.map(formatSecurityReason).join('；') }}
            </div>
            <button type="button" class="btn btn-sm" @click="jumpFromModal(a)">去处理 →</button>
          </div>
        </div>
        <div class="meta-line" style="margin-bottom: 14px">
          目标导出目录：{{ pendingDestDir }}
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap">
          <button type="button" class="btn" @click="redLightModal = false">取消</button>
          <button type="button" class="btn btn-primary" @click="finishShareExport(true, false)">
            一键排除敏感项后导出
          </button>
          <button type="button" class="btn btn-danger" @click="finishShareExport(false, true)">
            已确认脱敏，强制全部导出
          </button>
        </div>
      </div>
    </div>

    <!-- Web 调试模式下粘贴目录路径批量纳管弹窗 -->
    <div v-if="webDirModalOpen" class="modal-mask" @click.self="webDirModalOpen = false">
      <div class="modal-card">
        <h3 style="margin: 0 0 8px; font-size: 15px">
          {{ webDirSourceMode === 'managed' ? '输入文件夹路径（拷贝托管）' : '输入文件夹路径（原地链接与监听）' }}
        </h3>
        <div class="meta-line" style="margin-bottom: 10px">
          请输入本地待纳管的文件夹绝对路径：
        </div>
        <input
          v-model="webDirPathDraft"
          class="input"
          placeholder="例如：D:\资料\项目文档"
          @keydown.enter="confirmWebIngestDir"
        />
        <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px">
          <button type="button" class="btn" @click="webDirModalOpen = false">取消</button>
          <button type="button" class="btn btn-primary" @click="confirmWebIngestDir">确认纳管</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 批量文件夹纳管、外链监听目录管理、外部资产包导入、本地全量备份及对外打包分享（强制经过出口红灯安检门禁）视图。
 */
import type { OutboundSecurityReport, RedLightAlert, SourceMode, WatchedVaultFolder } from "@myvibe/core";
import { onMounted, ref } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatAssetKind, formatSecurityReason } from "../utils/i18nLabels.js";
import LineIcon from "./icons/LineIcon.vue";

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

const batchMsg = ref("");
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

async function executeIngestDir(dir: string, sourceMode: SourceMode) {
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.ingestVaultDir({ dirPath: dir, sourceMode, recursive: true })
  );
  if (!res) return;
  batchMsg.value = `已成功纳管 ${res.imported.length} 个文件（跳过 ${res.skipped.length} 个）。`;
  emit("refresh-status");
  await loadWatched();
  notify(batchMsg.value);
}

async function batchImportDir(sourceMode: SourceMode) {
  if (!isElectron) {
    webDirSourceMode.value = sourceMode;
    webDirPathDraft.value = "";
    webDirModalOpen.value = true;
    return;
  }
  const dir = await runWithErrorToast(notify, () => window.myvibe.pickDirectory("选择要批量纳管的文件夹"));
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
  notify("已取消该目录的后台自动监听");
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
  const src = await runWithErrorToast(notify, () => window.myvibe.pickDirectory("选择导出的拾叶资产包目录"));
  if (!src) return;
  const res = await runWithErrorToast(notify, () => window.myvibe.importBundle(src));
  if (!res) return;
  batchMsg.value = `导入完成：代码轮子 ${res.importedBricks} 个，经验笔记 ${res.importedNotes} 篇。`;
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
      notify(`自检绿灯通过（共扫描 ${res.checkedCount} 项，未发现疑似密钥泄露）`);
    } else {
      notify(`红灯告警：共发现 ${res.alerts.length} 项疑似敏感内容`, true);
    }
  } finally {
    auditing.value = false;
  }
}

async function startShareExport() {
  const dest = await runWithErrorToast(notify, () => window.myvibe.pickDirectory("选择分享包导出目录"));
  if (!dest) return;
  pendingDestDir.value = dest;
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.exportBundle({
      destDir: dest,
      mode: "share",
      includeBlobs: false,
      includeVaultCompanionNotes: true
    })
  );
  if (!res) return;
  auditReport.value = res.report;
  if (res.redLightBlocked) {
    redLightModal.value = true;
    return;
  }
  notify(`已干净导出分享包至 ${dest}`);
}

async function finishShareExport(excludeSensitive: boolean, forceExportSensitive: boolean) {
  redLightModal.value = false;
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.exportBundle({
      destDir: pendingDestDir.value,
      mode: "share",
      includeBlobs: false,
      includeVaultCompanionNotes: true,
      excludeSensitive,
      forceExportSensitive
    })
  );
  if (res) {
    notify(`导出完成：代码轮子 ${res.exportedCounts.bricks}，笔记 ${res.exportedCounts.notes}`);
  }
}

async function runBackupExport() {
  const dest = await runWithErrorToast(notify, () => window.myvibe.pickDirectory("选择全量备份目录"));
  if (!dest) return;
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.exportBundle({
      destDir: dest,
      mode: "backup",
      includeBlobs: true,
      includeVaultCompanionNotes: true
    })
  );
  if (res) {
    notify(
      `本地备份完成：代码轮子 ${res.exportedCounts.bricks}，笔记 ${res.exportedCounts.notes}，原件 ${res.exportedCounts.blobs}`
    );
  }
}

onMounted(() => {
  void loadWatched();
});
</script>
