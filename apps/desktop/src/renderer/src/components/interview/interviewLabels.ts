/**
 * 「模拟面试」前端统一中文文案映射表：
 * 收敛分类、难度、掌握度、评估结论与四维评分名称，避免各子组件重复硬编码。
 */
import type {
  InterviewCategory,
  InterviewDifficulty,
  InterviewMasteryStatus
} from "@myvibe/core";

export const INTERVIEW_CATEGORY_LABELS: Record<InterviewCategory, string> = {
  engineering_boundary: "工程边界",
  ai_engineering: "AI 工程",
  fullstack_core: "全栈底座",
  observability_security: "排障安全",
  data_collection: "数据采集",
  nestjs: "NestJS",
  algo_handwrite: "算法手写",
  system_design: "系统设计"
};

export const INTERVIEW_DIFFICULTY_LABELS: Record<InterviewDifficulty, string> = {
  easy: "基础",
  medium: "进阶",
  hard: "高压"
};

export const INTERVIEW_STATUS_LABELS: Record<InterviewMasteryStatus, string> = {
  unseen: "未练",
  drilling: "练习中",
  needs_review: "待复盘",
  mastered: "已拿捏"
};

export const INTERVIEW_VERDICT_LABELS: Record<"pass" | "borderline" | "fail", string> = {
  pass: "通过",
  borderline: "待补强",
  fail: "未通过"
};

export const INTERVIEW_RUBRIC_ITEMS = [
  { key: "fundamentals", label: "底层原理", desc: "是否讲清内部机制，而非停留在调包或背词" },
  { key: "boundaries", label: "工程边界", desc: "面对大数据、高并发、断网与超时能否给出硬兜底" },
  { key: "tradeoffs", label: "权衡取舍", desc: "能否说清方案代价、替代选型与线上观测指标" },
  { key: "clarity", label: "表达清晰", desc: "是否先结论后拆解、逻辑闭环无废话" }
] as const;

export function formatTimerSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mm = Math.floor(safe / 60);
  const ss = safe % 60;
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

const REASONING_LEVEL_LABELS: Record<string, string> = {
  none: "关闭",
  off: "关闭",
  minimal: "极简",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最高"
};

export function formatReasoningLevelLabel(level: string): string {
  const key = String(level || "").trim().toLowerCase();
  return REASONING_LEVEL_LABELS[key] || level;
}
