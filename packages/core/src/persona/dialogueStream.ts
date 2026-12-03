/**
 * 持续对话问答流搬运与滑窗游标管理模块：
 * - 从宿主只读轨迹末尾抽取干净的 `(完整提问 Q, 瘦身正式回复 A)`，剔除 95% 工具调用与思考过程噪音
 * - 按会话持久化存储至 `persona-streams/<session>.json`，反刍后保留最近 2 轮作上下文衔接锚点
 */
import fs from "node:fs";
import path from "node:path";
import { detectWorkspaceStack } from "../bricks/recall.js";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import type { PersonaDialogueTurn } from "../schemas/index.js";
import {
  getPersonaConfig,
  getPersonaRuntimeState,
  isWorkspaceExcluded,
  redactObservationText,
  savePersonaRuntimeState,
  withPersonaLock
} from "./personaConfig.js";

const STREAMS_DIR_NAME = "persona-streams";
const MAX_OVERLAP_REFLECTED_TURNS = 2;
const MAX_PENDING_TURNS_PER_SESSION = 18;
const TRANSCRIPT_TAIL_BYTES = 192 * 1024;

export interface SessionDialogueBatch {
  sessionId: string;
  overlapTurns: PersonaDialogueTurn[];
  pendingTurns: PersonaDialogueTurn[];
}

export function getPersonaStreamsDir(root: string): string {
  return path.join(path.resolve(root), STREAMS_DIR_NAME);
}

function safeSessionFilename(sessionId: string): string {
  const clean = String(sessionId || "default")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 48);
  return `${clean || "default"}.json`;
}

function countInboxLinesQuick(root: string): number {
  const inboxPath = path.join(path.resolve(root), "persona-inbox.jsonl");
  if (!fs.existsSync(inboxPath)) return 0;
  try {
    const raw = fs.readFileSync(inboxPath, "utf8");
    let cnt = 0;
    for (const line of raw.split(/\r?\n/)) {
      if (line.trim()) cnt += 1;
    }
    return cnt;
  } catch {
    return 0;
  }
}

/** 清洗用户原始提问，剥离宿主注入标签并折叠大段粘贴代码/报错 */
export function cleanUserQueryForTransport(rawInput: string): {
  text: string;
  hasAttachment: boolean;
} {
  const raw = String(rawInput || "");
  if (!raw.trim()) return { text: "", hasAttachment: false };

  const hasAttachment = /uploaded\s+\d+\s+image|path:\s*file:\/\/\/|\.user_uploaded/i.test(raw);

  // 跳过里程碑压缩注入的系统上下文，不当成用户真实提问
  if (/^#\s*Milestone Continuation\b/i.test(raw.trim()) || /<CONTEXT_SUMMARY>/i.test(raw)) {
    return { text: "", hasAttachment };
  }

  let body = raw;
  const reqMatch = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (reqMatch) {
    body = reqMatch[1];
  } else {
    body = body
      .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
      .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, "")
      .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, "");
  }

  body = body.replace(/```[\s\S]*?```/g, (block) => {
    const lineCount = block.split(/\r?\n/).length;
    return lineCount > 6 ? "[代码片段已省略]" : block;
  });

  return {
    text: redactObservationText(body, 780),
    hasAttachment
  };
}

/** 瘦身 AI 最终正式回复：剔除代码块与文件路径链接，仅作背景参照避免喧宾夺主 */
export function slimAssistantReplyForTransport(rawReply: string): string {
  const cleaned = String(rawReply || "")
    .replace(/```[\s\S]*?```/g, "[代码块已省略]")
    .replace(/\[([^\]]+)\]\(file:\/\/\/[^)]+\)/g, "$1")
    .trim();
  return redactObservationText(cleaned, 360);
}

function readTailUtf8(filePath: string, maxBytes = TRANSCRIPT_TAIL_BYTES): string {
  const stat = fs.statSync(filePath);
  const start = Math.max(0, stat.size - maxBytes);
  const len = stat.size - start;
  if (len <= 0) return "";
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(len);
    const bytesRead = fs.readSync(fd, buf, 0, len, start);
    let text = buf.subarray(0, bytesRead).toString("utf8");
    if (start > 0) {
      const nl = text.indexOf("\n");
      if (nl >= 0) text = text.slice(nl + 1);
    }
    return text;
  } finally {
    fs.closeSync(fd);
  }
}

function extractClaudeMessageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b): b is { type?: string; text?: string } => Boolean(b && typeof b === "object"))
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => String(b.text))
    .join("\n");
}

/** 从 Antigravity 或 Claude Code 对话 JSONL 末尾抽取完整 `(Q, A)` 问答轮次 */
export function extractTurnsFromTranscriptTail(
  rawJsonl: string,
  opts: { sessionId: string; cwd?: string; maxTurns?: number }
): PersonaDialogueTurn[] {
  const sessionId = String(opts.sessionId || "default").slice(0, 36);
  const maxTurns = opts.maxTurns ?? 6;
  const workspaceStack = detectWorkspaceStack(opts.cwd);
  const workspaceLabel = opts.cwd ? path.basename(path.resolve(opts.cwd)) : undefined;

  const dedupSteps = new Map<number, Record<string, unknown>>();
  const sequentialRows: Array<Record<string, unknown>> = [];
  let hasNumericStepIndex = false;

  for (const line of String(rawJsonl || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (typeof obj.step_index === "number") {
        hasNumericStepIndex = true;
        dedupSteps.set(obj.step_index, obj);
      } else {
        sequentialRows.push(obj);
      }
    } catch {
      // 忽略截断或不完整首行
    }
  }

  const orderedRows = hasNumericStepIndex
    ? [...dedupSteps.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)
    : sequentialRows;

  const turns: PersonaDialogueTurn[] = [];
  let pendingUser: { stepKey: string; createdAt: string; query: string; hasAttachment: boolean } | null = null;
  let lastFinalReply = "";

  const flushTurn = () => {
    if (!pendingUser || !pendingUser.query) return;
    turns.push({
      turnId: `${sessionId}#${pendingUser.stepKey}`,
      sessionId,
      createdAt: pendingUser.createdAt,
      workspaceLabel,
      workspaceStack,
      ...(pendingUser.hasAttachment ? { hasAttachment: true } : {}),
      userQuery: pendingUser.query,
      assistantSummary: slimAssistantReplyForTransport(lastFinalReply),
      reflected: false
    });
    pendingUser = null;
    lastFinalReply = "";
  };

  for (let i = 0; i < orderedRows.length; i += 1) {
    const row = orderedRows[i];
    const source = String(row.source || "");
    const type = String(row.type || "");

    const isAntigravityUser = source === "USER_EXPLICIT" && type === "USER_INPUT";
    const isClaudeUser = type === "user" && row.message && typeof row.message === "object";

    if (isAntigravityUser || isClaudeUser) {
      flushTurn();
      const rawContent = isAntigravityUser
        ? String(row.content || "")
        : extractClaudeMessageText((row.message as Record<string, unknown>).content);
      const cleaned = cleanUserQueryForTransport(rawContent);
      if (!cleaned.text) {
        pendingUser = null;
        lastFinalReply = "";
        continue;
      }
      pendingUser = {
        stepKey: typeof row.step_index === "number" ? String(row.step_index) : String(i),
        createdAt: String(row.created_at || row.timestamp || new Date().toISOString()),
        query: cleaned.text,
        hasAttachment: cleaned.hasAttachment
      };
      lastFinalReply = "";
      continue;
    }

    if (!pendingUser) continue;

    const isAntigravityFinalModel =
      source === "MODEL" &&
      (type === "PLANNER_RESPONSE" || type === "MODEL_RESPONSE") &&
      (!Array.isArray(row.tool_calls) || row.tool_calls.length === 0) &&
      typeof row.content === "string" &&
      row.content.trim().length > 0;

    if (isAntigravityFinalModel) {
      lastFinalReply = String(row.content);
      continue;
    }

    if (type === "assistant" && row.message && typeof row.message === "object") {
      const msg = row.message as Record<string, unknown>;
      const contentArr = Array.isArray(msg.content) ? msg.content : [];
      const hasToolUse = contentArr.some(
        (b) => b && typeof b === "object" && (b as { type?: string }).type === "tool_use"
      );
      if (!hasToolUse) {
        const txt = extractClaudeMessageText(msg.content);
        if (txt.trim()) lastFinalReply = txt;
      }
    }
  }

  flushTurn();
  return turns.slice(-maxTurns);
}

/** 从插件 `Stop` 钩子标准输入载荷与只读轨迹中抽取最新已完成的 `(Q, 瘦身 A)` 轮次 */
export function extractLatestTurnFromHookPayload(
  payload: Record<string, unknown>
): PersonaDialogueTurn | null {
  if (!payload || typeof payload !== "object") return null;
  if (String(payload.hookEventName || "") !== "Stop") return null;
  if (String(payload.terminationReason || "") !== "NO_TOOL_CALL") return null;
  if (payload.fullyIdle === false) return null;

  const sessionId = String(payload.conversationId || payload.session_id || "default").slice(0, 36);
  const cwd = typeof payload.cwd === "string" ? payload.cwd : undefined;
  const rawPath = typeof payload.transcriptPath === "string" ? payload.transcriptPath.trim() : "";

  if (rawPath) {
    const dir = path.dirname(rawPath);
    const fullCandidate = path.join(dir, "transcript_full.jsonl");
    const targetPath = fs.existsSync(rawPath)
      ? rawPath
      : fs.existsSync(fullCandidate)
        ? fullCandidate
        : "";
    if (targetPath) {
      for (const windowBytes of [TRANSCRIPT_TAIL_BYTES, 768 * 1024, 1536 * 1024]) {
        try {
          const tail = readTailUtf8(targetPath, windowBytes);
          const turns = extractTurnsFromTranscriptTail(tail, { sessionId, cwd, maxTurns: 3 });
          if (turns.length > 0) {
            return turns[turns.length - 1];
          }
          if (fs.statSync(targetPath).size <= windowBytes) break;
        } catch {
          break;
        }
      }
    }
  }

  const lastInput = typeof payload.lastUserInput === "string" ? payload.lastUserInput : "";
  const cleaned = cleanUserQueryForTransport(lastInput);
  if (!cleaned.text) return null;

  return {
    turnId: `${sessionId}#ts-${Date.now()}`,
    sessionId,
    createdAt: new Date().toISOString(),
    workspaceLabel: cwd ? path.basename(path.resolve(cwd)) : undefined,
    workspaceStack: detectWorkspaceStack(cwd),
    ...(cleaned.hasAttachment ? { hasAttachment: true } : {}),
    userQuery: cleaned.text,
    assistantSummary: "",
    reflected: false
  };
}

function readStreamFile(filePath: string): PersonaDialogueTurn[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as PersonaDialogueTurn[]) : [];
  } catch {
    return [];
  }
}

function writeStreamFileAtomic(filePath: string, turns: PersonaDialogueTurn[]): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(turns, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, filePath);
}

function countAllPendingTurnsUnlocked(root: string): number {
  const dir = getPersonaStreamsDir(root);
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    total += readStreamFile(path.join(dir, entry.name)).filter((t) => !t.reflected).length;
  }
  return total;
}

export function countAllPendingDialogueTurns(root: string): number {
  return countAllPendingTurnsUnlocked(root);
}

/**
 * 写入一轮已完成对话切片并更新全局总待反刍计数（受跨进程锁保护，同一 turnId 幂等去重）。
 */
export function ingestDialogueTurn(
  root: string,
  turn: PersonaDialogueTurn,
  opts: { cwd?: string } = {}
): { recorded: boolean; reason?: string; pendingTurnCount: number; totalPendingCount: number } {
  const absRoot = path.resolve(root);
  const cfg = getPersonaConfig(absRoot);

  if (!cfg.enabled || cfg.mode === "off") {
    const currentTotal = countInboxLinesQuick(absRoot) + countAllPendingTurnsUnlocked(absRoot);
    return { recorded: false, reason: "persona_capture_disabled", pendingTurnCount: 0, totalPendingCount: currentTotal };
  }
  if (isWorkspaceExcluded(cfg, opts.cwd)) {
    const currentTotal = countInboxLinesQuick(absRoot) + countAllPendingTurnsUnlocked(absRoot);
    return { recorded: false, reason: "workspace_excluded", pendingTurnCount: 0, totalPendingCount: currentTotal };
  }
  if (!turn.userQuery.trim()) {
    const currentTotal = countInboxLinesQuick(absRoot) + countAllPendingTurnsUnlocked(absRoot);
    return { recorded: false, reason: "empty_user_query", pendingTurnCount: 0, totalPendingCount: currentTotal };
  }

  return withPersonaLock(absRoot, () => {
    ensureDataRepoGitignore(absRoot);
    const streamPath = path.join(getPersonaStreamsDir(absRoot), safeSessionFilename(turn.sessionId));
    const existing = readStreamFile(streamPath);

    const existingIdx = existing.findIndex((t) => t.turnId === turn.turnId);
    if (existingIdx >= 0) {
      const pendingTurnCount = countAllPendingTurnsUnlocked(absRoot);
      const totalPendingCount = countInboxLinesQuick(absRoot) + pendingTurnCount;
      return { recorded: false, reason: "duplicate_turn", pendingTurnCount, totalPendingCount };
    }

    const updated = [...existing, { ...turn, reflected: false }];
    const reflected = updated.filter((t) => t.reflected).slice(-MAX_OVERLAP_REFLECTED_TURNS);
    const pending = updated.filter((t) => !t.reflected).slice(-MAX_PENDING_TURNS_PER_SESSION);
    writeStreamFileAtomic(streamPath, [...reflected, ...pending]);

    const pendingTurnCount = countAllPendingTurnsUnlocked(absRoot);
    const totalPendingCount = countInboxLinesQuick(absRoot) + pendingTurnCount;
    const prevState = getPersonaRuntimeState(absRoot);
    if (prevState.pendingCount !== totalPendingCount) {
      savePersonaRuntimeState(absRoot, { pendingCount: totalPendingCount });
    }
    return { recorded: true, pendingTurnCount, totalPendingCount };
  });
}

export function listPendingDialogueBatches(root: string): SessionDialogueBatch[] {
  const dir = getPersonaStreamsDir(root);
  if (!fs.existsSync(dir)) return [];
  const batches: SessionDialogueBatch[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const all = readStreamFile(path.join(dir, entry.name));
    const pendingTurns = all.filter((t) => !t.reflected);
    if (pendingTurns.length === 0) continue;
    const overlapTurns = all.filter((t) => t.reflected).slice(-MAX_OVERLAP_REFLECTED_TURNS);
    batches.push({
      sessionId: pendingTurns[0].sessionId || entry.name.replace(/\.json$/, ""),
      overlapTurns,
      pendingTurns
    });
  }
  return batches.sort((a, b) =>
    String(a.pendingTurns[0]?.createdAt || "").localeCompare(String(b.pendingTurns[0]?.createdAt || ""))
  );
}

export function listAllPendingDialogueTurns(root: string): PersonaDialogueTurn[] {
  return listPendingDialogueBatches(root)
    .flatMap((b) => b.pendingTurns)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function markDialogueTurnsReflected(root: string, processedTurnIds: Set<string>): number {
  if (processedTurnIds.size === 0) return countAllPendingTurnsUnlocked(root);
  const absRoot = path.resolve(root);
  const dir = getPersonaStreamsDir(absRoot);
  if (!fs.existsSync(dir)) return 0;

  return withPersonaLock(absRoot, () => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const fp = path.join(dir, entry.name);
      const turns = readStreamFile(fp);
      let changed = false;
      const next = turns.map((t) => {
        if (!t.reflected && processedTurnIds.has(t.turnId)) {
          changed = true;
          return { ...t, reflected: true };
        }
        return t;
      });
      if (!changed) continue;
      const reflected = next.filter((t) => t.reflected).slice(-MAX_OVERLAP_REFLECTED_TURNS);
      const pending = next.filter((t) => !t.reflected);
      writeStreamFileAtomic(fp, [...reflected, ...pending]);
    }
    return countAllPendingTurnsUnlocked(absRoot);
  });
}

export function deletePendingDialogueTurn(root: string, turnId: string): number {
  const absRoot = path.resolve(root);
  const dir = getPersonaStreamsDir(absRoot);
  if (!fs.existsSync(dir)) return 0;

  return withPersonaLock(absRoot, () => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const fp = path.join(dir, entry.name);
      const turns = readStreamFile(fp);
      const filtered = turns.filter((t) => t.turnId !== turnId);
      if (filtered.length !== turns.length) {
        writeStreamFileAtomic(fp, filtered);
      }
    }
    const pendingTurns = countAllPendingTurnsUnlocked(absRoot);
    const totalPending = countInboxLinesQuick(absRoot) + pendingTurns;
    savePersonaRuntimeState(absRoot, { pendingCount: totalPending });
    return totalPending;
  });
}

export function clearAllPendingDialogueTurns(root: string): void {
  const absRoot = path.resolve(root);
  const dir = getPersonaStreamsDir(absRoot);
  if (!fs.existsSync(dir)) return;

  withPersonaLock(absRoot, () => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const fp = path.join(dir, entry.name);
      const keptReflected = readStreamFile(fp)
        .filter((t) => t.reflected)
        .slice(-MAX_OVERLAP_REFLECTED_TURNS);
      if (keptReflected.length === 0) {
        fs.rmSync(fp, { force: true });
      } else {
        writeStreamFileAtomic(fp, keptReflected);
      }
    }
  });
}
