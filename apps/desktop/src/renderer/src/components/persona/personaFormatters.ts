/**
 * 开发者画像（Persona）纯函数工具集：
 * - 标签格式化（维度 / 作用域 / 信号类型 / 网关错误码 / 来源 Agent / 时间）
 * - 规则表单草稿、预置选项与作用域解析
 * - 长期画像规则的搜索筛选、分组、作用域枚举
 * - 提炼追踪报告 Markdown 生成、已同步规则路径 → Agent 客户端 ID 的动态匹配
 *
 * 约束：本文件不得依赖 electron / vue / DOM 全局，仅允许 `import type`，
 * 以便被 NodeNext 的纯 Node 单元测试直接编译运行。
 */
import type {
  PersonaDimension,
  PersonaGatewayErrorCode,
  PersonaProfileItem,
  PersonaReflectionTrace,
  PersonaSignalKind
} from "@myvibe/core";

// ───────────────────────── 预置选项 ─────────────────────────

/** 新增 / 编辑规则表单的维度下拉选项 */
export const DIMENSION_OPTIONS: Array<{ value: PersonaDimension; label: string }> = [
  { value: "communication", label: "沟通与输出风格" },
  { value: "stack", label: "技术与工具栈" },
  { value: "workflow", label: "工作流与工程习惯" },
  { value: "anti_patterns", label: "高频雷区与禁忌" }
];

/** 新增 / 编辑规则表单的作用域预置项；`__custom__` 表示手输自定义作用域 */
export const SCOPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "global", label: "全局通用" },
  { value: "domain:ui", label: "界面交互 (ui)" },
  { value: "domain:git", label: "Git 流程 (git)" },
  { value: "domain:code", label: "编码规范 (code)" },
  { value: "domain:arch", label: "架构与模型 (arch)" },
  { value: "domain:test", label: "测试验收 (test)" },
  { value: "domain:docs", label: "文档撰写 (docs)" },
  { value: "stack:vue3", label: "技术栈 · vue3" },
  { value: "stack:pnpm", label: "技术栈 · pnpm" },
  { value: "stack:uniapp", label: "技术栈 · uniapp" },
  { value: "__custom__", label: "自定义作用域…" }
];

const PRESET_SCOPE_SET = new Set(
  SCOPE_OPTIONS.filter((o) => o.value !== "__custom__").map((o) => o.value)
);

/** 长期画像规则视图的分组顺序与标题 */
export const PROFILE_SECTION_DEFS: ReadonlyArray<{ key: PersonaDimension; label: string }> = [
  { key: "anti_patterns", label: "避坑雷区与硬性禁止" },
  { key: "communication", label: "沟通输出与交互审美" },
  { key: "workflow", label: "工程工作流与协作" },
  { key: "stack", label: "技术栈与工具链" }
];

const DIMENSION_LABEL_BY_KEY: Record<PersonaDimension, string> = {
  anti_patterns: "避坑雷区与硬性禁止",
  communication: "沟通输出与交互审美",
  workflow: "工程工作流与协作",
  stack: "技术栈与工具链"
};

// ───────────────────────── 规则表单草稿 ─────────────────────────

/** 规则表单草稿（新增 / 编辑共用） */
export interface RuleFormDraft {
  dimension: PersonaDimension;
  scopePreset: string;
  customScope: string;
  rule: string;
  when: string;
  dont: string;
  pinned: boolean;
}

/** 由已有规则（可选）生成表单草稿；非预置作用域自动落入「自定义」 */
export function createRuleDraft(seed?: Partial<PersonaProfileItem>): RuleFormDraft {
  const rawScope = (seed?.scope || "global").trim() || "global";
  const isPreset = PRESET_SCOPE_SET.has(rawScope);
  return {
    dimension: seed?.dimension || "workflow",
    scopePreset: isPreset ? rawScope : "__custom__",
    customScope: isPreset ? "" : rawScope,
    rule: seed?.rule || "",
    when: seed?.when || "",
    dont: seed?.dont || "",
    pinned: Boolean(seed?.pinned)
  };
}

/** 解析草稿最终作用域（自定义留空时回落 global） */
export function resolveDraftScope(draft: RuleFormDraft): string {
  if (draft.scopePreset !== "__custom__") return draft.scopePreset || "global";
  return draft.customScope.trim() || "global";
}

// ───────────────────────── 标签格式化 ─────────────────────────

/** 作用域 → 简短中文标签 */
export function formatScopeLabel(scope: string): string {
  const s = (scope || "global").trim();
  if (s === "global") return "全局";
  if (s.startsWith("domain:")) {
    const map: Record<string, string> = {
      ui: "域:界面交互",
      git: "域:Git流程",
      test: "域:测试验收",
      code: "域:编码规范",
      docs: "域:文档撰写",
      arch: "域:架构安全"
    };
    return map[s.slice(7)] || s;
  }
  return s;
}

export function formatDimension(dim: PersonaDimension): string {
  const map: Record<PersonaDimension, string> = {
    communication: "沟通输出",
    stack: "技术工具栈",
    workflow: "工程工作流",
    anti_patterns: "避坑雷区"
  };
  return map[dim] || dim;
}

export function formatSignalType(kind: PersonaSignalKind): string {
  const map: Record<PersonaSignalKind, string> = {
    correction: "显式纠偏",
    choice: "方案选型",
    workflow: "流程偏好",
    ui_taste: "审美偏好",
    edit_diff: "改稿差异",
    git_scan: "Git 导入",
    dialogue_turn: "对话流"
  };
  return map[kind] || kind;
}

export function formatGatewayErrorCode(code: PersonaGatewayErrorCode): string {
  const map: Record<PersonaGatewayErrorCode, string> = {
    NONE: "正常",
    CONNECTION_FAILED: "网关未连接/超时",
    AUTH_INVALID: "API Key 鉴权失败",
    QUOTA_EXCEEDED: "模型额度不足/限流",
    MODEL_UNAVAILABLE: "模型离线/不可用",
    PARSE_ERROR: "提炼结果格式解析失败",
    UNKNOWN_ERROR: "未知错误"
  };
  return map[code] || code;
}

export function formatSourceAgent(agent?: string): string {
  const key = (agent || "").trim().toLowerCase();
  const map: Record<string, string> = {
    "deepseek-harness": "DSH",
    "claude-code": "Claude",
    workbuddy: "WorkBuddy",
    antigravity: "Antigravity"
  };
  return map[key] || agent || "";
}

/** ISO 时间 → HH:mm:ss（非法输入返回空串） */
export function formatTraceTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** 提炼追踪阶段 → 状态胶囊文案 */
export function formatTracePhaseLabel(
  t: Pick<PersonaReflectionTrace, "status" | "phase"> | null
): string {
  if (!t) return "";
  if (t.status === "failed" || t.phase === "error") return "提炼异常";
  if (t.status === "succeeded" || t.phase === "done") return "提炼完成";
  const map: Record<string, string> = {
    preparing: "准备上下文中…",
    thinking: "正在思考思维链…",
    generating: "正在生成 JSON…",
    applying: "正在写入画像…"
  };
  return map[t.phase] || "提炼中…";
}

// ───────────────────────── 规则筛选 / 分组 ─────────────────────────

/** 规则所属作用域（空值归一为 global） */
function itemScopeOf(item: PersonaProfileItem): string {
  return (item.scope || "global").trim() || "global";
}

/** 枚举当前画像中出现过的作用域（global 置顶，其余按字典序） */
export function listRuleScopes(
  items: readonly PersonaProfileItem[]
): Array<{ value: string; label: string }> {
  const scopeSet = new Set<string>();
  for (const item of items) scopeSet.add(itemScopeOf(item));
  return [...scopeSet]
    .sort((a, b) => {
      if (a === "global") return -1;
      if (b === "global") return 1;
      return a.localeCompare(b);
    })
    .map((val) => ({ value: val, label: formatScopeLabel(val) }));
}

/** 按关键词（空白分词 AND 匹配）/ 作用域 / 仅常驻 筛选规则 */
export function filterProfileItems(
  items: readonly PersonaProfileItem[],
  filter: { query: string; scope: string; onlyPinned: boolean }
): PersonaProfileItem[] {
  const terms = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (filter.onlyPinned && !item.pinned) return false;
    const itemScope = itemScopeOf(item);
    if (filter.scope && itemScope !== filter.scope) return false;
    if (terms.length === 0) return true;
    const hay = [
      item.rule,
      item.when || "",
      item.dont || "",
      itemScope,
      formatScopeLabel(itemScope),
      item.noteRef || "",
      DIMENSION_LABEL_BY_KEY[item.dimension] || "",
      item.pinned ? "置顶 常驻 pinned" : item.inL0 ? "常驻 l0" : ""
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => hay.includes(term));
  });
}

/** 按维度分组并排序（置顶优先，其次命中次数降序），过滤空分组 */
export function groupProfileSections(
  items: readonly PersonaProfileItem[]
): Array<{ key: PersonaDimension; label: string; items: PersonaProfileItem[] }> {
  return PROFILE_SECTION_DEFS.map((d) => ({
    ...d,
    items: items
      .filter((i) => i.dimension === d.key)
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.hits || 1) - (a.hits || 1))
  })).filter((s) => s.items.length > 0);
}

// ───────────────────────── 追踪报告 ─────────────────────────

/** 生成「复制给 AI 优化」使用的完整提炼追踪 Markdown 报告 */
export function buildTraceReportMarkdown(t: PersonaReflectionTrace): string {
  return [
    `# 画像提炼追踪报告`,
    `- 模型：${t.model || "默认"}${t.reasoningEffort ? ` (${t.reasoningEffort})` : ""}`,
    `- 耗时：${(t.latencyMs / 1000).toFixed(2)}s · 状态：${t.status}`,
    "",
    "## System Prompt",
    "```text",
    t.systemPrompt,
    "```",
    "",
    "## User Prompt（输入对话与已有画像）",
    "```text",
    t.userPrompt || "(空)",
    "```",
    "",
    "## 模型思考过程（思维链）",
    "```text",
    t.reasoningContent || "(未返回独立思维链)",
    "```",
    "",
    "## 模型正式输出",
    "```json",
    t.rawOutput || "(无)",
    "```"
  ].join("\n");
}

// ───────────────────────── 已同步规则 → Agent 客户端 ─────────────────────────

/** 与 AgentGlobalRuleEntry 结构兼容的最小形状（避免对运行时模块的耦合） */
export interface AgentEntryLike {
  id: string;
  filePath?: string;
  clientDir?: string;
  syncedRuleFiles?: ReadonlyArray<{ path: string }>;
}

function normalizePath(p: string): string {
  return (p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/**
 * 依据已加载的 Agent 规则条目，动态反查已同步规则文件所属的 Agent 客户端 ID：
 * 1) 与条目 filePath 或其 syncedRuleFiles 路径完全一致
 * 2) 位于条目 clientDir 之下（取最长前缀）
 * 3) 兜底：路径中包含 clientDir 末级目录名（如 `/.gemini/`）
 * 无法匹配时返回 undefined（调用方仅切换到 Agent 规则页）。
 */
export function resolveAgentIdForSyncedPath(
  syncedPath: string,
  entries: readonly AgentEntryLike[]
): string | undefined {
  const target = normalizePath(syncedPath);
  if (!target) return undefined;

  for (const e of entries) {
    if (normalizePath(e.filePath || "") === target) return e.id;
    if ((e.syncedRuleFiles || []).some((f) => normalizePath(f.path) === target)) return e.id;
  }

  let best: { id: string; len: number } | undefined;
  for (const e of entries) {
    const dir = normalizePath(e.clientDir || "");
    if (dir && target.startsWith(`${dir}/`) && (!best || dir.length > best.len)) {
      best = { id: e.id, len: dir.length };
    }
  }
  if (best) return best.id;

  for (const e of entries) {
    const leaf = normalizePath(e.clientDir || "")
      .split("/")
      .pop();
    if (leaf && leaf.startsWith(".") && target.includes(`/${leaf}/`)) return e.id;
  }
  return undefined;
}
