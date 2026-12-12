<template>
  <div v-if="open" class="modal-mask" @click.self="emit('close')">
    <div class="modal-card">
      <h3 class="modal-danger-title">
        <LineIcon name="alert" :size="18" />
        <span>对外分享红灯拦截</span>
      </h3>
      <div class="alert-box danger">
        <div v-for="a in report.alerts" :key="a.id" class="redlight-row">
          <div class="redlight-row-text">
            • [{{ formatAssetKind(a.kind) }}] {{ a.title }}：{{ a.reasons.map(formatSecurityReason).join("；") }}
          </div>
          <button type="button" class="btn btn-sm" @click="emit('jump-alert', a)">去处理 →</button>
        </div>
      </div>
      <div class="meta-line modal-dest-line">导出目标：{{ destDir }}</div>
      <div class="modal-actions">
        <button type="button" class="btn" @click="emit('close')">取消</button>
        <button type="button" class="btn btn-primary" @click="emit('finish', true, false)">
          排除敏感项后导出
        </button>
        <button type="button" class="btn btn-danger" @click="emit('finish', false, true)">
          已脱敏，强制导出
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 对外分享「红灯拦截」确认弹窗：列出敏感项并让用户选择排除敏感项导出 / 强制导出 / 取消。
 * 无内部状态：显隐与导出动作由 ExportView 控制。
 */
import type { OutboundSecurityReport, RedLightAlert } from "@myvibe/core";
import { formatAssetKind, formatSecurityReason } from "../../utils/i18nLabels.js";
import LineIcon from "../icons/LineIcon.vue";

defineProps<{
  open: boolean;
  report: OutboundSecurityReport;
  destDir: string;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "jump-alert", alert: RedLightAlert): void;
  (e: "finish", excludeSensitive: boolean, forceExportSensitive: boolean): void;
}>();
</script>

<style scoped>
.modal-danger-title {
  margin: 0 0 10px;
  color: var(--danger-text);
  display: flex;
  align-items: center;
  gap: 6px;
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
</style>
