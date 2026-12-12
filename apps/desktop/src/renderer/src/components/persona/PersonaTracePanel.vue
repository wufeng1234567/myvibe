<template>
  <!-- 可收起实时思维链 / 原始输出 / 提示词透视区 -->
  <section class="persona-trace-panel">
    <div class="persona-trace-head">
      <div class="persona-trace-status">
        <span
          class="tag-pill"
          :class="{
            'is-running': trace.status === 'running',
            'is-error': trace.status === 'failed'
          }"
        >
          {{ phaseLabel }}
        </span>
        <span class="meta-line" style="margin-top: 0">
          {{ trace.model || "默认模型" }}
          <template v-if="trace.reasoningEffort">· {{ formatReasoningLevel(trace.reasoningEffort) }}</template>
          · {{ elapsedText }}
        </span>
        <span
          v-if="trace.attachedImageCount && trace.attachedImageCount > 0"
          class="badge"
          data-tip="提炼时已将本批截图一并送入多模态视觉理解"
        >
          已连入 {{ trace.attachedImageCount }} 张截图视觉
        </span>
      </div>

      <div class="persona-trace-actions">
        <button
          type="button"
          class="view-switch-inline"
          :class="{ 'is-active': tab === 'output' }"
          @click="emit('update:tab', 'output')"
        >
          思维链与输出
        </button>
        <button
          type="button"
          class="view-switch-inline"
          :class="{ 'is-active': tab === 'prompt' }"
          @click="emit('update:tab', 'prompt')"
        >
          发送的提示词
        </button>
        <button
          type="button"
          class="btn btn-sm"
          data-tip="复制完整思维链、提示词与输出用于优化调教"
          @click="emit('copy')"
        >
          <LineIcon name="clipboard" :size="12" />
          <span>复制给 AI 优化</span>
        </button>
        <button type="button" class="btn btn-sm btn-icon-only" title="收起面板" @click="emit('close')">
          <LineIcon name="x" :size="12" />
        </button>
      </div>
    </div>

    <div class="persona-trace-body">
      <template v-if="tab === 'output'">
        <div class="persona-trace-block">
          <div class="persona-trace-label">模型思考过程（思维链）</div>
          <pre class="persona-trace-pre">{{
            trace.reasoningContent ||
            (trace.status === "running" ? "正在等待模型返回思维链…" : "（当前模型或档位未返回独立思维链）")
          }}</pre>
        </div>
        <div class="persona-trace-block">
          <div class="persona-trace-label-row">
            <span class="persona-trace-label">模型正式输出（JSON）</span>
            <template v-if="trace.status === 'succeeded' && trace.summary">
              <span
                v-if="trace.summary.promotedCount + trace.summary.observedCount + trace.summary.supersededCount === 0"
                class="badge persona-trace-summary-pill"
                data-tip="一次性指令或系统上下文返回空数组属正常过滤"
              >
                全部滤噪 · 跳过 {{ trace.summary.ignoredCount || trace.inputItemCount }} 条非习惯内容
              </span>
              <span v-else class="badge persona-trace-summary-pill">
                采纳 {{ trace.summary.promotedCount }} · 待确认 {{ trace.summary.observedCount }} · 滤噪
                {{ trace.summary.ignoredCount }}
              </span>
            </template>
          </div>
          <pre class="persona-trace-pre">{{
            trace.rawOutput || (trace.status === "running" ? "思考完成后开始生成 JSON…" : "（无正式输出）")
          }}</pre>
        </div>
        <div v-if="trace.errorMessage" class="meta-line" style="color: var(--danger-text)">
          异常信息：{{ trace.errorMessage }}
        </div>
      </template>
      <template v-else>
        <div class="persona-trace-block">
          <div class="persona-trace-label">System Prompt</div>
          <pre class="persona-trace-pre">{{ trace.systemPrompt }}</pre>
        </div>
        <div class="persona-trace-block">
          <div class="persona-trace-label">本次输入对话与现有画像（User Prompt）</div>
          <pre class="persona-trace-pre">{{ trace.userPrompt || "（尚未生成上下文）" }}</pre>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 画像提炼「思考过程」透视面板：展示模型思维链、正式 JSON 输出与发送的提示词。
 * 纯展示组件，Tab 状态由壳层通过 `tab` / `update:tab` 控制。
 */
import type { PersonaReflectionTrace } from "@myvibe/core";
import { formatReasoningLevel } from "../../utils/modelFormat.js";
import LineIcon from "../icons/LineIcon.vue";

defineProps<{
  trace: PersonaReflectionTrace;
  tab: "output" | "prompt";
  phaseLabel: string;
  elapsedText: string;
}>();

const emit = defineEmits<{
  (e: "update:tab", tab: "output" | "prompt"): void;
  (e: "copy"): void;
  (e: "close"): void;
}>();
</script>

<style scoped>
.persona-trace-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.persona-trace-label-row > .persona-trace-label {
  flex: none;
  white-space: nowrap;
}

.persona-trace-summary-pill {
  display: block;
  min-width: 0;
  max-width: 100%;
  height: 20px;
  line-height: 18px;
  padding: 0 7px;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
