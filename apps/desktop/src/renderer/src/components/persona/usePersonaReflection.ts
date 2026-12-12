/**
 * 画像「立即提炼」与思维链追踪组合式：
 * - 管理手动 / 后台提炼状态、实时追踪、计时器与面板开合
 * - 提供触发提炼、复制追踪报告、后台进度事件归并
 * 与壳层的耦合通过注入 `reload` / `refreshStatus` / `notify` 完成。
 */
import type { PersonaOverview, PersonaReflectionTrace } from "@myvibe/core";
import { computed, ref, type Ref } from "vue";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { buildTraceReportMarkdown, formatTracePhaseLabel } from "./personaFormatters.js";

export interface PersonaReflectionDeps {
  overview: Ref<PersonaOverview | null>;
  notify: (msg: string, isError?: boolean) => void;
  reload: () => Promise<void>;
  refreshStatus: () => void;
}

export function usePersonaReflection(deps: PersonaReflectionDeps) {
  const { overview, notify, reload, refreshStatus } = deps;

  const reflecting = ref(false);
  const backgroundReflecting = ref(false);
  const isReflecting = computed(() => reflecting.value || backgroundReflecting.value);
  const liveTrace = ref<PersonaReflectionTrace | null>(null);
  const traceOpen = ref(false);
  const traceTab = ref<"output" | "prompt">("output");
  const reflectElapsedMs = ref(0);
  let reflectClockTimer: number | undefined;

  const activeTrace = computed<PersonaReflectionTrace | null>(
    () => liveTrace.value || overview.value?.lastTrace || null
  );

  const traceElapsedText = computed(() => {
    const ms = isReflecting.value
      ? Math.max(reflectElapsedMs.value, activeTrace.value?.latencyMs || 0)
      : activeTrace.value?.latencyMs || 0;
    return `${(ms / 1000).toFixed(1)}s`;
  });

  const tracePhaseLabel = computed(() => formatTracePhaseLabel(activeTrace.value));

  const reflectingButtonLabel = computed(() => {
    const ms = reflectElapsedMs.value || activeTrace.value?.latencyMs || 0;
    const sec = `${(ms / 1000).toFixed(1)}s`;
    const ph = activeTrace.value?.phase;
    if (ph === "thinking") return `思考中 ${sec}…`;
    if (ph === "generating") return `生成中 ${sec}…`;
    if (ph === "applying") return `写入中 ${sec}…`;
    return `提炼中 ${sec}…`;
  });

  function stopReflectTimer() {
    if (reflectClockTimer) {
      window.clearInterval(reflectClockTimer);
      reflectClockTimer = undefined;
    }
  }

  function openLatestTracePrompt() {
    traceOpen.value = true;
    traceTab.value = "prompt";
  }

  async function triggerReflectNow() {
    if (isReflecting.value) return;
    reflecting.value = true;
    liveTrace.value = null;
    traceTab.value = "output";
    traceOpen.value = true;
    reflectElapsedMs.value = 0;
    const startedAt = Date.now();
    stopReflectTimer();
    reflectClockTimer = window.setInterval(() => {
      reflectElapsedMs.value = Date.now() - startedAt;
    }, 100);

    try {
      const res = await runWithErrorToast(notify, () =>
        window.myvibe.reflectPersonaNow(toIpcPlain({ force: true }))
      );
      await reload();
      refreshStatus();
      if (!res) return;
      if (res.trace) liveTrace.value = res.trace;
      if (!res.ok) {
        notify(res.errorMessage || "画像提炼失败", true);
        return;
      }
      if (res.skippedReason === "already_running") {
        notify("后台正在提炼中，请稍候");
        return;
      }
      if (res.reflectedCount === 0) {
        notify("待提炼队列为空，暂无需要归纳的记录");
      } else {
        notify(
          `提炼完成（${res.model} · ${(res.latencyMs / 1000).toFixed(1)}s）：采纳 ${res.promotedCount} 条 · 待确认 ${res.observedCount} 条 · 滤噪 ${res.ignoredCount} 条`
        );
      }
    } finally {
      stopReflectTimer();
      reflecting.value = false;
      liveTrace.value = null;
    }
  }

  async function copyTraceForAi() {
    const t = activeTrace.value;
    if (!t) return;
    try {
      await navigator.clipboard.writeText(buildTraceReportMarkdown(t));
      notify("已复制完整思考过程与提示词，可直接发给 AI 优化");
    } catch {
      notify("写入剪贴板失败，请手动选中复制", true);
    }
  }

  /**
   * 归并主进程推送的后台提炼进度。
   * @returns 后台提炼已结束且并非本页手动触发时返回 true，调用方据此决定是否重新拉取总览。
   */
  function applyReflectProgress(trace: PersonaReflectionTrace): boolean {
    if (trace.status === "running") {
      backgroundReflecting.value = true;
      liveTrace.value = trace;
      return false;
    }
    backgroundReflecting.value = false;
    if (!reflecting.value) {
      liveTrace.value = null;
      return true;
    }
    return false;
  }

  return {
    isReflecting,
    liveTrace,
    traceOpen,
    traceTab,
    activeTrace,
    traceElapsedText,
    tracePhaseLabel,
    reflectingButtonLabel,
    stopReflectTimer,
    openLatestTracePrompt,
    triggerReflectNow,
    copyTraceForAi,
    applyReflectProgress
  };
}
