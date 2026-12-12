/**
 * 「古法编程」AI 文档出题弹窗纯辅助函数：
 * - Flash 档低成本模型识别、排序与自动回退选型（严禁静默选中 glm-5.4 / pro / opus / ultra）
 * - 流式出题阶段文案与五步进度条状态映射、Vault 路径徽标提炼
 */
import type {
  GatewayCatalogResult,
  GatewayModelInfo,
  GeneratePracticePhase,
  VaultAsset
} from "@myvibe/core";

export const PRACTICE_GEN_PHASE_TEXT: Record<GeneratePracticePhase, string> = {
  reading_docs: "正在读取并裁剪参考资料...",
  thinking: "模型深度思考中...",
  generating: "流式输出题目与测试用例...",
  verifying: "正在运行严格 TS 与沙箱验题...",
  repairing: "按验题反馈自动修复...",
  saving: "正在写入本地题库...",
  done: "出题验题完成",
  error: "出题失败"
};

/** 判定是否为轻量低成本 Flash/Lite/Mini 档模型 */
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

/** 将 Flash 档模型前置排列，其余模型保持目录原有顺序 */
export function sortPracticeGenModels(models: GatewayModelInfo[]): GatewayModelInfo[] {
  const flash: GatewayModelInfo[] = [];
  const other: GatewayModelInfo[] = [];
  for (const m of models) {
    if (isFlashTierModel(m)) flash.push(m);
    else other.push(m);
  }
  return [...flash, ...other];
}

/** 解析初始默认出题模型：优先保留已持久化有效配置，否则优选 DeepSeek/Flash 档，绝不静默选高价模型 */
export function pickPracticeGenModel(persisted: string, catalog: GatewayCatalogResult): string {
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

/** 计算五步出题流水线步进状态（仅实际进入修复阶段才高亮「自动修复」） */
export function buildPracticeGenStepper(
  currentPhase: GeneratePracticePhase | null,
  lastWorkingPhase: GeneratePracticePhase,
  enteredRepair: boolean
): Array<{ key: string; label: string; cls: string }> {
  const phase = currentPhase === "error" ? lastWorkingPhase : currentPhase;
  const failed = currentPhase === "error";
  const orderMap: Record<string, number> = {
    reading_docs: 0, thinking: 1, generating: 1, verifying: 2, repairing: 3, saving: 4, done: 5
  };
  const curIdx = phase ? (orderMap[phase] ?? 0) : 0;

  const resolveCls = (idx: number, isRepair = false): string => {
    if (isRepair && !enteredRepair) return "is-skipped";
    if (failed && idx === curIdx) return "is-error";
    if (phase === "done") return "is-done";
    if (idx === curIdx) return "is-active";
    if (idx < curIdx || (isRepair && enteredRepair)) return "is-done";
    return "";
  };

  return [
    { key: "reading", label: "读取文档", cls: resolveCls(0) },
    { key: "gen", label: "思考生成", cls: resolveCls(1) },
    { key: "verify", label: "沙箱验题", cls: resolveCls(2) },
    { key: "repair", label: "自动修复", cls: resolveCls(3, true) },
    { key: "save", label: "写入题库", cls: resolveCls(4) }
  ];
}

export function vaultSourceShortName(title: string): string {
  const idx = title.lastIndexOf("/");
  return idx >= 0 ? title.slice(idx + 1) : title;
}

export function vaultSourceFolderBadge(asset: Pick<VaultAsset, "title" | "sourceMode">): string {
  const idx = asset.title.lastIndexOf("/");
  if (idx > 0) return asset.title.slice(0, idx);
  return asset.sourceMode === "managed" ? "托管" : "链接";
}
