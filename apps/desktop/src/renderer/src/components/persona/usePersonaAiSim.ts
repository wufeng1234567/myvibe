/**
 * 「AI 视角」模拟预览组合式：持有模拟提问 / 目标项目，并编译 L0 常驻层与 L1 动态召回层预览。
 */
import type { CompiledPersonaContext } from "@myvibe/core";
import { ref } from "vue";
import { toIpcPlain } from "../../utils/ipcPlain.js";

export function usePersonaAiSim() {
  const simIntent = ref("写一个向下展开的可折叠日志分组列表，并写测试脱敏密钥且提交 Git");
  const simCwd = ref("");
  const l0Preview = ref<CompiledPersonaContext | null>(null);
  const l1Preview = ref<CompiledPersonaContext | null>(null);
  let simDebounceTimer: number | undefined;

  async function refreshAiSimPreview() {
    try {
      const [l0, l1] = await Promise.all([
        window.myvibe.compilePersonaPreview(toIpcPlain({ mode: "l0" })),
        window.myvibe.compilePersonaPreview(
          toIpcPlain({
            intent: simIntent.value,
            cwd: simCwd.value || undefined,
            mode: "contextual"
          })
        )
      ]);
      l0Preview.value = l0;
      l1Preview.value = l1;
    } catch {
      // 忽略预览编译异常
    }
  }

  /** 输入防抖 180ms 后重算预览 */
  function scheduleAiSimPreview() {
    if (simDebounceTimer) window.clearTimeout(simDebounceTimer);
    simDebounceTimer = window.setTimeout(() => {
      void refreshAiSimPreview();
    }, 180);
  }

  function disposeAiSim() {
    if (simDebounceTimer) window.clearTimeout(simDebounceTimer);
  }

  return { simIntent, simCwd, l0Preview, l1Preview, refreshAiSimPreview, scheduleAiSimPreview, disposeAiSim };
}
