/**
 * 随手记智能整理（Stage 4）纯前端辅助模块：
 * - Flash 档低成本模型判定、排序与持久选型（严禁未显式指定时静默落入 glm-5.4 / pro / opus / ultra）
 * - 流式阶段文案与步进映射、标签解析与四层笔记专题标签格式化
 */
import type {
  GatewayCatalogResult,
  GatewayModelInfo,
  NoteTopic,
  QuickNoteOrganizePhase
} from "@myvibe/core";

export const QUICK_NOTE_ORGANIZE_PHASE_TEXT: Record<QuickNoteOrganizePhase, string> = {
  reading: "正在读取待整理速记...",
  thinking: "模型思考分类中...",
  generating: "流式提炼结构化方案...",
  parsing: "正在整理预览草案...",
  done: "预览方案已生成",
  error: "整理失败"
};

const TOPIC_LABELS: Record<NoteTopic, string> = {
  prefs: "prefs · 偏好规范",
  pitfalls: "pitfalls · 避坑排错",
  patterns: "patterns · 设计方案",
  refs: "refs · 参考资料"
};

/** 判定是否为高性价比 Flash / Lite / Mini 档模型 */
export function isFlashTierModel(m: Pick<GatewayModelInfo, "id" | "displayName">): boolean {
  const hay = `${m.id} ${m.displayName}`.toLowerCase();
  if (/glm-5\.4|\b(pro|opus|ultra)\b/.test(hay) && !hay.includes("flash")) return false;
  return /flash|\blite\b|\bmini\b/.test(hay);
}

/** 判定是否为高价旗舰模型，禁止在未显式指定时静默自动选中 */
export function isHighCostModel(m: Pick<GatewayModelInfo, "id" | "displayName">): boolean {
  const hay = `${m.id} ${m.displayName}`.toLowerCase();
  return /glm-5\.4|\b(pro|opus|ultra)\b/.test(hay) && !hay.includes("flash");
}

/** 将 Flash 档模型前置排列，其余保持原序 */
export function sortQuickNoteModels(models: GatewayModelInfo[]): GatewayModelInfo[] {
  const flash: GatewayModelInfo[] = [];
  const other: GatewayModelInfo[] = [];
  for (const m of models) {
    if (isFlashTierModel(m)) flash.push(m);
    else other.push(m);
  }
  return [...flash, ...other];
}

/**
 * 解析随手记整理默认模型：
 * 显式持久配置有效则保留（如网关尚未就绪也允许保留以防回弹）；否则自动优选 DeepSeek/Flash 档，绝不静默选高价模型。
 */
export function pickQuickNoteOrganizeModel(
  persisted: string,
  catalog: GatewayCatalogResult
): string {
  const clean = persisted.trim();
  if (clean && (!catalog.ok || catalog.models.some((m) => m.id === clean))) {
    return clean;
  }
  if (catalog.ok && catalog.models.length > 0) {
    const flash = catalog.models.filter(isFlashTierModel);
    const bestFlash = flash.find((m) => m.id.toLowerCase().includes("deepseek")) ?? flash[0];
    if (bestFlash) return bestFlash.id;
    const safeModel = catalog.models.find((m) => !isHighCostModel(m));
    if (safeModel) return safeModel.id;
  }
  return "";
}

/** 构建四步流式提炼步进条 */
export function buildOrganizeStepper(
  currentPhase: QuickNoteOrganizePhase | null,
  lastWorkingPhase: QuickNoteOrganizePhase
): Array<{ key: string; label: string; cls: string }> {
  const phase = currentPhase === "error" ? lastWorkingPhase : currentPhase;
  const failed = currentPhase === "error";
  const orderMap: Record<string, number> = {
    reading: 0,
    thinking: 1,
    generating: 1,
    parsing: 2,
    done: 3
  };
  const curIdx = phase ? (orderMap[phase] ?? 0) : 0;

  const resolveCls = (idx: number): string => {
    if (failed && idx === curIdx) return "is-error";
    if (phase === "done") return "is-done";
    if (idx === curIdx) return "is-active";
    if (idx < curIdx) return "is-done";
    return "";
  };

  return [
    { key: "reading", label: "读取速记", cls: resolveCls(0) },
    { key: "generating", label: "流式提炼", cls: resolveCls(1) },
    { key: "parsing", label: "结构预览", cls: resolveCls(2) }
  ];
}

/** 解析空格或中英文逗号分隔的标签文本并去重 */
export function parseTagsInput(raw: string): string[] {
  return [
    ...new Set(
      String(raw || "")
        .split(/[\s,，]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  ];
}

export function formatTopicLabel(topic: NoteTopic): string {
  return TOPIC_LABELS[topic] || topic;
}
