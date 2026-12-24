/**
 * 开发者画像分层编译器（Persona 2.0）：
 * - 基于零环叶子模块 `workspaceDetect` 与任务意图词提取 L0 常驻宪章与 L1 动态路由指令
 * - 统一 `l0` / `contextual` / `full` 三种模式下的 `l0Count` 口径为实际装桶入选的常驻规则数
 */
import fs from "node:fs";
import { detectWorkspaceStack } from "../bricks/workspaceDetect.js";
import type {
  CompiledPersonaContext,
  PersonaDomainTag,
  PersonaProfileItem
} from "../schemas/index.js";
import { getPersonaConfig } from "./personaConfig.js";
import {
  MAX_CORE_PROFILE_BULLETS,
  computeProfileImportance,
  estimatePersonaTokens,
  getPersonaProfilePath,
  parseProfileEntries
} from "./personaStorage.js";

/** 根据任务描述识别动态画像域标签（零模型开销） */
export function detectIntentDomains(intent?: string): PersonaDomainTag[] {
  const s = String(intent || "").toLowerCase();
  if (!s.trim()) return [];
  const domains: PersonaDomainTag[] = [];
  if (
    /界面|页面|按钮|样式|弹窗|侧边栏|折叠|滚动条|图标|布局|灯箱|预览|截图|悬停|tooltip|css|vue|ui|ux|component|modal/i.test(
      s
    )
  ) {
    domains.push("ui");
  }
  if (/提交|推送|分支|合并|git|commit|push|merge|rebase|cherry-pick|changelog|\bpr\b/i.test(s)) {
    domains.push("git");
  }
  if (
    /测试|单测|走查|验收|夹具|脱敏|模拟密钥|实测|压测|跑分|对比测试|fixture|mock|assert|test|qa|e2e|benchmark/i.test(
      s
    )
  ) {
    domains.push("test");
  }
  if (/文档|简历|笔记|导出|word|excel|docx|pdf|xlsx|markdown|ppt/i.test(s)) {
    domains.push("docs");
  }
  if (
    /架构|解耦|模块|网关|数据库|迁移|协议|模型|大模型|多模态|提炼|选型|成本|计费|蜂群|schema|ipc|mcp|sqlite|security|llm|flash|glm|deepseek|openai|magpie|agent|swarm/i.test(
      s
    )
  ) {
    domains.push("arch");
  }
  if (/函数|类型|注释|重构|接口|脚本|代码|typescript|python|java|rust|golang|refactor/i.test(s)) {
    domains.push("code");
  }
  return domains;
}

/** 从提问意图识别技术栈关键字，避免通用环境或新项目初始化时漏掉 stack:* 规则 */
export function detectIntentStacks(intent?: string): string[] {
  const s = String(intent || "").toLowerCase();
  if (!s.trim()) return [];
  const hits: Array<[RegExp, string]> = [
    [/uni-?app|小程序|switchtab|tabbar/i, "uniapp"],
    [/\bvue\b|vue3|nuxt|element-plus/i, "vue"],
    [/\breact\b|nextjs|next\.js/i, "react"],
    [/electron/i, "electron"],
    [/typescript|\bts\b/i, "typescript"],
    [/\bpython\b|fastapi|sqlalchemy|flask/i, "python"],
    [/\bjava\b|springboot|spring boot/i, "java"],
    [/flutter|dart/i, "flutter"],
    [/\bpnpm\b/i, "pnpm"],
    [/sqlite|fts5/i, "sqlite"],
    [/tailwind/i, "tailwind"]
  ];
  const out: string[] = [];
  for (const [re, name] of hits) {
    if (re.test(s)) out.push(name);
  }
  return out;
}

function formatRuleDirective(item: PersonaProfileItem, includeScope = true): string {
  const scopePrefix = includeScope && item.scope && item.scope !== "global" ? `[${item.scope}] ` : "";
  const whenPart = item.when ? `【${item.when}】` : "";
  const dontPart = item.dont ? `（禁：${item.dont}）` : "";
  return `${scopePrefix}${whenPart}${item.rule}${dontPart}`;
}

function itemMatchesContext(
  item: PersonaProfileItem,
  stackSet: Set<string>,
  domainSet: Set<PersonaDomainTag>,
  intentLower: string
): boolean {
  const sc = (item.scope || "global").toLowerCase();
  if (sc.startsWith("stack:")) {
    const val = sc.slice(6).trim();
    if (stackSet.has(val)) return true;
  }
  if (sc.startsWith("domain:")) {
    const val = sc.slice(7).trim() as PersonaDomainTag;
    if (domainSet.has(val)) return true;
  }
  if (sc === "global" && (domainSet.size > 0 || intentLower.length >= 2)) {
    const combined = `${item.when || ""} ${item.rule} ${item.dont || ""}`.toLowerCase();
    const domKeywords: Record<PersonaDomainTag, RegExp> = {
      ui: /界面|按钮|悬停|微提示|弹窗|展开|吸顶|滚动条|灯箱|截图|目录|表单/,
      git: /git|commit|push|提交|推送|分支/,
      test: /测试|单测|实测|压测|密钥|mock|sk-|验证|浏览器|benchmark/,
      docs: /文档|简历|笔记|docx|pdf|xlsx|链接/,
      arch: /架构|网关|模型|大模型|flash|glm|成本|多模态|提炼|解耦|协议|配置|持久化|代理|proxy/,
      code: /注释|类型|代码|重构|模块/
    };
    for (const dom of domainSet) {
      if (domKeywords[dom].test(combined)) return true;
    }
  }
  return false;
}

/**
 * 按置顶、维度与命中重要度筛选并递增装桶 L0 常驻底线层，返回格式化分组行与入选规则 ID 集合。
 */
export function selectL0CharterBuckets(
  allEntries: PersonaProfileItem[],
  maxTokens = 360
): {
  headerLine: string;
  bucketLines: string[];
  l0Candidates: PersonaProfileItem[];
  keptIds: Set<string>;
  estimatedTokens: number;
} {
  const sortedAll = [...allEntries].sort(
    (a, b) => computeProfileImportance(b) - computeProfileImportance(a)
  );
  const eligible = sortedAll.filter((e) => e.pinned || !e.scope || e.scope === "global");
  const pinnedItems = eligible.filter((e) => e.pinned);
  const redLineItems = eligible.filter((e) => !e.pinned && e.dimension === "anti_patterns");
  const otherItems = eligible.filter((e) => !e.pinned && e.dimension !== "anti_patterns");
  const l0Candidates = [...pinnedItems, ...redLineItems, ...otherItems].slice(0, MAX_CORE_PROFILE_BULLETS);

  const headerLine = "[Developer Persona — Core Charter]";
  const bucketLines: string[] = [];
  const keptIds = new Set<string>();
  let usedTokens = estimatePersonaTokens(headerLine);

  const addBucket = (label: string, bucket: PersonaProfileItem[]) => {
    if (bucket.length === 0) return;
    const picked: string[] = [];
    const pickedItems: PersonaProfileItem[] = [];
    for (const item of bucket) {
      const directive = formatRuleDirective(item, true);
      const candidate = [...picked, directive];
      const candidateLine = `- ${label}: ${candidate.join(" | ")}`;
      const candidateTok = estimatePersonaTokens(candidateLine);
      if (usedTokens + candidateTok > maxTokens && (bucketLines.length > 0 || picked.length > 0)) {
        break;
      }
      picked.push(directive);
      pickedItems.push(item);
    }
    if (picked.length === 0) return;
    const finalLine = `- ${label}: ${picked.join(" | ")}`;
    bucketLines.push(finalLine);
    usedTokens += estimatePersonaTokens(finalLine);
    for (const item of pickedItems) {
      keptIds.add(item.id);
    }
  };

  addBucket(
    "NEVER (Hard Red Lines)",
    l0Candidates.filter((e) => e.dimension === "anti_patterns")
  );
  addBucket(
    "Communication & UX",
    l0Candidates.filter((e) => e.dimension === "communication")
  );
  addBucket(
    "Workflow & Stack",
    l0Candidates.filter((e) => e.dimension === "workflow" || e.dimension === "stack")
  );

  return {
    headerLine,
    bucketLines,
    l0Candidates,
    keptIds,
    estimatedTokens: usedTokens
  };
}

/**
 * 分层编译开发者画像上下文（Persona 2.0）：
 * - `l0`：全局常驻底线（按置顶 > 维度 > 命中重要度筛选 ≤ 12 条），反例红线置顶提升遵从率
 * - `contextual`：L0 核心 + 按 `cwd` 技术栈与 `intent` 任务域精准动态路由的 L1 规则 + L2 笔记指针
 * - `full`：全量视图（供界面诊断预览）
 */
export function compilePersonaPrompt(
  root: string,
  opts: {
    intent?: string;
    cwd?: string;
    mode?: "l0" | "contextual" | "full";
    maxTokens?: number;
  } = {}
): CompiledPersonaContext {
  const mode = opts.mode || "l0";
  const maxTokens = opts.maxTokens ?? (mode === "full" ? 1200 : mode === "contextual" ? 280 : 360);
  const empty: CompiledPersonaContext = {
    mode,
    promptBlock: "",
    estimatedTokens: 0,
    l0Count: 0,
    l1Count: 0,
    totalProfileCount: 0,
    matchedStacks: [],
    matchedDomains: [],
    linkedNotes: []
  };

  const cfg = getPersonaConfig(root);
  if (!cfg.enabled || cfg.mode === "off") return empty;

  const profilePath = getPersonaProfilePath(root);
  if (!fs.existsSync(profilePath)) return empty;

  const allEntries = parseProfileEntries(fs.readFileSync(profilePath, "utf8"));
  if (allEntries.length === 0) return empty;

  const matchedStacks = [...new Set([...detectWorkspaceStack(opts.cwd), ...detectIntentStacks(opts.intent)])];
  const stackSet = new Set(matchedStacks.map((s) => s.toLowerCase()));
  const matchedDomains = detectIntentDomains(opts.intent);
  const domainSet = new Set(matchedDomains);
  const intentLower = String(opts.intent || "").toLowerCase();

  const sortedAll = [...allEntries].sort(
    (a, b) => computeProfileImportance(b) - computeProfileImportance(a)
  );
  const l0Selection = selectL0CharterBuckets(allEntries, maxTokens);
  const l0Candidates = l0Selection.l0Candidates;
  const keptL0Count = l0Selection.keptIds.size;

  if (mode === "l0") {
    const lines: string[] = [l0Selection.headerLine, ...l0Selection.bucketLines];
    const hiddenFacetCount = Math.max(0, allEntries.length - keptL0Count);
    if (hiddenFacetCount > 0) {
      const hint = `- (Extended Facets: +${hiddenFacetCount} stack/domain rules auto-routed via recall_context(intent, cwd) or get_developer_persona)`;
      lines.push(hint);
    }

    const promptBlock = lines.length > 1 ? lines.join("\n") : "";
    const linkedNotes = [
      ...new Set(l0Candidates.map((e) => e.noteRef).filter((x): x is string => Boolean(x)))
    ];
    return {
      mode,
      promptBlock,
      estimatedTokens: estimatePersonaTokens(promptBlock),
      l0Count: keptL0Count,
      l1Count: 0,
      totalProfileCount: allEntries.length,
      matchedStacks,
      matchedDomains,
      linkedNotes
    };
  }

  const contextualRank = (e: PersonaProfileItem) => {
    const sc = (e.scope || "global").toLowerCase();
    let boost = 0;
    if (sc.startsWith("stack:") && stackSet.has(sc.slice(6).trim())) boost = 5000;
    else if (sc.startsWith("domain:") && domainSet.has(sc.slice(7).trim() as PersonaDomainTag)) boost = 3000;
    return boost + Math.min(Math.max(1, Number(e.hits || 1)), 20) * 10 + (e.dimension === "anti_patterns" ? 15 : 0);
  };

  const l1Matched =
    mode === "full"
      ? sortedAll
      : sortedAll
          .filter((e) => itemMatchesContext(e, stackSet, domainSet, intentLower))
          .sort((a, b) => contextualRank(b) - contextualRank(a));

  const lines: string[] = [
    mode === "full"
      ? "[Developer Persona — Full Compiled Context]"
      : "[Matched Persona Directives (stack/task routed)]"
  ];
  let usedTokens = estimatePersonaTokens(lines[0]);
  let l1Count = 0;
  const linkedNoteSet = new Set<string>();

  const targetList = l1Matched.length > 0 ? l1Matched : l0Candidates;
  for (const item of targetList) {
    const bullet = `- ${formatRuleDirective(item, true)}`;
    const tok = estimatePersonaTokens(bullet);
    if (usedTokens + tok > maxTokens && lines.length > 1) break;
    lines.push(bullet);
    usedTokens += tok;
    l1Count += 1;
    if (item.noteRef) linkedNoteSet.add(item.noteRef);
  }

  const linkedNotes = [...linkedNoteSet];
  if (linkedNotes.length > 0) {
    const noteLine = `- Linked Notes (call get_note if detailed spec needed): ${linkedNotes.join(", ")}`;
    if (usedTokens + estimatePersonaTokens(noteLine) <= maxTokens + 40) {
      lines.push(noteLine);
    }
  }

  const promptBlock = lines.length > 1 ? lines.join("\n") : "";
  return {
    mode,
    promptBlock,
    estimatedTokens: estimatePersonaTokens(promptBlock),
    l0Count: keptL0Count,
    l1Count,
    totalProfileCount: allEntries.length,
    matchedStacks,
    matchedDomains,
    linkedNotes
  };
}

/**
 * 编译紧凑型常驻开发者画像块（L0 底线层，严格控在 ~320 tokens 内），供 MCP Server instructions 注入。
 */
export function buildCompactPersonaPromptBlock(root: string): string {
  return compilePersonaPrompt(root, { mode: "l0" }).promptBlock;
}
