/**
 * 练习台与练手台报错复制格式化 & 拖拽拉伸尺寸计算纯函数模块：
 * - 单行与全部报错聚合复制（严格保持隐藏用例脱敏边界）
 * - 底部判题抽屉高度与右侧练手台输出栏宽度钳制
 */
import type {
  PracticeDiagnostic,
  PracticeJudgeResult,
  PracticeScratchpadResult
} from "@myvibe/core";

/** 格式化单条诊断信息为可复制标准行 */
export function formatDiagnosticLine(diag: PracticeDiagnostic, sourceLabel: string): string {
  return `[L${diag.line}:${diag.column}] [${sourceLabel}] ${diag.message}`;
}

function formatCaseValue(val: unknown): string {
  if (typeof val === "string") return val;
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

/** 聚合刷题判题面板全部报错（编译/规范报错、失败用例、标准错误输出），无报错返回空串 */
export function formatAllJudgeErrors(
  result: PracticeJudgeResult,
  sourceLabelFn: (d: PracticeDiagnostic) => string
): string {
  const lines: string[] = [];
  for (const diag of result.diagnostics) {
    lines.push(formatDiagnosticLine(diag, sourceLabelFn(diag)));
  }

  const caseErrors = new Set<string>();
  const failedCaseLines: string[] = [];
  for (const c of result.caseResults) {
    if (c.passed) continue;
    if (c.errorMessage) caseErrors.add(c.errorMessage);
    if (c.hidden) {
      failedCaseLines.push(`[隐藏边界用例] ${c.errorMessage || "未通过"}`);
      continue;
    }
    const parts: string[] = [];
    if (c.expected !== undefined) parts.push(`期望: ${formatCaseValue(c.expected)}`);
    if (c.actual !== undefined) parts.push(`实际: ${formatCaseValue(c.actual)}`);
    if (c.errorMessage) parts.push(`错误: ${c.errorMessage}`);
    const detail = parts.length > 0 ? parts.join(" | ") : "未通过";
    failedCaseLines.push(`[${c.name}] ${detail}`);
  }

  if (result.errorMessage && result.diagnostics.length === 0 && !caseErrors.has(result.errorMessage)) {
    lines.push(result.errorMessage);
  }
  if (failedCaseLines.length > 0) {
    lines.push(...failedCaseLines);
  }
  if (result.stderr && result.stderr.trim()) {
    lines.push(`[stderr]\n${result.stderr.trim()}`);
  }

  return lines.join("\n").trim();
}

/** 聚合自由练手台运行报错，无报错返回空串 */
export function formatAllScratchpadErrors(
  result: PracticeScratchpadResult,
  sourceLabelFn: (d: PracticeDiagnostic) => string
): string {
  const lines: string[] = [];
  for (const diag of result.diagnostics) {
    lines.push(formatDiagnosticLine(diag, sourceLabelFn(diag)));
  }
  const extraErr = (result.stderr || "").trim() || (result.diagnostics.length === 0 ? (result.errorMessage || "").trim() : "");
  if (extraErr) {
    lines.push(extraErr);
  }
  return lines.join("\n").trim();
}

/** 钳制底部判题报错框高度：向上拖 deltaY<0 增大高度 */
export function clampJudgeDrawerHeight(
  startHeight: number,
  deltaY: number,
  containerHeight: number,
  minHeight = 110,
  minEditorHeight = 140
): number {
  const maxAllowed = Math.max(minHeight, Math.round(containerHeight - minEditorHeight));
  const raw = Math.round(startHeight - deltaY);
  return Math.max(minHeight, Math.min(maxAllowed, raw));
}

/** 钳制右侧练手台输出栏宽度：向左拖 deltaX<0 增大宽度 */
export function clampScratchpadOutputWidth(
  startWidth: number,
  deltaX: number,
  containerWidth: number,
  minWidth = 220,
  minEditorWidth = 260
): number {
  const maxAllowed = Math.max(minWidth, Math.round(containerWidth - minEditorWidth));
  const raw = Math.round(startWidth - deltaX);
  return Math.max(minWidth, Math.min(maxAllowed, raw));
}

/** 通用剪贴板写入（优先异步 Clipboard API，失败自动降级隐藏 textarea） */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 非安全上下文或桌面焦点异常时回退 execCommand
  }
  if (typeof document === "undefined") return false;
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "true");
    el.style.position = "fixed";
    el.style.left = "-9999px";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
