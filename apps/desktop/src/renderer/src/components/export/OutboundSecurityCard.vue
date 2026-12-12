<template>
  <section class="action-card">
    <div class="action-card-body">
      <div class="action-card-head">
        <div class="action-card-title">
          <LineIcon name="shield" :size="18" />
          <h3>出口安检与打包</h3>
        </div>
        <span class="badge" :class="!auditReport ? '' : auditReport.passed ? 'ok' : 'danger'">
          {{ badgeText }}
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
              <button type="button" class="btn btn-sm" @click="emit('jump-alert', a)">去处理 →</button>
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
        @click="emit('run-audit')"
      >
        <LineIcon name="shield" :size="14" />
        <span>{{ auditing ? "自检中…" : "红灯自检" }}</span>
      </button>
      <button type="button" class="btn" data-tip="安检脱敏后导出对外分享包" @click="emit('share-export')">
        <LineIcon name="upload" :size="14" />
        <span>分享打包</span>
      </button>
      <button type="button" class="btn" data-tip="含原件的本地完整备份导出" @click="emit('backup-export')">
        全量备份
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 出口安检与打包卡片：展示红灯自检结果摘要，并发出自检 / 分享打包 / 全量备份 / 跳转处理意图。
 * 红灯拦截确认弹窗见 RedLightModal.vue，由 ExportView 持有显隐与导出目标状态。
 */
import type { OutboundSecurityReport, RedLightAlert } from "@myvibe/core";
import { computed } from "vue";
import { formatAssetKind, formatSecurityReason } from "../../utils/i18nLabels.js";
import LineIcon from "../icons/LineIcon.vue";

const props = defineProps<{
  auditReport: OutboundSecurityReport | null;
  lastAuditAt: string;
  auditing: boolean;
}>();

const emit = defineEmits<{
  (e: "run-audit"): void;
  (e: "share-export"): void;
  (e: "backup-export"): void;
  (e: "jump-alert", alert: RedLightAlert): void;
}>();

const badgeText = computed(() => {
  const report = props.auditReport;
  if (!report) return "未自检";
  return report.passed ? `绿灯 · ${report.checkedCount} 项` : `红灯 · ${report.alerts.length} 项`;
});
</script>

<style scoped>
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

.redlight-list::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}

.redlight-list::-webkit-scrollbar-track {
  background: transparent;
}

.redlight-list::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.redlight-list:hover::-webkit-scrollbar-thumb {
  background: rgba(22, 29, 41, 0.16);
}

.redlight-list::-webkit-scrollbar-thumb:hover {
  background: rgba(22, 29, 41, 0.28);
}
</style>
