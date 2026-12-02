<template>
  <div class="panel" style="height: 100%">
    <div class="panel-scroll" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 14px; align-content: start">
      <!-- 批量扫描文件夹与资产导入 -->
      <div class="item-card" style="cursor: default">
        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px">
          <LineIcon name="folder-open" :size="18" />
          <h3 style="margin: 0; font-size: 15px">批量纳管本地文件夹与导入资产包</h3>
        </div>
        <p class="meta-line">
          支持一次性扫描指定目录下的文档、网页与源码；推荐优先选用「原地链接」，无需拷贝大原件即可全文检索。
        </p>
        <div style="display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap">
          <button class="btn" @click="batchImportDir('linked')">选择目录并原地链接</button>
          <button class="btn btn-primary" @click="batchImportDir('managed')">选择目录并拷贝托管</button>
          <button class="btn" @click="importBundleDir">从外部资产包导入</button>
        </div>
        <div v-if="batchMsg" class="meta-line" style="margin-top: 10px; color: var(--text-1); font-weight: 500">
          {{ batchMsg }}
        </div>
      </div>

      <!-- 出口红灯安检与分享/备份导出 -->
      <div class="item-card" style="cursor: default">
        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px">
          <LineIcon name="shield" :size="18" />
          <h3 style="margin: 0; font-size: 15px">对外分享打包与推送前红灯自检</h3>
        </div>
        <p class="meta-line">
          本地开发写作不硬拦；准备<strong>对外分享资产包</strong>或<strong>推送外部 Git 仓库</strong>前，请先执行出口红灯自检。
        </p>
        <div style="display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap">
          <button class="btn" @click="runOutboundAudit">
            <LineIcon name="shield" :size="14" />
            <span>执行出口红灯自检</span>
          </button>
          <button class="btn btn-primary" @click="startShareExport">
            <LineIcon name="upload" :size="14" />
            <span>对外分享打包</span>
          </button>
          <button class="btn" @click="runBackupExport">本地全量备份（含原件）</button>
        </div>

        <div v-if="auditReport" style="margin-top: 12px">
          <div v-if="auditReport.passed" class="alert-box ok" style="display: flex; align-items: center; gap: 8px">
            <LineIcon name="check" :size="16" />
            <span>自检绿灯通过（共扫描 {{ auditReport.checkedCount }} 项）：未发现疑似密钥泄露，可放心分享或推送。</span>
          </div>
          <div v-else class="alert-box danger">
            <div style="display: flex; align-items: center; gap: 6px; font-weight: 700">
              <LineIcon name="alert" :size="16" />
              <span>红灯告警：共发现 {{ auditReport.alerts.length }} 项敏感内容</span>
            </div>
            <div v-for="a in auditReport.alerts" :key="a.id" style="margin-top: 6px">
              • [{{ formatAssetKind(a.kind) }}] <strong>{{ a.title }}</strong>（{{ a.id }}）— {{ a.reasons.join('；') }}
            </div>
          </div>
        </div>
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
          <div v-for="a in auditReport.alerts" :key="a.id">
            • [{{ formatAssetKind(a.kind) }}] {{ a.title }}：{{ a.reasons.join('；') }}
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
 * 批量文件夹纳管、外部资产包导入、本地全量备份及对外打包分享（强制经过出口红灯安检门禁）视图。
 */
import type { OutboundSecurityReport, SourceMode } from "@myvibe/core";
import { ref } from "vue";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatAssetKind } from "../utils/i18nLabels.js";
import LineIcon from "./icons/LineIcon.vue";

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
