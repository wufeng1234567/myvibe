/**
 * 后台异步「睡眠反刍」引擎：
 * 结合设定 System Prompt 与已有白盒档案，调用本地网关模型对队列切片进行去噪、合并、晋升与淘汰，
 * 遇到断连或额度耗尽时保证队列 0 丢失并触发分级错误熔断。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { getAiGatewayConfig } from "../ai/gatewayStore.js";
import { invokeGatewayChat } from "../ai/magpieGateway.js";
import { tryAutoCommit } from "../bricks/repoCommon.js";
import type {
  PersonaCandidateItem,
  PersonaDimension,
  PersonaReflectionResult,
  PersonaReflectionTrace
} from "../schemas/index.js";
import {
  countAllPendingDialogueTurns,
  listPendingDialogueBatches,
  markDialogueTurnsReflected
} from "./dialogueStream.js";
import {
  classifyGatewayError,
  getPersonaConfig,
  getPersonaRuntimeState,
  resetPersonaCircuit,
  savePersonaRuntimeState,
  withPersonaLock
} from "./personaConfig.js";
import {
  MAX_CORE_PROFILE_BULLETS,
  ensurePersonaInitialized,
  getPersonaObservationsPath,
  getPersonaProfilePath,
  parseObservationsMarkdown,
  parseProfileEntries,
  readPersonaInbox,
  removePersonaInboxItems,
  writeObservationCandidates,
  writePersonaLastTrace,
  writeProfileEntries
} from "./personaFiles.js";
import { registerBackgroundReflectionTrigger } from "./personaSignals.js";

const ReflectionItemSchema = z.object({
  action: z.enum(["IGNORE", "OBSERVE", "PROMOTE_CORE", "SUPERSEDE"]),
  dimension: z.enum(["communication", "stack", "workflow", "anti_patterns"]),
  scope: z.string().min(1).max(60).default("global"),
  rule: z.string().max(120).default(""),
  supersedesRule: z.string().max(120).optional(),
  reason: z.string().max(200).optional()
});

const ReflectionResponseSchema = z.object({
  decisions: z.array(ReflectionItemSchema).default([])
});

const REFLECTION_SYSTEM_PROMPT = `你是「拾叶 · 开发者习惯反刍引擎」。你的唯一职责是从持续对话问答流与研发观察切片中去噪、归纳可长期复用的开发者偏好，并严格输出纯 JSON。

四维严格边界（严禁串类）：
- communication：沟通输出与极简交互审美（如按钮命名直白去黑话、用极简悬停微提示替代大段常驻说明、多图灯箱带左右切换等跨项目 UI/文案原则）。
- stack：**仅限**编程语言、框架、包管理器、构建与测试工具选型；严禁把 UI 样式调整放进 stack。
- workflow：Git 提交/分支规范、构建单测门禁、模块拆分、项目自动发现等工程纪律。
- anti_patterns：用户明确排斥或禁止的高频雷区（如禁止冗余说明文字、禁止配置回弹默认值、禁止混杂大提交、禁止直接弹空文件夹上传窗）。

硬性过滤与去重规则：
1. 必须将一次性指令（如"ok开始吧"）、特定页面局部微调（如"把这两个按钮 icon 放大居中"）、特定 Bug 修复（如"第 2 轮提问报错"）或业务接口细节判为 "IGNORE"，绝不牵强泛化写入画像。
2. 仅当用户表达出可跨项目复用的审美品味、架构红线或长期交互原则时才提炼为 rule（简练中文祈使句或禁止句，≤ 36 字）。
3. [AI 回复背景] 仅作理解用户“指代什么”的上下文，**严禁把 AI 自己的措辞或方案细节当成用户习惯**；[上文锚点] 已处理过，请勿重复提取。
4. **防同义重复（关键）**：若新发现的习惯与「当前已有核心画像」或「观察候选池」中某条核心意思一致，**必须原样照抄那条已有规则的 rule 原文**（切勿换同义词改写），以便准确累加命中计数或触发晋升。
5. 已存在于「当前已有核心画像 (PROFILE.md)」的规则无需重复添加，除非新习惯明确推翻替换旧规则（"SUPERSEDE"）。
6. scope 使用 "global"（通用）或 "stack:<tech>"（如 "stack:vue" / "stack:electron" / "stack:pnpm"）。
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
      "rule": "简练可执行偏好语句",
      "supersedesRule": "",
      "reason": "一句话判断依据"
    }
  ]
}`;

const reflectingRoots = new Set<string>();

function extractJsonObject(rawText: string): unknown {
  const cleaned = String(rawText || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("结构化反刍格式解析失败");
  }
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

function isSameRule(a: string, b: string): boolean {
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

function makeCandidateId(dimension: PersonaDimension, rule: string): string {
  return `obs-${crypto.createHash("sha1").update(`${dimension}:${rule}`).digest("hex").slice(0, 8)}`;
}

/**
 * 执行一轮完整的反刍提炼：读队列 → 调本地网关归纳 → 执行白盒晋升/替换/上限下沉 → 清理队列。
 */
export async function runPersonaReflection(
  root: string,
  opts: { force?: boolean; modelOverride?: string; onProgress?: (trace: PersonaReflectionTrace) => void } = {}
): Promise<PersonaReflectionResult> {
  const absRoot = path.resolve(root);
  if (reflectingRoots.has(absRoot)) {
    return {
      ok: true,
      reflectedCount: 0,
      promotedCount: 0,
      observedCount: 0,
      ignoredCount: 0,
      supersededCount: 0,
      model: "",
      latencyMs: 0
    };
  }

  const cfg = getPersonaConfig(absRoot);
  if ((!cfg.enabled || cfg.mode === "off") && !opts.force) {
    return {
      ok: true,
      reflectedCount: 0,
      promotedCount: 0,
      observedCount: 0,
      ignoredCount: 0,
      supersededCount: 0,
      model: "",
      latencyMs: 0
    };
  }

  const inbox = readPersonaInbox(absRoot);
  const allDialogueBatches = listPendingDialogueBatches(absRoot);
  const totalDialoguePending = allDialogueBatches.reduce((sum, b) => sum + b.pendingTurns.length, 0);

  if (inbox.length === 0 && totalDialoguePending === 0) {
    resetPersonaCircuit(absRoot);
    return {
      ok: true,
      reflectedCount: 0,
      promotedCount: 0,
      observedCount: 0,
      ignoredCount: 0,
      supersededCount: 0,
      model: cfg.reflectionModel,
      latencyMs: 0
    };
  }

  reflectingRoots.add(absRoot);
  const batch = inbox.slice(0, 10);
  let remainingTurnBudget = 10;
  const selectedDialogueBatches: typeof allDialogueBatches = [];
  for (const sb of allDialogueBatches) {
    if (remainingTurnBudget <= 0) break;
    const picked = sb.pendingTurns.slice(0, remainingTurnBudget);
    if (picked.length > 0) {
      selectedDialogueBatches.push({
        sessionId: sb.sessionId,
        overlapTurns: sb.overlapTurns,
        pendingTurns: picked
      });
      remainingTurnBudget -= picked.length;
    }
  }
  const processedTurnsFlat = selectedDialogueBatches.flatMap((b) => b.pendingTurns);
  const reflectedTotalCount = batch.length + processedTurnsFlat.length;

  const aiCfg = getAiGatewayConfig(absRoot);
  const resolvedModelTarget = (opts.modelOverride || cfg.reflectionModel || "").trim() || aiCfg.defaultTextModel || "";
  const liveTrace: PersonaReflectionTrace = {
    startedAt: new Date().toISOString(),
    completedAt: "",
    status: "running",
    phase: "preparing",
    model: resolvedModelTarget,
    reasoningEffort:
      aiCfg.modelReasoningEfforts?.[resolvedModelTarget] || aiCfg.defaultReasoningEffort || undefined,
    latencyMs: 0,
    inputItemCount: reflectedTotalCount,
    systemPrompt: REFLECTION_SYSTEM_PROMPT,
    userPrompt: "",
    reasoningContent: "",
    rawOutput: "",
    decisions: []
  };

  const emitProgress = () => {
    try {
      opts.onProgress?.({ ...liveTrace, decisions: [...liveTrace.decisions] });
    } catch {
      // 忽略界面监听器卸载后的回调异常
    }
  };

  try {
    ensurePersonaInitialized(absRoot);
    const profilePath = getPersonaProfilePath(absRoot);
    const obsPath = getPersonaObservationsPath(absRoot);
    const initialProfileEntries = parseProfileEntries(fs.readFileSync(profilePath, "utf8"));
    const initialObsCandidates = parseObservationsMarkdown(fs.readFileSync(obsPath, "utf8"));

    const promptSections: string[] = [
      "## 当前已有核心画像 (PROFILE.md)",
      initialProfileEntries.length > 0
        ? initialProfileEntries.map((p) => `- [${p.dimension}|${p.scope}] ${p.rule}`).join("\n")
        : "(暂无)",
      "",
      "## 当前已有观察候选池 (OBSERVATIONS.md)",
      initialObsCandidates.length > 0
        ? initialObsCandidates.map((c) => `- [${c.dimension}|${c.scope}] ${c.rule} (hits=${c.hits})`).join("\n")
        : "(暂无)"
    ];

    if (selectedDialogueBatches.length > 0) {
      promptSections.push("", `## 持续对话问答流 (共 ${processedTurnsFlat.length} 轮新增)`);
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

    if (batch.length > 0) {
      promptSections.push("", `## 独立行为观察切片 (共 ${batch.length} 条)`);
      for (let idx = 0; idx < batch.length; idx += 1) {
        const item = batch[idx];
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

    const userPrompt = promptSections.join("\n");
    liveTrace.userPrompt = userPrompt;
    emitProgress();

    const modelTarget = (opts.modelOverride || cfg.reflectionModel || "").trim() || undefined;
    const chatRes = await invokeGatewayChat(absRoot, {
      model: modelTarget,
      temperature: 0.15,
      messages: [
        { role: "system", content: REFLECTION_SYSTEM_PROMPT },
        { role: "user", content: userPrompt }
      ],
      onStream: (prog) => {
        liveTrace.phase = prog.phase;
        liveTrace.model = prog.model || liveTrace.model;
        liveTrace.latencyMs = prog.elapsedMs;
        liveTrace.reasoningContent = prog.reasoningContent;
        liveTrace.rawOutput = prog.content;
        emitProgress();
      }
    });

    liveTrace.model = chatRes.model || liveTrace.model;
    liveTrace.latencyMs = chatRes.latencyMs;
    liveTrace.reasoningContent = chatRes.reasoningContent || liveTrace.reasoningContent;
    liveTrace.rawOutput = chatRes.content;
    liveTrace.phase = "applying";
    emitProgress();

    const parsedJson = extractJsonObject(chatRes.content);
    const validated = ReflectionResponseSchema.parse(parsedJson);
    liveTrace.decisions = validated.decisions;

    let promotedCount = 0;
    let observedCount = 0;
    let ignoredCount = 0;
    let supersededCount = 0;

    const batchSessions = [
      ...new Set([
        ...batch.map((b) => b.sessionKey),
        ...processedTurnsFlat.map((t) => t.sessionId)
      ])
    ];
    const batchEvidence = [
      ...processedTurnsFlat.map((t) => t.userQuery),
      ...batch.map((b) => b.userQuote || b.contextSummary)
    ]
      .filter(Boolean)
      .slice(0, 2)
      .join(" / ")
      .slice(0, 140);

    // 在文件锁内重新读取最新白盒 PROFILE.md / OBSERVATIONS.md 并合并，避免覆盖反刍期间用户手改内容
    withPersonaLock(absRoot, () => {
      let nextProfile = parseProfileEntries(fs.readFileSync(profilePath, "utf8"));
      let nextObs: PersonaCandidateItem[] = parseObservationsMarkdown(fs.readFileSync(obsPath, "utf8"));

      for (const dec of validated.decisions) {
        const ruleText = dec.rule.trim().slice(0, 48);
        if (dec.action === "IGNORE" || !ruleText) {
          ignoredCount += 1;
          continue;
        }

        if (dec.action === "SUPERSEDE" && dec.supersedesRule?.trim()) {
          const oldNeedle = dec.supersedesRule.trim();
          const prevLen = nextProfile.length + nextObs.length;
          nextProfile = nextProfile.filter((p) => !isSameRule(p.rule, oldNeedle));
          nextObs = nextObs.filter((c) => !isSameRule(c.rule, oldNeedle));
          if (nextProfile.length + nextObs.length < prevLen) {
            supersededCount += 1;
          }
        }

        const alreadyCore = nextProfile.some(
          (p) => p.dimension === dec.dimension && isSameRule(p.rule, ruleText)
        );
        if (alreadyCore) {
          continue;
        }

        const existingObs = nextObs.find(
          (c) => c.dimension === dec.dimension && isSameRule(c.rule, ruleText)
        );

        const nowIso = new Date().toISOString();
        if (existingObs) {
          const mergedSessions = [...new Set([...existingObs.sessions, ...batchSessions])];
          const nextHits = existingObs.hits + 1;
          const canAutoPromote =
            cfg.mode === "auto" &&
            (dec.action === "PROMOTE_CORE" || nextHits >= 2 || mergedSessions.length >= 2);

          if (canAutoPromote) {
            nextProfile.push({
              dimension: dec.dimension,
              scope: dec.scope || existingObs.scope || "global",
              rule: ruleText
            });
            nextObs = nextObs.filter((c) => c.id !== existingObs.id);
            promotedCount += 1;
          } else {
            existingObs.hits = nextHits;
            existingObs.sessions = mergedSessions;
            existingObs.lastSeenAt = nowIso;
            if (dec.reason) existingObs.evidence = dec.reason;
            observedCount += 1;
          }
          continue;
        }

        const directAutoPromote =
          cfg.mode === "auto" && (dec.action === "PROMOTE_CORE" || dec.action === "SUPERSEDE");
        if (directAutoPromote) {
          nextProfile.push({
            dimension: dec.dimension,
            scope: dec.scope || "global",
            rule: ruleText
          });
          promotedCount += 1;
        } else {
          nextObs.push({
            id: makeCandidateId(dec.dimension, ruleText),
            dimension: dec.dimension,
            scope: dec.scope || "global",
            rule: ruleText,
            hits: 1,
            sessions: batchSessions,
            lastSeenAt: nowIso,
            evidence: dec.reason || batchEvidence
          });
          observedCount += 1;
        }
      }

      // 严控核心画像上限（≤ 15 条），超出时将最早条目下沉至观察池以防 Prompt 膨胀
      if (nextProfile.length > MAX_CORE_PROFILE_BULLETS) {
        const overflowCount = nextProfile.length - MAX_CORE_PROFILE_BULLETS;
        const demoted = nextProfile.splice(0, overflowCount);
        for (const item of demoted) {
          nextObs.push({
            id: makeCandidateId(item.dimension, item.rule),
            dimension: item.dimension,
            scope: item.scope,
            rule: item.rule,
            hits: 1,
            sessions: [],
            lastSeenAt: new Date().toISOString(),
            evidence: "核心画像达到上限后自动下沉归档"
          });
        }
      }

      writeProfileEntries(absRoot, nextProfile);
      writeObservationCandidates(absRoot, nextObs);
      tryAutoCommit(
        absRoot,
        `persona(reflect): 反刍提炼 ${reflectedTotalCount} 条记录（固化 ${promotedCount} / 观察 ${observedCount}）`
      );
    });

    const processedIds = new Set(batch.map((b) => b.id));
    const processedTurnIds = new Set(processedTurnsFlat.map((t) => t.turnId));
    removePersonaInboxItems(absRoot, processedIds);
    markDialogueTurnsReflected(absRoot, processedTurnIds);
    const finalPendingCount =
      readPersonaInbox(absRoot).length + countAllPendingDialogueTurns(absRoot);

    const finalIgnoredCount = Math.max(
      ignoredCount,
      Math.max(0, reflectedTotalCount - (promotedCount + observedCount + supersededCount))
    );

    liveTrace.status = "succeeded";
    liveTrace.phase = "done";
    liveTrace.completedAt = new Date().toISOString();
    liveTrace.summary = {
      promotedCount,
      observedCount,
      ignoredCount: finalIgnoredCount,
      supersededCount
    };
    writePersonaLastTrace(absRoot, liveTrace);
    emitProgress();

    savePersonaRuntimeState(absRoot, {
      pendingCount: finalPendingCount,
      lastReflectedAt: new Date().toISOString(),
      lastModelUsed: chatRes.model,
      lastLatencyMs: chatRes.latencyMs,
      consecutiveFailures: 0,
      circuitOpen: false,
      lastErrorCode: "NONE",
      lastErrorMessage: "",
      lastErrorAt: ""
    });

    return {
      ok: true,
      reflectedCount: reflectedTotalCount,
      promotedCount,
      observedCount,
      ignoredCount: finalIgnoredCount,
      supersededCount,
      model: chatRes.model,
      latencyMs: chatRes.latencyMs,
      trace: liveTrace
    };
  } catch (err) {
    const classified = classifyGatewayError(err);
    const prevState = getPersonaRuntimeState(absRoot);
    const nextFailures = prevState.consecutiveFailures + 1;
    savePersonaRuntimeState(absRoot, {
      pendingCount: readPersonaInbox(absRoot).length + countAllPendingDialogueTurns(absRoot),
      consecutiveFailures: nextFailures,
      circuitOpen: nextFailures >= 3,
      lastErrorCode: classified.code,
      lastErrorMessage: classified.zhMessage,
      lastErrorAt: new Date().toISOString()
    });

    liveTrace.status = "failed";
    liveTrace.phase = "error";
    liveTrace.completedAt = new Date().toISOString();
    liveTrace.errorMessage = classified.zhMessage;
    try {
      writePersonaLastTrace(absRoot, liveTrace);
    } catch {
      // 忽略写入最后轨迹异常
    }
    emitProgress();

    return {
      ok: false,
      reflectedCount: 0,
      promotedCount: 0,
      observedCount: 0,
      ignoredCount: 0,
      supersededCount: 0,
      model: opts.modelOverride || cfg.reflectionModel || "",
      latencyMs: liveTrace.latencyMs,
      errorCode: classified.code,
      errorMessage: classified.zhMessage,
      trace: liveTrace
    };
  } finally {
    reflectingRoots.delete(absRoot);
  }
}

registerBackgroundReflectionTrigger((root) => {
  void runPersonaReflection(root).catch(() => {});
});
