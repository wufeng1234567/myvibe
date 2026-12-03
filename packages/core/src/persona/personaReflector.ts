/**
 * 后台异步「睡眠反刍」引擎：
 * 结合设定 System Prompt 与已有白盒档案，调用本地网关模型对队列切片进行去噪、合并、晋升与淘汰，
 * 遇到断连或额度耗尽时保证队列 0 丢失并触发分级错误熔断。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { invokeGatewayChat } from "../ai/magpieGateway.js";
import { tryAutoCommit } from "../bricks/repoCommon.js";
import type {
  PersonaCandidateItem,
  PersonaDimension,
  PersonaReflectionResult
} from "../schemas/index.js";
import {
  classifyGatewayError,
  getPersonaConfig,
  getPersonaRuntimeState,
  resetPersonaCircuit,
  savePersonaRuntimeState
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

const REFLECTION_SYSTEM_PROMPT = `你是「拾叶 · 开发者习惯反刍引擎」。你的唯一职责是从零散的研发观察切片中去噪、归纳可长期复用的开发者偏好，并严格输出纯 JSON。

硬性过滤规则：
1. 必须将一次性临时任务指令、具体业务字段/数值/接口名、特定 Bug 细节判定为 "IGNORE"，绝不写入画像。
2. 对 edit_diff / git_scan / correction / choice / workflow / ui_taste 信号，只提炼可跨任务迁移的格式审美、工具链、工程流程、沟通风格与避坑规范。
3. 每条 rule 必须是一句简练中文祈使句或禁止句（≤ 36 字），直接可供下游写代码的 AI 执行。
4. scope 使用 "global"（全局通用）或 "stack:<tech>"（如 "stack:vue" / "stack:electron" / "stack:python"）。
5. 动作定义：
   - "IGNORE"：临时需求或无跨会话复用价值的噪音。
   - "OBSERVE"：有价值的新线索，先记入观察候选池验证复现。
   - "PROMOTE_CORE"：已与现有观察重复印证、或具备明确长期指令/强多提交事实支撑，可直接固化。
   - "SUPERSEDE"：用户明确用新习惯替代了旧习惯，需在 supersedesRule 写出被替代旧规则关键词。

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

function isSameRule(a: string, b: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[\s`'".,，。；;：:！!？?]/g, "");
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

function makeCandidateId(dimension: PersonaDimension, rule: string): string {
  return `obs-${crypto.createHash("sha1").update(`${dimension}:${rule}`).digest("hex").slice(0, 8)}`;
}

/**
 * 执行一轮完整的反刍提炼：读队列 → 调本地网关归纳 → 执行白盒晋升/替换/上限下沉 → 清理队列。
 */
export async function runPersonaReflection(
  root: string,
  opts: { force?: boolean; modelOverride?: string } = {}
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
  if (inbox.length === 0) {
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
  const batch = inbox.slice(0, 12);

  try {
    ensurePersonaInitialized(absRoot);
    const profilePath = getPersonaProfilePath(absRoot);
    const obsPath = getPersonaObservationsPath(absRoot);
    const profileEntries = parseProfileEntries(fs.readFileSync(profilePath, "utf8"));
    const obsCandidates = parseObservationsMarkdown(fs.readFileSync(obsPath, "utf8"));

    const userPrompt = [
      "## 当前已有核心画像 (PROFILE.md)",
      profileEntries.length > 0
        ? profileEntries.map((p) => `- [${p.dimension}|${p.scope}] ${p.rule}`).join("\n")
        : "(暂无)",
      "",
      "## 当前已有观察候选池 (OBSERVATIONS.md)",
      obsCandidates.length > 0
        ? obsCandidates.map((c) => `- [${c.dimension}|${c.scope}] ${c.rule} (hits=${c.hits})`).join("\n")
        : "(暂无)",
      "",
      `## 本批待反刍观察切片 (共 ${batch.length} 条)`,
      ...batch.map((item, idx) =>
        [
          `${idx + 1}. type=${item.signalType}, dim=${item.dimension}, session=${item.sessionKey}, scene=${item.scene}, stack=${item.workspaceStack.join("/") || "none"}`,
          item.userQuote ? `   原话/特征: ${item.userQuote}` : "",
          item.contextSummary ? `   上下文: ${item.contextSummary}` : ""
        ]
          .filter(Boolean)
          .join("\n")
      )
    ].join("\n");

    const modelTarget = (opts.modelOverride || cfg.reflectionModel || "").trim() || undefined;
    const chatRes = await invokeGatewayChat(absRoot, {
      model: modelTarget,
      temperature: 0.15,
      messages: [
        { role: "system", content: REFLECTION_SYSTEM_PROMPT },
        { role: "user", content: userPrompt }
      ]
    });

    const parsedJson = extractJsonObject(chatRes.content);
    const validated = ReflectionResponseSchema.parse(parsedJson);

    let promotedCount = 0;
    let observedCount = 0;
    let ignoredCount = 0;
    let supersededCount = 0;

    const batchSessions = [...new Set(batch.map((b) => b.sessionKey))];
    const batchEvidence = batch
      .map((b) => b.userQuote || b.contextSummary)
      .filter(Boolean)
      .slice(0, 2)
      .join(" / ")
      .slice(0, 140);

    let nextProfile = [...profileEntries];
    let nextObs: PersonaCandidateItem[] = [...obsCandidates];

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
      `persona(reflect): 反刍提炼 ${batch.length} 条切片（固化 ${promotedCount} / 观察 ${observedCount}）`
    );

    const processedIds = new Set(batch.map((b) => b.id));
    const remainingCount = removePersonaInboxItems(absRoot, processedIds);

    savePersonaRuntimeState(absRoot, {
      pendingCount: remainingCount,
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
      reflectedCount: batch.length,
      promotedCount,
      observedCount,
      ignoredCount,
      supersededCount,
      model: chatRes.model,
      latencyMs: chatRes.latencyMs
    };
  } catch (err) {
    const classified = classifyGatewayError(err);
    const prevState = getPersonaRuntimeState(absRoot);
    const nextFailures = prevState.consecutiveFailures + 1;
    savePersonaRuntimeState(absRoot, {
      pendingCount: readPersonaInbox(absRoot).length,
      consecutiveFailures: nextFailures,
      circuitOpen: nextFailures >= 3,
      lastErrorCode: classified.code,
      lastErrorMessage: classified.zhMessage,
      lastErrorAt: new Date().toISOString()
    });

    return {
      ok: false,
      reflectedCount: 0,
      promotedCount: 0,
      observedCount: 0,
      ignoredCount: 0,
      supersededCount: 0,
      model: opts.modelOverride || cfg.reflectionModel || "",
      latencyMs: 0,
      errorCode: classified.code,
      errorMessage: classified.zhMessage
    };
  } finally {
    reflectingRoots.delete(absRoot);
  }
}

registerBackgroundReflectionTrigger((root) => {
  void runPersonaReflection(root).catch(() => {});
});
