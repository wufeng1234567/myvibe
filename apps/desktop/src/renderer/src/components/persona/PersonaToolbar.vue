<template>
  <!-- 顶部开发画像开关、提炼模型、项目提取与实时思维链控制条 + 浏览器模式路径输入 + 网关报错横幅 -->
  <header class="persona-toolbar">
    <div class="persona-toolbar-left">
      <button
        type="button"
        class="btn btn-sm"
        :class="overview?.config.enabled ? 'btn-primary' : ''"
        data-tip="从日常对话自动收集开发偏好"
        @click="emit('toggle-capture')"
      >
        <LineIcon :name="overview?.config.enabled ? 'check' : 'x'" :size="13" />
        <span>{{ overview?.config.enabled ? "自动学习" : "已暂停" }}</span>
      </button>

      <span
        v-if="overview?.config.enabled"
        class="tip-anchor"
        data-tip="自动：高频习惯直接写入画像｜手动：需先点采纳"
      >
        <select
          :value="overview.config.mode"
          class="toolbar-select"
          @change="emit('change-mode', ($event.target as HTMLSelectElement).value as 'auto' | 'review')"
        >
          <option value="auto">自动生效</option>
          <option value="review">手动确认</option>
        </select>
      </span>

      <span class="tip-anchor" data-tip="负责从对话中归纳开发习惯的模型">
        <select v-model="reflectionModelProxy" class="toolbar-select">
          <option value="">
            默认模型 ({{ findModelShortName(aiConfig?.defaultTextModel, textModels) }})
          </option>
          <option v-for="m in textModels" :key="m.id" :value="m.id">
            {{ formatModelShortLabel(m, textModels) }}
          </option>
        </select>
      </span>

      <span
        v-if="activeModel && activeModel.reasoningLevels.length > 0"
        class="tip-anchor"
        data-tip="提炼模型的推理思考深度"
      >
        <select v-model="effortProxy" class="toolbar-select toolbar-select-compact">
          <option v-for="lv in activeModel.reasoningLevels" :key="lv" :value="lv">
            {{ formatReasoningLevel(lv) }}
          </option>
        </select>
      </span>
    </div>

    <div class="persona-toolbar-right">
      <div ref="repoPopoverWrapRef" class="persona-repo-anchor">
        <button
          type="button"
          class="btn btn-sm"
          :disabled="scanningGit"
          data-tip="识别本地项目的技术栈与提交格式"
          @click="toggleRepoPopover"
        >
          <LineIcon name="folder-open" :size="13" />
          <span>{{ scanningGit ? "扫描中…" : "从项目提取" }}</span>
          <LineIcon name="chevron-down" :size="11" />
        </button>

        <div v-if="repoPopoverOpen" class="persona-repo-popover">
          <div class="persona-repo-head">扫描项目配置与最近提交</div>
          <div v-if="localGitRepos.length > 0" class="persona-repo-list">
            <button
              v-for="repo in localGitRepos"
              :key="repo.path"
              type="button"
              class="persona-repo-item"
              @click="scanRepo(repo.path)"
            >
              <LineIcon name="folder" :size="13" />
              <span class="persona-repo-name">{{ repo.name }}</span>
              <span class="persona-repo-path">{{ repo.path }}</span>
            </button>
          </div>
          <div v-else class="persona-repo-empty">未在旁路目录发现 Git 项目</div>
          <div class="persona-repo-foot">
            <button type="button" class="persona-repo-other" @click="pickOtherRepo">
              选择其他项目文件夹…
            </button>
          </div>
        </div>
      </div>

      <button
        v-if="hasTrace"
        type="button"
        class="btn btn-sm"
        :class="{ 'is-trace-open': traceOpen }"
        data-tip="查看模型思维链、提示词与原始输出"
        @click="emit('toggle-trace')"
      >
        <LineIcon name="eye" :size="13" />
        <span>思考过程</span>
      </button>

      <button
        type="button"
        class="btn btn-primary btn-sm"
        :disabled="isReflecting || (overview?.totalPendingCount || 0) === 0"
        data-tip="立即调用模型从待处理对话归纳习惯"
        @click="emit('reflect-now')"
      >
        <LineIcon name="sparkles" :size="13" />
        <span>
          {{
            isReflecting
              ? reflectingButtonLabel
              : `立即提炼${overview?.totalPendingCount ? ` (${overview.totalPendingCount})` : ""}`
          }}
        </span>
      </button>
    </div>
  </header>

  <!-- 浏览器模式辅助路径输入框 -->
  <div v-if="webGitInputOpen" class="persona-inline-bar">
    <input
      v-model="webGitPathDraft"
      class="input"
      placeholder="输入本地 Git 项目绝对路径（如 D:\my-project）..."
      @keydown.enter="submitWebGitScan"
    />
    <button type="button" class="btn btn-primary btn-sm" @click="submitWebGitScan">开始扫描</button>
    <button type="button" class="btn btn-sm" @click="webGitInputOpen = false">取消</button>
  </div>

  <!-- 本地网关报错 / 额度告警横幅（保留队列零丢失并引导快速恢复） -->
  <div
    v-if="overview?.runtime.lastErrorCode && overview.runtime.lastErrorCode !== 'NONE'"
    class="alert-box danger persona-error-banner"
  >
    <div class="persona-error-main">
      <LineIcon name="alert" :size="16" />
      <div>
        <div class="persona-error-title">
          画像后台提炼异常 [{{ formatGatewayErrorCode(overview.runtime.lastErrorCode) }}]
          <span
            v-if="overview.runtime.circuitOpen"
            class="tag-pill"
            :data-tip="
              overview.runtime.lastErrorCode === 'CONNECTION_FAILED'
                ? 'Magpie 恢复在线后将自动重连并继续提炼'
                : undefined
            "
          >
            已自动熔断保护
          </span>
        </div>
        <div class="meta-line" style="margin-top: 2px; color: inherit">
          {{ overview.runtime.lastErrorMessage }}（待提炼队列已安全保留 {{ overview.totalPendingCount }} 条记录）
        </div>
      </div>
    </div>
    <div class="persona-error-actions">
      <button type="button" class="btn btn-sm" @click="emit('jump-ai')">前往模型网关检查</button>
      <button type="button" class="btn btn-primary btn-sm" :disabled="isReflecting" @click="emit('reflect-now')">
        立即重试提炼
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 画像页顶部工具栏：学习开关 / 模式 / 提炼模型与推理档位 / 项目提取弹层 / 思维链开关 / 立即提炼，
 * 并内聚「从项目提取」弹层的开合、点击外部关闭与浏览器模式路径输入状态。
 * 所有业务动作通过 emit 交还给 PersonaView 壳层处理。
 */
import type { AiGatewayConfig, DiscoveredGitRepo, GatewayModelInfo, PersonaOverview } from "@myvibe/core";
import { computed, ref } from "vue";
import { useActiveDomListeners } from "../../composables/useActiveDomListeners.js";
import { findModelShortName, formatModelShortLabel, formatReasoningLevel } from "../../utils/modelFormat.js";
import LineIcon from "../icons/LineIcon.vue";
import { formatGatewayErrorCode } from "./personaFormatters.js";

const props = defineProps<{
  overview: PersonaOverview | null;
  aiConfig: AiGatewayConfig | null;
  textModels: GatewayModelInfo[];
  localReflectionModel: string;
  localPersonaEffort: string;
  activeModel: GatewayModelInfo | null;
  localGitRepos: DiscoveredGitRepo[];
  scanningGit: boolean;
  hasTrace: boolean;
  traceOpen: boolean;
  isReflecting: boolean;
  reflectingButtonLabel: string;
}>();

const emit = defineEmits<{
  (e: "toggle-capture"): void;
  (e: "change-mode", mode: "auto" | "review"): void;
  (e: "change-reflection-model", modelId: string): void;
  (e: "change-effort", level: string): void;
  (e: "open-repo-popover"): void;
  (e: "scan-repo", dirPath: string): void;
  (e: "pick-other-repo"): void;
  (e: "toggle-trace"): void;
  (e: "reflect-now"): void;
  (e: "jump-ai"): void;
}>();

const isElectron = window.myvibe.isElectron !== false;

const reflectionModelProxy = computed({
  get: () => props.localReflectionModel,
  set: (v: string) => emit("change-reflection-model", v)
});
const effortProxy = computed({
  get: () => props.localPersonaEffort,
  set: (v: string) => emit("change-effort", v)
});

const repoPopoverOpen = ref(false);
const repoPopoverWrapRef = ref<HTMLElement | null>(null);
const webGitInputOpen = ref(false);
const webGitPathDraft = ref("");

function toggleRepoPopover() {
  if (props.scanningGit) return;
  repoPopoverOpen.value = !repoPopoverOpen.value;
  if (repoPopoverOpen.value) emit("open-repo-popover");
}

function scanRepo(dirPath: string) {
  repoPopoverOpen.value = false;
  emit("scan-repo", dirPath);
}

function pickOtherRepo() {
  repoPopoverOpen.value = false;
  if (!isElectron) {
    webGitInputOpen.value = !webGitInputOpen.value;
    return;
  }
  emit("pick-other-repo");
}

function submitWebGitScan() {
  const dir = webGitPathDraft.value.trim();
  if (!dir) return;
  webGitInputOpen.value = false;
  emit("scan-repo", dir);
}

function handleOutsideRepoPopover(e: MouseEvent) {
  if (!repoPopoverOpen.value) return;
  const wrap = repoPopoverWrapRef.value;
  if (wrap && !wrap.contains(e.target as Node)) repoPopoverOpen.value = false;
}

// 仅在本页活跃时监听全局点击：KeepAlive 后台页不再响应
useActiveDomListeners(() => {
  document.addEventListener("mousedown", handleOutsideRepoPopover, true);
  return () => document.removeEventListener("mousedown", handleOutsideRepoPopover, true);
});
</script>
