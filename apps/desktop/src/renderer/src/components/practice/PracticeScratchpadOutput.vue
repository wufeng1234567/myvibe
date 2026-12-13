<template>
  <aside
    ref="asideEl"
    class="practice-scratchpad-output"
    :class="{ 'has-custom-width': hasCustomWidth }"
    :style="paneStyle"
  >
    <div class="practice-scratchpad-out-head">
      <div class="practice-judge-head-left">
        <span class="practice-scratchpad-out-title">运行输出</span>
        <span
          v-if="result"
          class="practice-verdict-pill"
          :class="`is-${verdictCssClass}`"
        >
          {{ STATUS_LABELS[result.status] }}
        </span>
        <span v-if="result" class="practice-judge-meta">{{ result.durationMs }}ms</span>
      </div>
      <div v-if="result" class="practice-scratchpad-out-actions">
        <button
          v-if="allScratchpadErrors"
          type="button"
          class="btn btn-sm"
          :class="{ 'is-copied': copiedKey === 'all' }"
          data-tip="一键复制全部报错"
          @click="copyErrorText('all', allScratchpadErrors, '已复制全部报错')"
        >
          <LineIcon :name="copiedKey === 'all' ? 'check' : 'clipboard'" :size="12" />
          <span>{{ copiedKey === "all" ? "已复制" : "复制全部报错" }}</span>
        </button>
        <button
          type="button"
          class="btn btn-sm"
          @click="emit('clear-result')"
        >
          清空输出
        </button>
      </div>
    </div>

    <div
      class="practice-scratchpad-out-body"
      :data-testid="result ? 'scratchpad-output-ready' : undefined"
    >
      <div v-if="running && !result" class="practice-scratchpad-empty">沙箱运行中...</div>
      <div v-else-if="!result" class="practice-scratchpad-empty">
        按 Ctrl+Enter 或点右上角「运行」查看输出结果
      </div>
      <template v-else>
        <div v-if="result.diagnostics.length > 0" class="practice-diag-list">
          <div
            v-for="(diag, idx) in result.diagnostics"
            :key="`${diag.line}:${diag.column}:${diag.code}:${idx}`"
            class="practice-diag-row"
          >
            <button
              type="button"
              class="practice-diag-jump"
              data-tip="点击定位到对应代码行"
              @click="emit('focus-line', diag.line, diag.column)"
            >
              <span class="practice-diag-loc">[L{{ diag.line }}:{{ diag.column }}]</span>
              <span class="practice-diag-src">[{{ diagSourceLabel(diag) }}]</span>
              <span class="practice-diag-msg">{{ diag.message }}</span>
            </button>
            <button
              type="button"
              class="practice-diag-copy-btn"
              :class="{ 'is-copied': copiedKey === `diag:${idx}` }"
              data-tip="复制此条报错"
              @click.stop="copyErrorText(`diag:${idx}`, formatDiagnosticLine(diag, diagSourceLabel(diag)), '已复制该条报错')"
            >
              <LineIcon :name="copiedKey === `diag:${idx}` ? 'check' : 'clipboard'" :size="11" />
              <span>{{ copiedKey === `diag:${idx}` ? "已复制" : "复制" }}</span>
            </button>
          </div>
        </div>

        <pre v-if="result.stdout" class="practice-scratchpad-pre">{{ result.stdout }}</pre>

        <div
          v-if="result.stderr || (result.errorMessage && result.diagnostics.length === 0)"
          class="practice-err-block-wrap"
        >
          <pre class="practice-scratchpad-err">{{ result.stderr || result.errorMessage }}</pre>
          <button
            type="button"
            class="practice-diag-copy-btn practice-err-block-copy"
            :class="{ 'is-copied': copiedKey === 'errBlock' }"
            @click="copyErrorText('errBlock', result.stderr || result.errorMessage || '', '已复制报错输出')"
          >
            <LineIcon :name="copiedKey === 'errBlock' ? 'check' : 'clipboard'" :size="11" />
            <span>{{ copiedKey === "errBlock" ? "已复制" : "复制" }}</span>
          </button>
        </div>

        <div
          v-if="result.ok && !result.stdout && !result.stderr"
          class="practice-scratchpad-empty"
        >
          已运行完成（本次无 console.log 输出）
        </div>
      </template>
    </div>
  </aside>
</template>

<script setup lang="ts">
/**
 * 练手台右侧输出面板：展示 stdout、结构化诊断行号跳转、单条与全部报错一键复制。
 */
import type {
  PracticeDiagnostic,
  PracticeScratchpadResult,
  PracticeScratchpadStatus
} from "@myvibe/core";
import { computed, onBeforeUnmount, ref } from "vue";
import LineIcon from "../icons/LineIcon.vue";
import {
  copyTextToClipboard,
  formatAllScratchpadErrors,
  formatDiagnosticLine
} from "./practiceErrorHelpers.js";

const STATUS_LABELS: Record<PracticeScratchpadStatus, string> = {
  ok: "运行成功",
  compile_error: "语法或类型错误",
  runtime_error: "运行报错",
  timeout: "运行超时"
};

const props = defineProps<{
  running: boolean;
  result: PracticeScratchpadResult | null;
  hasCustomWidth: boolean;
  paneStyle?: Record<string, string>;
}>();

const emit = defineEmits<{
  (e: "clear-result"): void;
  (e: "focus-line", line: number, column?: number): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const asideEl = ref<HTMLElement | null>(null);
const copiedKey = ref("");
let copyResetTimer: number | undefined;

function diagSourceLabel(diag: PracticeDiagnostic): string {
  if (diag.code === -9003 || diag.source === "sandbox") return "沙箱";
  return diag.code > 0 ? `TS${diag.code}` : "语法";
}

const verdictCssClass = computed(() => {
  if (!props.result) return "passed";
  return props.result.status === "ok" ? "passed" : props.result.status;
});

const allScratchpadErrors = computed(() =>
  props.result ? formatAllScratchpadErrors(props.result, diagSourceLabel) : ""
);

async function copyErrorText(key: string, text: string, okMsg: string): Promise<void> {
  if (!text) return;
  const ok = await copyTextToClipboard(text);
  if (!ok) {
    emit("notify", "剪贴板写入失败", true);
    return;
  }
  copiedKey.value = key;
  if (copyResetTimer !== undefined) window.clearTimeout(copyResetTimer);
  copyResetTimer = window.setTimeout(() => {
    copiedKey.value = "";
  }, 1500);
  emit("notify", okMsg);
}

onBeforeUnmount(() => {
  if (copyResetTimer !== undefined) window.clearTimeout(copyResetTimer);
});

defineExpose({ asideEl });
</script>
