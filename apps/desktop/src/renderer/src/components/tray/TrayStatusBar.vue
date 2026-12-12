<template>
  <footer class="tray-status">
    <button
      type="button"
      class="tray-chip"
      :data-tip="personaTip"
      @click="emit('open', 'persona')"
    >
      <span class="tray-dot" :class="personaTone" />
      <span class="tray-chip-label">画像</span>
      <span class="tray-chip-value">{{ personaText }}</span>
    </button>
    <span class="tray-status-sep" />
    <button type="button" class="tray-chip" :data-tip="gatewayTip" @click="emit('open', 'ai')">
      <span class="tray-dot" :class="gatewayTone" />
      <span class="tray-chip-label">网关</span>
      <span class="tray-chip-value">{{ gatewayText }}</span>
    </button>

    <span class="tray-status-spacer" />

    <span v-if="persona.reflecting" class="tray-status-busy">
      <span class="tray-spinner" />
      {{ phaseText }}
    </span>
    <button
      v-else-if="showReflect"
      type="button"
      class="tray-status-btn"
      :data-tip="persona.hasError ? '重新连接网关并整理' : '把新对话整理进画像'"
      @click="emit('reflect')"
    >
      {{ persona.hasError ? "重试整理" : "立即整理" }}
    </button>
    <span v-else-if="persona.lastResult" class="tray-status-note">{{ persona.lastResult }}</span>
  </footer>
</template>

<script setup lang="ts">
/** 托盘小窗底部状态栏：开发画像待整理 / 进度、模型网关连通性，点击直达对应主窗口页面 */
import { computed } from "vue";
import { formatRelativeTime } from "./trayModel.js";
import type { GatewayInfo, PersonaState } from "./useTrayData.js";

const props = defineProps<{
  persona: PersonaState;
  gateway: GatewayInfo;
}>();

const emit = defineEmits<{
  (e: "open", tab: "persona" | "ai"): void;
  (e: "reflect"): void;
}>();

const PHASE_LABELS: Record<string, string> = {
  preparing: "准备中…",
  thinking: "思考中…",
  generating: "生成中…",
  applying: "写入中…"
};

const phaseText = computed(() => PHASE_LABELS[props.persona.phase] || "整理中…");

const personaTone = computed(() => {
  const p = props.persona;
  if (!p.loaded) return "is-idle";
  if (p.reflecting) return "is-busy";
  if (p.hasError) return "is-bad";
  if (!p.enabled) return "is-idle";
  return p.pendingCount > 0 ? "is-warn" : "is-ok";
});

const personaText = computed(() => {
  const p = props.persona;
  if (!p.loaded) return "…";
  if (p.reflecting) return "整理中";
  if (p.hasError) return "异常";
  if (!p.enabled) return "已暂停";
  return p.pendingCount > 0 ? `待整理 ${p.pendingCount}` : "已是最新";
});

const personaTip = computed(() => {
  const p = props.persona;
  if (p.hasError && p.errorMessage) return p.errorMessage.slice(0, 80);
  const last = formatRelativeTime(p.lastReflectedAt);
  return last ? `上次整理：${last}` : "打开开发画像";
});

const showReflect = computed(() => {
  const p = props.persona;
  return p.loaded && p.enabled && (p.hasError || p.pendingCount > 0);
});

const gatewayTone = computed(() => {
  switch (props.gateway.state) {
    case "ok":
      return "is-ok";
    case "down":
      return "is-bad";
    case "checking":
      return "is-busy";
    default:
      return "is-idle";
  }
});

const gatewayText = computed(() => {
  switch (props.gateway.state) {
    case "ok":
      return "正常";
    case "down":
      return "未连接";
    case "checking":
      return "检测中";
    default:
      return "…";
  }
});

const gatewayTip = computed(() => {
  const g = props.gateway;
  if (g.state === "ok") return `${g.modelCount} 个模型 · ${g.latencyMs} ms`;
  if (g.state === "down") return (g.errorMessage || "无法连接本地模型网关").slice(0, 80);
  return "打开模型网关";
});
</script>

<style scoped>
.tray-status {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
  height: 40px;
  padding: 0 8px 0 6px;
  border-top: 1px solid #e4e7ec;
  background: #f7f7f8;
  user-select: none;
}

.tray-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}

.tray-chip:hover {
  background: #eceef1;
}

.tray-chip-label {
  color: #8c929f;
}

.tray-chip-value {
  color: #3b414d;
  font-variant-numeric: tabular-nums;
}

.tray-status-sep {
  width: 1px;
  height: 14px;
  background: #e4e7ec;
}

.tray-status-spacer {
  flex: 1 1 auto;
}

.tray-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #c5c9d1;
  flex: none;
}

.tray-dot.is-ok {
  background: #3f8f6a;
}

.tray-dot.is-warn {
  background: #c98a3c;
}

.tray-dot.is-bad {
  background: #c94a4a;
}

.tray-dot.is-busy {
  background: #161d29;
  animation: tray-pulse 1.1s ease-in-out infinite;
}

.tray-status-btn {
  flex: none;
  height: 26px;
  padding: 0 11px;
  border: 1px solid #d3d6de;
  border-radius: 6px;
  background: #ffffff;
  color: #161d29;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.tray-status-btn:hover {
  border-color: #161d29;
}

.tray-status-busy,
.tray-status-note {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding-right: 4px;
  font-size: 12px;
  color: #585e6a;
  white-space: nowrap;
}

.tray-spinner {
  width: 11px;
  height: 11px;
  border: 1.5px solid #d3d6de;
  border-top-color: #161d29;
  border-radius: 50%;
  animation: tray-spin 0.8s linear infinite;
}

@keyframes tray-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes tray-pulse {
  50% {
    opacity: 0.35;
  }
}
</style>
