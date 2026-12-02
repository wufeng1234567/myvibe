<template>
  <div class="panel" style="height: 100%">
    <div class="panel-scroll" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 14px">
      <!-- Batch Folder Ingest -->
      <div class="item-card" style="cursor: default">
        <h3 style="margin: 0 0 8px">批量扫描本地文件夹纳管</h3>
        <p class="meta-line">
          支持一次性扫描指定目录下的 Word / PDF / HTML / Markdown / 源码。默认推荐使用「原地链接」免去大文件拷贝。
        </p>
        <div style="display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap">
          <button class="btn" @click="batchImportDir('linked')">选择目录并原地链接</button>
          <button class="btn btn-primary" @click="batchImportDir('managed')">选择目录并拷贝托管</button>
        </div>
        <div v-if="batchMsg" class="meta-line" style="margin-top: 8px; color: var(--accent)">
          {{ batchMsg }}
        </div>
      </div>

      <!-- Outbound Security Check & Export -->
      <div class="item-card" style="cursor: default">
        <h3 style="margin: 0 0 8px">对外打包分享 & Git 推送前红灯自检</h3>
        <p class="meta-line">
          本地写作完全自由；当准备<strong>一键打包发给别人</strong>或<strong>推外部 Git 仓库</strong>前，先执行出口红灯自检。
        </p>
        <div style="display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap">
          <button class="btn" @click="runOutboundAudit">执行出口红灯自检</button>
          <button class="btn btn-primary" @click="startShareExport">对外打包分享 (Share Bundle)</button>
          <button class="btn" @click="runBackupExport">本地全量备份 (含大原件)</button>
        </div>

        <div v-if="auditReport" style="margin-top: 12px">
          <div v-if="auditReport.passed" class="alert-box" style="background: var(--accent-soft); color: var(--accent)">
            ✅ 自检绿灯通过（共扫描 {{ auditReport.checkedCount }} 项）：未发现疑似密钥泄漏，可安心分享或推送。
          </div>
          <div v-else class="alert-box danger">
            <strong>🚨 红灯告警：共发现 {{ auditReport.alerts.length }} 项敏感内容！</strong>
            <div v-for="a in auditReport.alerts" :key="a.id" style="margin-top: 6px">
              • [{{ a.kind }}] <strong>{{ a.title }}</strong>（{{ a.id }}）— {{ a.reasons.join('；') }}
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Red Light Export Gate Modal -->
    <div v-if="redLightModal && auditReport" class="modal-mask">
      <div class="modal-card">
        <h3 style="margin: 0 0 8px; color: var(--danger-text)">🚨 对外分享红灯拦截提醒</h3>
        <div class="alert-box danger">
          <div v-for="a in auditReport.alerts" :key="a.id">
            • [{{ a.kind }}] {{ a.title }}：{{ a.reasons.join('；') }}
          </div>
        </div>
        <div class="meta-line" style="margin-bottom: 12px">
          目标导出目录：{{ pendingDestDir }}
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap">
          <button class="btn" @click="redLightModal = false">取消</button>
          <button class="btn btn-primary" @click="finishShareExport(true, false)">
            一键排除敏感项后导出
          </button>
          <button class="btn btn-danger" @click="finishShareExport(false, true)">
            已确认脱敏，强制全部导出
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 批量文件夹纳管、本地全量备份及对外打包分享（强制经过出口红灯安检门禁）视图。
 */
import type { OutboundSecurityReport, SourceMode } from "@myvibe/core";
import { ref } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";

const emit = defineEmits<{
  (e: "refresh-status"): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

const batchMsg = ref("");
const auditReport = ref<OutboundSecurityReport | null>(null);
const redLightModal = ref(false);
const pendingDestDir = ref("");

async function batchImportDir(sourceMode: SourceMode) {
  const dir = await runWithErrorToast(notify, () => window.myvibe.pickDirectory("选择要批量纳管的文件夹"));
  if (!dir) return;
  const res = await runWithErrorToast(notify, () =>
    window.myvibe.ingestVaultDir({ dirPath: dir, sourceMode, recursive: true })
  );
  if (!res) return;
  batchMsg.value = `已成功纳管 ${res.imported.length} 个文件（跳过 ${res.skipped.length} 个）。`;
  emit("refresh-status");
  notify(batchMsg.value);
}

async function runOutboundAudit() {
  const res = await runWithErrorToast(notify, () => window.myvibe.checkOutboundSecurity(true));
  if (res) auditReport.value = res;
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
    notify(`导出完成：积木 ${res.exportedCounts.bricks}，笔记 ${res.exportedCounts.notes}`);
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
      `本地备份完成：积木 ${res.exportedCounts.bricks}，笔记 ${res.exportedCounts.notes}，原件 ${res.exportedCounts.blobs}`
    );
  }
}
</script>
