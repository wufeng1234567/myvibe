/**
 * 睡眠反刍（Persona Reflection）系统提示词、结构化 Zod 校验、容错 JSON 提取与同义规则相似度归并子模块：
 * - 统一收敛 `extractJsonObject` 供反刍引擎与多模态解析共用
 * - `sanitizeReflectedRuleText` 自动折叠换行符、对齐 120 字上限并自动配平反引号，杜绝腰斩反引号破坏 `PROFILE.md`
 */
import crypto from "node:crypto";
import { z } from "zod";
import type {
  PersonaCandidateItem,
  PersonaDimension,
  PersonaObservationItem,
  PersonaProfileItem
} from "../schemas/index.js";
import type { SessionDialogueBatch } from "./dialogueStreamStore.js";

export const ReflectionItemSchema = z.object({
  action: z.enum(["IGNORE", "OBSERVE", "PROMOTE_CORE", "SUPERSEDE"]),
  dimension: z.enum(["communication", "stack", "workflow", "anti_patterns"]),
  scope: z.string().min(1).max(60).default("global"),
  when: z.string().max(40).optional(),
  rule: z.string().max(120).default(""),
  dont: z.string().max(40).optional(),
  noteRef: z.string().max(80).optional(),
  supersedesRule: z.string().max(120).optional(),
  reason: z.string().max(200).optional()
});

export const ReflectionResponseSchema = z.object({
  decisions: z.array(ReflectionItemSchema).default([])
});

export const REFLECTION_SYSTEM_PROMPT = `你是「拾叶 · 开发者习惯反刍引擎 2.0」。你的唯一职责是从持续对话问答流（含可选界面截图）与研发观察切片中去噪、归纳可长期复用的开发者偏好，并严格输出纯 JSON。

四维严格边界（严禁串类）：
- communication：沟通输出与极简交互审美（如按钮命名直白去黑话、用极简悬停微提示替代大段常驻说明、多图灯箱带左右切换等跨项目 UI/文案原则）。
- stack：**仅限**编程语言、框架、包管理器、构建与测试工具选型；严禁把 UI 样式调整放进 stack。
- workflow：Git 提交/分支规范、构建单测门禁、模块拆分、项目自动发现、配置持久化等工程纪律。
- anti_patterns：用户明确排斥或禁止的高频雷区（如禁止冗余说明文字、禁止配置回弹默认值、禁止混杂大提交、禁止直接弹空文件夹上传窗）。

硬性过滤与去重规则：
1. 必须将一次性指令（如"ok开始吧"）、特定页面局部微调（如"把这两个按钮 icon 放大居中"）、特定 Bug 修复（如"第 2 轮提问报错"）或业务接口细节判为 "IGNORE"，绝不牵强泛化写入画像。
2. 仅当用户表达出可跨项目复用的审美品味、架构红线或长期交互原则时才提炼为可执行规则：
   - rule：简练中文祈使句或禁止句（≤ 36 字）。
   - when（可选，≤ 18 字）：触发情境（如"向下展开多组列表时"）。
   - dont（可选，≤ 18 字）：显式禁止反例（如"禁 git add -A"）。
   - noteRef（可选）：若与已有深度偏好笔记对应，可填笔记 id（如 "prefs/low-cognitive-ui-and-file-ux"），避免重复拆碎。
3. [AI 回复背景] 仅作理解用户“指代什么”的上下文，**严禁把 AI 自己的措辞或方案细节当成用户习惯**；[上文锚点] 已处理过，请勿重复提取。
4. **防同义重复（关键）**：若新发现的习惯与「当前已有核心画像」或「观察候选池」中某条核心意思一致，**必须原样照抄那条已有规则的 rule 原文**（切勿换同义词改写），以便准确累加命中计数或触发晋升。
5. 已存在于「当前已有核心画像 (PROFILE.md)」的规则若在对话中再次被强调，可原样返回以累加命中权重；若新习惯明确推翻替换旧规则，使用 "SUPERSEDE" 并填 supersedesRule。
6. scope 精准标注：全局通用填 "global"；技术栈专用填 "stack:<tech>"（如 "stack:vue" / "stack:uniapp" / "stack:pnpm"）；专项能力填 "domain:<ui|git|test|code|docs|arch>"。
7. 动作定义：
   - "IGNORE"：临时指令、局部修补、普通功能需求或具体 Bug 排查。
   - "OBSERVE"：新出现的可复用习惯线索，写入待确认候选（如已有同义候选则照抄其 rule 原文）。
   - "PROMOTE_CORE"：已与观察候选重复印证，或用户明确表态“以后/统一/不要/必须/最讨厌”的强长期原则。
   - "SUPERSEDE"：用新规则替代旧规则，在 supersedesRule 写出被替代旧规则关键词。

严禁输出 Markdown 说明文字或代码块以外的多余废话，只返回严格匹配以下结构的 JSON：
{
  "decisions": [
    {
      "action": "OBSERVE",
      "dimension": "communication|stack|workflow|anti_patterns",
      "scope": "global",
      "when": "",
      "rule": "简练可执行偏好语句",
      "dont": "",
      "noteRef": "",
      "supersedesRule": "",
      "reason": "一句话判断依据"
    }
  ]
}`;

/** 按花括号配平扫描文本中的顶层 `{...}` 候选（忽略字符串字面量内的括号与 `\"`、`\\` 转义） */
function findBalancedJsonObjectCandidates(text: string): string[] {
  const found: string[] = [];
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const start = text.indexOf("{", searchFrom);
    if (start < 0) break;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end >= 0) {
      found.push(text.slice(start, end + 1));
      searchFrom = end + 1;
    } else {
      // 未闭合的 `{` 视为散文噪声，后移起点继续扫描
      searchFrom = start + 1;
    }
  }
  return found;
}

function isPlainJsonObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

/** 从大模型返回文本（含 think 思考块、```json 围栏或前后散文）中安全提取 JSON 对象 */
export function extractJsonObject(rawText: string, errorMessage = "结构化反刍格式解析失败"): unknown {
  // 先剥离思考块，避免其中的 `{` / `}` 干扰 JSON 提取
  const withoutThink = String(rawText || "").replace(/[<]think[\s\S]*?<\/think>/gi, "").trim();

  // 最优先直接解析整段原文：避免 JSON 字段值里嵌套的 Markdown 代码围栏反客为主
  try {
    const direct = JSON.parse(withoutThink);
    if (isPlainJsonObject(direct)) return direct;
  } catch {
    /* 非纯 JSON 时继续从围栏与平衡花括号中提取 */
  }

  const fencedBlocks: string[] = [];
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRe.exec(withoutThink)) !== null) {
    const body = fenceMatch[1]?.trim();
    if (body) fencedBlocks.push(body);
  }

  // 围栏从后向前尝试，最后再回退整段文本的平衡花括号扫描（仅接受纯 JSON 对象）
  for (const candidate of [...fencedBlocks.reverse(), withoutThink]) {
    try {
      const parsed = JSON.parse(candidate);
      if (isPlainJsonObject(parsed)) return parsed;
    } catch {
      /* 继续尝试平衡花括号候选 */
    }
    const blocks = findBalancedJsonObjectCandidates(candidate);
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      try {
        const parsed = JSON.parse(blocks[i]);
        if (isPlainJsonObject(parsed)) return parsed;
      } catch {
        /* 尝试下一个候选对象 */
      }
    }
  }
  throw new Error(errorMessage);
}

/**
 * 规范化提炼出的单行规则文本：
 * 折叠所有换行/空白为单空格、对齐 Schema 120 字上限，并自动闭合或剥离截断遗留的未配平反引号。
 */
export function sanitizeReflectedRuleText(raw: string, maxChars = 120): string {
  let text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (text.length > maxChars) {
    text = text.slice(0, maxChars).trim();
  }
  let backtickCount = 0;
  for (const ch of text) {
    if (ch === "`") backtickCount += 1;
  }
  if (backtickCount % 2 === 1) {
    text = text.endsWith("`") ? text.slice(0, -1).trim() : `${text}\``;
  }
  return text;
}

function buildCharBigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i += 1) {
    out.add(s.slice(i, i + 2));
  }
  return out;
}

function buildCharSet(s: string): Set<string> {
  return new Set([...s]);
}

function diceScore(a: Set<string>, b: Set<string>): number {
  let overlap = 0;
  for (const item of a) {
    if (b.has(item)) overlap += 1;
  }
  return (2 * overlap) / Math.max(1, a.size + b.size);
}

export function isSameRule(a: string, b: string): boolean {
  const norm = (s: string) =>
    s.toLowerCase().replace(/[\s`'".,，。；;：:！!？?、()（）【】[\]｜|]/g, "");
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;

  if (na.length < 6 || nb.length < 6) return false;
  const bigramDice = diceScore(buildCharBigrams(na), buildCharBigrams(nb));
  if (bigramDice >= 0.55) return true;
  const unigramDice = diceScore(buildCharSet(na), buildCharSet(nb));
  return unigramDice >= 0.65 && bigramDice >= 0.32;
}

export function makeCandidateId(dimension: PersonaDimension, rule: string): string {
  return `obs-${crypto.createHash("sha1").update(`${dimension}:${rule}`).digest("hex").slice(0, 8)}`;
}

/** 组装送入反刍模型的结构化 User Prompt（含已有核心画像、候选池、L2 偏好笔记索引、会话滑窗与行为切片） */
export function buildReflectionUserPrompt(params: {
  initialProfileEntries: PersonaProfileItem[];
  initialObsCandidates: PersonaCandidateItem[];
  prefNotesIndex: Array<{ id: string; title: string }>;
  selectedDialogueBatches: SessionDialogueBatch[];
  processedTurnCount: number;
  inboxBatch: PersonaObservationItem[];
}): string {
  const {
    initialProfileEntries,
    initialObsCandidates,
    prefNotesIndex,
    selectedDialogueBatches,
    processedTurnCount,
    inboxBatch
  } = params;

  const promptSections: string[] = [
    "## 当前已有核心画像 (PROFILE.md)",
    initialProfileEntries.length > 0
      ? initialProfileEntries
          .map(
            (p) =>
              `- [${p.dimension}|${p.scope}] ${p.when ? `【${p.when}】` : ""}${p.rule}${p.dont ? `（禁：${p.dont}）` : ""} (hits=${p.hits})`
          )
          .join("\n")
      : "(暂无)",
    "",
    "## 当前已有观察候选池 (OBSERVATIONS.md)",
    initialObsCandidates.length > 0
      ? initialObsCandidates.map((c) => `- [${c.dimension}|${c.scope}] ${c.rule} (hits=${c.hits})`).join("\n")
      : "(暂无)"
  ];

  if (prefNotesIndex.length > 0) {
    promptSections.push(
      "",
      "## 已有深度偏好笔记索引 (L2 noteRef 可关联)",
      ...prefNotesIndex.map((n) => `- ${n.id}: ${n.title}`)
    );
  }

  if (selectedDialogueBatches.length > 0) {
    promptSections.push("", `## 持续对话问答流 (共 ${processedTurnCount} 轮新增)`);
    for (const sb of selectedDialogueBatches) {
      const stackLabel = sb.pendingTurns[0]?.workspaceStack.join("/") || "none";
      promptSections.push(`### 会话 ${sb.sessionId} (stack=${stackLabel})`);
      if (sb.overlapTurns.length > 0) {
        promptSections.push("[上文锚点 · 已处理过，仅辅助理解指代，请勿重复提取]");
        for (const ot of sb.overlapTurns) {
          promptSections.push(`- 历史提问 Q: ${ot.userQuery}`);
          if (ot.assistantSummary) {
            promptSections.push(`  [AI 回复背景]: ${ot.assistantSummary}`);
          }
        }
      }
      promptSections.push("[新增待提炼轮次]");
      for (let i = 0; i < sb.pendingTurns.length; i += 1) {
        const pt = sb.pendingTurns[i];
        const attachCount = pt.attachments?.length || 0;
        const attachTag =
          attachCount > 0
            ? ` (附带 ${attachCount} 张界面截图)`
            : pt.hasAttachment
              ? " (附带截图)"
              : "";
        promptSections.push(`${i + 1}. 用户提问 Q${attachTag}: ${pt.userQuery}`);
        if (pt.assistantSummary) {
          promptSections.push(`   [AI 回复背景 · 勿当成用户习惯]: ${pt.assistantSummary}`);
        }
      }
    }
  }

  if (inboxBatch.length > 0) {
    promptSections.push("", `## 独立行为观察切片 (共 ${inboxBatch.length} 条)`);
    for (let idx = 0; idx < inboxBatch.length; idx += 1) {
      const item = inboxBatch[idx];
      promptSections.push(
        [
          `${idx + 1}. type=${item.signalType}, dim=${item.dimension}, session=${item.sessionKey}, scene=${item.scene}, stack=${item.workspaceStack.join("/") || "none"}`,
          item.userQuote ? `   原话/特征: ${item.userQuote}` : "",
          item.contextSummary ? `   上下文: ${item.contextSummary}` : ""
        ]
          .filter(Boolean)
          .join("\n")
      );
    }
  }

  return promptSections.join("\n");
}
