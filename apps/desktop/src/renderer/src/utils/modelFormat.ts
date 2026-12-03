import type { AiGatewayConfig, GatewayModelInfo } from "@myvibe/core";

export const GLOBAL_REASONING_LEVELS = ["none", "low", "medium", "high", "xhigh", "max"] as const;

const REASONING_LEVEL_LABELS: Record<string, string> = {
  none: "关闭 (none)",
  minimal: "极低 (minimal)",
  low: "低 (low)",
  medium: "中 (medium)",
  high: "高 (high)",
  xhigh: "超高 (xhigh)",
  max: "拉满 (max)"
};

const REASONING_LEVEL_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

/** 将内部推理挡位格式化为直观中文标签 */
export function formatReasoningLevel(lv: string): string {
  return REASONING_LEVEL_LABELS[lv] || lv;
}

/** 按全局默认强度就近匹配模型支持的挡位 */
export function resolveClosestReasoningLevel(
  desired: string | undefined,
  supported: string[]
): string {
  if (!desired || supported.length === 0) return "";
  if (supported.includes(desired)) return desired;
  const targetIdx = REASONING_LEVEL_ORDER.indexOf(desired.toLowerCase());
  if (targetIdx < 0) return supported[0];

  let best = supported[0];
  let bestDist = Infinity;
  for (const lv of supported) {
    const idx = REASONING_LEVEL_ORDER.indexOf(lv.toLowerCase());
    const dist = idx < 0 ? REASONING_LEVEL_ORDER.length : Math.abs(idx - targetIdx);
    if (dist < bestDist) {
      bestDist = dist;
      best = lv;
    }
  }
  return best;
}

/** 解析当前模型实际生效的推理强度：单模型配置优先，否则回退至全局强度就近匹配 */
export function resolveEffectiveModelEffort(
  model: GatewayModelInfo | null | undefined,
  cfg: AiGatewayConfig | null | undefined
): string {
  if (!model || model.reasoningLevels.length === 0) return "";
  const perModel = cfg?.modelReasoningEfforts?.[model.id];
  if (perModel && model.reasoningLevels.includes(perModel)) {
    return perModel;
  }
  return resolveClosestReasoningLevel(cfg?.defaultReasoningEffort || "high", model.reasoningLevels);
}

/** 生成简洁模型名称：同显示名仅 1 个时省略渠道后缀 */
export function formatModelShortLabel(m: GatewayModelInfo, allModels: GatewayModelInfo[]): string {
  const target = m.displayName.toLowerCase();
  const dupCount = allModels.filter((item) => item.displayName.toLowerCase() === target).length;
  return dupCount > 1 ? `${m.displayName} (${m.providerGroup})` : m.displayName;
}

export function findModelShortName(
  modelId: string | undefined,
  allModels: GatewayModelInfo[]
): string {
  if (!modelId) return "未设置";
  const found = allModels.find((m) => m.id === modelId);
  if (found) return formatModelShortLabel(found, allModels);
  return modelId.split("/").pop() || modelId;
}
