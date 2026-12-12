/**
 * 后台异步「睡眠反刍」执行与网关断连自愈引擎：
 * - 调用本地网关归纳持续对话流与行为切片，并在 `withPersonaLock` 内执行极速原子落盘
 * - 外部 Agent 规则文件热同步与 Git 自动提交统一移出 `persona.lock` 临界区，彻底消除跨进程锁超时与 `.git/index.lock` 竞争
 */
import fs from "node:fs";
import path from "node:path";
import { getAiGatewayConfig } from "../ai/gatewayStore.js";
import { fetchGatewayModels, invokeGatewayChat } from "../ai/magpieGateway.js";
import { readAllNotes } from "../bricks/notesStore.js";
import { tryAutoCommit } from "../bricks/repoCommon.js";
import type {
  GatewayContentPart,
  PersonaCandidateItem,
  PersonaGatewayRecoveryOptions,
  PersonaGatewayRecoveryResult,
  PersonaReflectionResult,
  PersonaReflectionTrace
} from "../schemas/index.js";
import {
  countAllPendingDialogueTurns,
  listPendingDialogueBatches,
  markDialogueTurnsReflected,
  resolvePersonaAttachmentFile
} from "./dialogueStreamStore.js";
import {
  canAttemptAutoReflection,
  classifyGatewayError,
  getPersonaConfig,
  getPersonaRuntimeState,
  notifyPersonaProfileWritten,
  registerBackgroundReflectionTrigger,
  resetPersonaCircuit,
  savePersonaRuntimeState,
  withPersonaLock
} from "./personaConfig.js";
import {
  REFLECTION_SYSTEM_PROMPT,
  ReflectionResponseSchema,
  buildReflectionUserPrompt,
  extractJsonObject,
  isSameRule,
  makeCandidateId,
  sanitizeReflectedRuleText
} from "./personaReflectPrompt.js";
import {
  MAX_TOTAL_PROFILE_ENTRIES,
  computeProfileImportance,
  ensurePersonaInitialized,
  getPersonaObservationsPath,
  getPersonaProfilePath,
  makeProfileRuleId,
  parseObservationsMarkdown,
  parseProfileEntries,
  readPersonaInbox,
  removePersonaInboxItems,
  writeObservationCandidates,
  writePersonaLastTrace,
  writeProfileEntries
} from "./personaStorage.js";

const reflectingRoots = new Set<string>();
const probingRoots = new Set<string>();

export function isPersonaReflecting(root: string): boolean {
  return reflectingRoots.has(path.resolve(root));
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
      latencyMs: 0,
      skippedReason: "already_running"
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
      latencyMs: 0,
      skippedReason: "disabled"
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
      latencyMs: 0,
      skippedReason: "empty_queue"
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
  const resolvedModelTarget =
    (opts.modelOverride || cfg.reflectionModel || "").trim() || aiCfg.defaultTextModel || "";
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
    let prefNotesIndex: Array<{ id: string; title: string }> = [];
    try {
      prefNotesIndex = readAllNotes(absRoot)
        .filter((n) => n.topic === "prefs")
        .slice(0, 15)
        .map((n) => ({ id: n.id, title: n.title || n.slug }));
    } catch {
      prefNotesIndex = [];
    }

    const userPrompt = buildReflectionUserPrompt({
      initialProfileEntries,
      initialObsCandidates,
      prefNotesIndex,
      selectedDialogueBatches,
      processedTurnCount: processedTurnsFlat.length,
      inboxBatch: batch
    });
    liveTrace.userPrompt = userPrompt;

    const modelTarget = (opts.modelOverride || cfg.reflectionModel || "").trim() || undefined;
    const effectiveModelId = modelTarget || aiCfg.defaultTextModel || "";
    const imageParts: GatewayContentPart[] = [];
    try {
      const cat = await fetchGatewayModels(absRoot, { forceRefresh: false, timeoutMs: 5000 });
      const matchedModel = cat.ok ? cat.models.find((m) => m.id === effectiveModelId) : undefined;
      if (matchedModel?.supportsImage) {
        const seenAtts = new Set<string>();
        for (const pt of processedTurnsFlat) {
          if (!Array.isArray(pt.attachments)) continue;
          for (const att of pt.attachments) {
            if (seenAtts.has(att) || imageParts.length >= 3) continue;
            seenAtts.add(att);
            const info = resolvePersonaAttachmentFile(absRoot, att);
            if (!info.exists) continue;
            try {
              const stat = fs.statSync(info.resolvedPath);
              if (stat.size <= 0 || stat.size > 2 * 1024 * 1024) continue;
              const b64 = fs.readFileSync(info.resolvedPath).toString("base64");
              imageParts.push({
                type: "image_url",
                dataUrl: `data:${info.mimeType};base64,${b64}`,
                detail: "low"
              });
            } catch {
              // 忽略单张截图读取异常
            }
          }
        }
      }
    } catch {
      // 模型目录不可达时自动降级纯文本提炼
    }

    if (imageParts.length > 0) {
      liveTrace.attachedImageCount = imageParts.length;
    }
    emitProgress();

    const streamProgressCb = (prog: {
      phase: "thinking" | "generating";
      reasoningContent: string;
      content: string;
      elapsedMs: number;
      model: string;
    }) => {
      liveTrace.phase = prog.phase;
      liveTrace.model = prog.model || liveTrace.model;
      liveTrace.latencyMs = prog.elapsedMs;
      liveTrace.reasoningContent = prog.reasoningContent;
      liveTrace.rawOutput = prog.content;
      emitProgress();
    };

    let chatRes;
    try {
      chatRes = await invokeGatewayChat(absRoot, {
        model: modelTarget,
        temperature: 0.1,
        messages: [
          { role: "system", content: REFLECTION_SYSTEM_PROMPT },
          {
            role: "user",
            content:
              imageParts.length > 0
                ? [{ type: "text", text: userPrompt }, ...imageParts]
                : userPrompt
          }
        ],
        onStream: streamProgressCb
      });
    } catch (multimodalErr) {
      if (imageParts.length === 0) throw multimodalErr;
      liveTrace.attachedImageCount = 0;
      chatRes = await invokeGatewayChat(absRoot, {
        model: modelTarget,
        temperature: 0.1,
        messages: [
          { role: "system", content: REFLECTION_SYSTEM_PROMPT },
          { role: "user", content: userPrompt }
        ],
        onStream: streamProgressCb
      });
    }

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

    // 锁临界区内仅执行纯内存合并与本地 Markdown 原子落盘，外部规则热同步与 Git 提交置于锁外
    withPersonaLock(absRoot, () => {
      let nextProfile = parseProfileEntries(fs.readFileSync(profilePath, "utf8"));
      let nextObs: PersonaCandidateItem[] = parseObservationsMarkdown(fs.readFileSync(obsPath, "utf8"));

      for (const dec of validated.decisions) {
        const ruleText = sanitizeReflectedRuleText(dec.rule, 120);
        if (dec.action === "IGNORE" || !ruleText) {
          ignoredCount += 1;
          continue;
        }

        if (dec.action === "SUPERSEDE" && dec.supersedesRule?.trim()) {
          const oldNeedle = dec.supersedesRule.replace(/\s+/g, " ").trim();
          const prevLen = nextProfile.length + nextObs.length;
          nextProfile = nextProfile.filter((p) => !isSameRule(p.rule, oldNeedle));
          nextObs = nextObs.filter((c) => !isSameRule(c.rule, oldNeedle));
          if (nextProfile.length + nextObs.length < prevLen) {
            supersededCount += 1;
          }
        }

        const nowIso = new Date().toISOString();
        const optWhen = dec.when ? dec.when.replace(/\s+/g, " ").trim().slice(0, 32) || undefined : undefined;
        const optDont = dec.dont ? dec.dont.replace(/\s+/g, " ").trim().slice(0, 32) || undefined : undefined;
        const optNoteRef = dec.noteRef?.trim() || undefined;

        const existingCore = nextProfile.find(
          (p) => p.dimension === dec.dimension && isSameRule(p.rule, ruleText)
        );
        if (existingCore) {
          existingCore.hits = Math.max(1, existingCore.hits || 1) + 1;
          existingCore.updatedAt = nowIso;
          if (!existingCore.when && optWhen) existingCore.when = optWhen;
          if (!existingCore.dont && optDont) existingCore.dont = optDont;
          if (!existingCore.noteRef && optNoteRef) existingCore.noteRef = optNoteRef;
          continue;
        }

        const existingObs = nextObs.find(
          (c) => c.dimension === dec.dimension && isSameRule(c.rule, ruleText)
        );

        if (existingObs) {
          const mergedSessions = [...new Set([...existingObs.sessions, ...batchSessions])];
          const nextHits = existingObs.hits + 1;
          const canAutoPromote =
            cfg.mode === "auto" &&
            (dec.action === "PROMOTE_CORE" || nextHits >= 2 || mergedSessions.length >= 2);

          if (canAutoPromote) {
            nextProfile.push({
              id: makeProfileRuleId(dec.dimension, ruleText),
              dimension: dec.dimension,
              scope: dec.scope || existingObs.scope || "global",
              rule: ruleText,
              ...(optWhen ? { when: optWhen } : {}),
              ...(optDont ? { dont: optDont } : {}),
              ...(optNoteRef ? { noteRef: optNoteRef } : {}),
              hits: nextHits,
              updatedAt: nowIso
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
            id: makeProfileRuleId(dec.dimension, ruleText),
            dimension: dec.dimension,
            scope: dec.scope || "global",
            rule: ruleText,
            ...(optWhen ? { when: optWhen } : {}),
            ...(optDont ? { dont: optDont } : {}),
            ...(optNoteRef ? { noteRef: optNoteRef } : {}),
            hits: 1,
            updatedAt: nowIso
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

      if (nextProfile.length > MAX_TOTAL_PROFILE_ENTRIES) {
        const overflowCount = nextProfile.length - MAX_TOTAL_PROFILE_ENTRIES;
        const rankedEvictCandidates = nextProfile
          .map((item, idx) => ({ item, idx, score: computeProfileImportance(item) }))
          .filter((entry) => !entry.item.pinned)
          .sort((a, b) => a.score - b.score || a.idx - b.idx);

        const indicesToRemove = new Set<number>();
        for (const cand of rankedEvictCandidates.slice(0, overflowCount)) {
          indicesToRemove.add(cand.idx);
          nextObs.push({
            id: makeCandidateId(cand.item.dimension, cand.item.rule),
            dimension: cand.item.dimension,
            scope: cand.item.scope,
            rule: cand.item.rule,
            hits: cand.item.hits || 1,
            sessions: [],
            lastSeenAt: new Date().toISOString(),
            evidence: "总画像库达到 48 条上限后按重要度下沉归档"
          });
        }
        nextProfile = nextProfile.filter((_, idx) => !indicesToRemove.has(idx));
      }

      writeProfileEntries(absRoot, nextProfile, { notifySync: false });
      writeObservationCandidates(absRoot, nextObs);
    });

    notifyPersonaProfileWritten(absRoot);
    tryAutoCommit(
      absRoot,
      `persona(reflect): 反刍提炼 ${reflectedTotalCount} 条记录（固化 ${promotedCount} / 观察 ${observedCount}）`
    );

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

/**
 * 轻量探测本地网关是否恢复在线并自动解除历史断连熔断（健康且无待处理任务时零网络请求）：
 * - 网关仍离线时不累加 consecutiveFailures，保留原始队列
 * - Magpie 重启上线后自动清除 CONNECTION_FAILED / 可用模型恢复的熔断并按需接续反刍队列
 */
export async function probeAndRecoverPersonaGateway(
  root: string,
  opts: PersonaGatewayRecoveryOptions = {}
): Promise<PersonaGatewayRecoveryResult> {
  const absRoot = path.resolve(root);
  const cfg = getPersonaConfig(absRoot);
  let runtime = getPersonaRuntimeState(absRoot);
  let pendingCount = readPersonaInbox(absRoot).length + countAllPendingDialogueTurns(absRoot);

  if (probingRoots.has(absRoot) || reflectingRoots.has(absRoot)) {
    return {
      probed: false,
      gatewayOnline: true,
      recoveredFromError: false,
      reflectionTriggered: false,
      pendingCount,
      runtime
    };
  }

  const isConnectionError = runtime.lastErrorCode === "CONNECTION_FAILED";
  const isModelUnavailableError = runtime.lastErrorCode === "MODEL_UNAVAILABLE";
  const hasRecoverableError = isConnectionError || isModelUnavailableError;
  const autoEnabled = cfg.enabled && cfg.mode !== "off" && cfg.autoReflectThreshold > 0;
  const hasAutoReflectWork =
    autoEnabled && pendingCount >= cfg.autoReflectThreshold && canAttemptAutoReflection(runtime);

  if (!opts.forceProbe && !hasRecoverableError && !hasAutoReflectWork) {
    return {
      probed: false,
      gatewayOnline: false,
      recoveredFromError: false,
      reflectionTriggered: false,
      pendingCount,
      runtime
    };
  }

  probingRoots.add(absRoot);
  let catalogOk = false;
  let recoveredFromError = false;
  let models: Array<{ id: string }> = [];

  try {
    const catalog = await fetchGatewayModels(absRoot, {
      forceRefresh: true,
      timeoutMs: opts.timeoutMs ?? 2500
    });
    catalogOk = catalog.ok;
    models = catalog.models;

    if (!catalogOk) {
      return {
        probed: true,
        gatewayOnline: false,
        recoveredFromError: false,
        reflectionTriggered: false,
        pendingCount,
        runtime
      };
    }

    const targetModel =
      (cfg.reflectionModel || "").trim() || getAiGatewayConfig(absRoot).defaultTextModel || "";
    const shouldClearError =
      isConnectionError ||
      (isModelUnavailableError && (!targetModel || models.some((m) => m.id === targetModel)));

    if (shouldClearError) {
      runtime = resetPersonaCircuit(absRoot);
      if (runtime.pendingCount !== pendingCount) {
        runtime = savePersonaRuntimeState(absRoot, { pendingCount });
      }
      recoveredFromError = true;
    }
  } finally {
    probingRoots.delete(absRoot);
  }

  const shouldReflect =
    opts.autoReflect !== false &&
    pendingCount > 0 &&
    ((autoEnabled && (pendingCount >= cfg.autoReflectThreshold || recoveredFromError)) ||
      Boolean(opts.forceProbe));

  if (!shouldReflect) {
    return {
      probed: true,
      gatewayOnline: true,
      recoveredFromError,
      reflectionTriggered: false,
      pendingCount,
      runtime
    };
  }

  const reflectionResult = await runPersonaReflection(absRoot, {
    force: Boolean(opts.forceProbe),
    onProgress: opts.onProgress
  });
  pendingCount = readPersonaInbox(absRoot).length + countAllPendingDialogueTurns(absRoot);
  runtime = getPersonaRuntimeState(absRoot);

  return {
    probed: true,
    gatewayOnline: true,
    recoveredFromError,
    reflectionTriggered: true,
    reflectionResult,
    pendingCount,
    runtime
  };
}

registerBackgroundReflectionTrigger((root) => {
  void probeAndRecoverPersonaGateway(root, { autoReflect: true }).catch(() => {});
});
