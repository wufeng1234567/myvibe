/**
 * 持续对话轨迹解析、提示注入过滤与问答切片瘦身子模块：
 * - 从 Antigravity / Claude Code JSONL 尾窗或插件 `Stop` 钩子载荷中抽取完整 `(提问 Q, 瘦身回复 A)`
 * - 基于零环叶子模块 `workspaceDetect` 与 `fsAtomic.readTailUtf8` 实现零循环依赖解析
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { detectWorkspaceStack } from "../bricks/workspaceDetect.js";
import type { PersonaDialogueTurn } from "../schemas/index.js";
import { readTailUtf8 } from "../utils/fsAtomic.js";
import { extractSafeMentionedBasenames } from "./dialogueHistory.js";
import { redactObservationText } from "./personaConfig.js";

const MAX_FULL_REPLY_CACHE = 200;
export const MAX_ATTACHMENTS_PER_TURN = 24;
const TRANSCRIPT_TAIL_BYTES = 192 * 1024;

const fullReplyCacheByTurnId = new Map<string, string>();

export function cacheFullReplyForTurn(turnId: string, rawReply: string): void {
  const clean = slimAssistantReplyForTransport(rawReply, 1200);
  if (!turnId || !clean) return;
  if (fullReplyCacheByTurnId.size >= MAX_FULL_REPLY_CACHE) {
    const oldest = fullReplyCacheByTurnId.keys().next().value;
    if (oldest) fullReplyCacheByTurnId.delete(oldest);
  }
  fullReplyCacheByTurnId.set(turnId, clean);
}

export function getCachedFullReply(turnId: string): string | undefined {
  return fullReplyCacheByTurnId.get(turnId);
}

export function normalizeCandidateAttachmentPath(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (/^file:\/\//i.test(trimmed)) {
    try {
      return fileURLToPath(trimmed);
    } catch {
      return decodeURIComponent(trimmed.replace(/^file:\/\/\/?/i, ""));
    }
  }
  return trimmed;
}

function collectMetadataAttachmentPaths(rawInput: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const addCandidate = (candidate: string) => {
    const normalized = normalizeCandidateAttachmentPath(candidate);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    out.push(normalized);
  };

  const metaBlocks = rawInput.match(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi) || [];
  for (const block of metaBlocks) {
    const lineRe = /^\s*-\s+((?:[A-Za-z]:[\\/]|\/)[^\r\n]+?\.(?:png|jpe?g|webp|gif|bmp))\s*$/gim;
    let m: RegExpExecArray | null;
    while ((m = lineRe.exec(block)) !== null) {
      addCandidate(m[1]);
      if (out.length >= MAX_ATTACHMENTS_PER_TURN) return out;
    }
    const fileUrlRe = /file:\/\/\/((?:[A-Za-z]:\/|\/)[^\s)\r\n]+?\.(?:png|jpe?g|webp|gif|bmp))/gi;
    while ((m = fileUrlRe.exec(block)) !== null) {
      addCandidate(`file:///${m[1]}`);
      if (out.length >= MAX_ATTACHMENTS_PER_TURN) return out;
    }
  }
  return out;
}

/** 判定是否为宿主/运行时注入的合成系统提示（非用户真实提问） */
export function isSyntheticSystemQuery(raw: string): boolean {
  const text = String(raw || "").trim();
  if (!text) return false;
  return (
    /^(?:<system-reminder>|<CONTEXT_SUMMARY>|\[plan review|<automated_reminder>|#\s*Milestone Continuation\b)/i.test(
      text
    ) ||
    /^\[MYVIBE_DELEGATE\b/i.test(text) ||
    /^Current runtime context\.\s+This snapshot supersedes/i.test(text) ||
    /^Time sampled while preparing turn\s+\d+/i.test(text) ||
    /^(?:\[MNEMON\]|MNEMON RUNTIME MEMORY SNAPSHOT\b|\[dsh-mnemon:)/i.test(text) ||
    /^Please resume from where the task was interrupted\b/i.test(text)
  );
}

/** 清洗用户原始提问，剥离宿主注入标签并折叠大段粘贴代码/报错，同时安全提取提及文件名 */
export function cleanUserQueryForTransport(rawInput: string): {
  text: string;
  hasAttachment: boolean;
  attachmentPaths: string[];
  mentionedFiles: string[];
} {
  const raw = String(rawInput || "");
  if (!raw.trim()) return { text: "", hasAttachment: false, attachmentPaths: [], mentionedFiles: [] };

  const attachmentPaths = collectMetadataAttachmentPaths(raw);
  const hasAttachment =
    attachmentPaths.length > 0 || /uploaded\s+\d+\s+image|path:\s*file:\/\/\/|\.user_uploaded/i.test(raw);

  if (/^#\s*Milestone Continuation\b/i.test(raw.trim()) || /<CONTEXT_SUMMARY>/i.test(raw)) {
    return { text: "", hasAttachment, attachmentPaths, mentionedFiles: [] };
  }

  let body = raw;
  const reqMatch = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (reqMatch) {
    body = reqMatch[1];
  } else {
    body = body
      .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
      .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, "")
      .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, "")
      .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, "");
  }
  if (isSyntheticSystemQuery(body)) {
    return { text: "", hasAttachment, attachmentPaths, mentionedFiles: [] };
  }

  const mentionedFiles = extractSafeMentionedBasenames(
    reqMatch
      ? `${body}\n${raw.match(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/i)?.[0] || ""}`
      : body
  );

  body = body.replace(/```[\s\S]*?```/g, (block) => {
    const lineCount = block.split(/\r?\n/).length;
    return lineCount > 6 ? "[代码片段已省略]" : block;
  });

  return {
    text: redactObservationText(body, 780),
    hasAttachment,
    attachmentPaths,
    mentionedFiles
  };
}

/** 瘦身 AI 最终正式回复：剔除代码块与文件路径链接，仅作背景参照避免喧宾夺主 */
export function slimAssistantReplyForTransport(rawReply: string, maxLen = 360): string {
  const cleaned = String(rawReply || "")
    .replace(/```[\s\S]*?```/g, "[代码块已省略]")
    .replace(/\[([^\]]+)\]\(file:\/\/\/[^)]+\)/g, "$1")
    .trim();
  return redactObservationText(cleaned, maxLen);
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
  let pendingUser: {
    stepKey: string;
    createdAt: string;
    query: string;
    hasAttachment: boolean;
    attachmentPaths: string[];
    mentionedFiles: string[];
  } | null = null;
  let lastFinalReply = "";

  const flushTurn = () => {
    if (!pendingUser || !pendingUser.query) return;
    const hasAttachment = pendingUser.hasAttachment || pendingUser.attachmentPaths.length > 0;
    const turnId = `${sessionId}#${pendingUser.stepKey}`;
    cacheFullReplyForTurn(turnId, lastFinalReply);
    turns.push({
      turnId,
      sessionId,
      createdAt: pendingUser.createdAt,
      workspaceLabel,
      workspaceStack,
      ...(hasAttachment ? { hasAttachment: true } : {}),
      ...(pendingUser.attachmentPaths.length > 0 ? { attachments: pendingUser.attachmentPaths } : {}),
      ...(pendingUser.mentionedFiles.length > 0 ? { mentionedFiles: pendingUser.mentionedFiles } : {}),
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
      const mediaPaths: string[] = [...cleaned.attachmentPaths];
      if (Array.isArray(row.media)) {
        for (const item of row.media) {
          if (!item || typeof item !== "object") continue;
          const m = item as Record<string, unknown>;
          const candidate =
            typeof m.uri === "string" ? m.uri : typeof m.path === "string" ? m.path : "";
          const norm = normalizeCandidateAttachmentPath(candidate);
          if (norm && !mediaPaths.includes(norm) && mediaPaths.length < MAX_ATTACHMENTS_PER_TURN) {
            mediaPaths.push(norm);
          }
        }
      }
      pendingUser = {
        stepKey: typeof row.step_index === "number" ? String(row.step_index) : String(i),
        createdAt: String(row.created_at || row.timestamp || new Date().toISOString()),
        query: cleaned.text,
        hasAttachment: cleaned.hasAttachment || mediaPaths.length > 0,
        attachmentPaths: mediaPaths,
        mentionedFiles: cleaned.mentionedFiles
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

  const hasAttachment = cleaned.hasAttachment || cleaned.attachmentPaths.length > 0;
  return {
    turnId: `${sessionId}#ts-${Date.now()}`,
    sessionId,
    createdAt: new Date().toISOString(),
    workspaceLabel: cwd ? path.basename(path.resolve(cwd)) : undefined,
    workspaceStack: detectWorkspaceStack(cwd),
    ...(hasAttachment ? { hasAttachment: true } : {}),
    ...(cleaned.attachmentPaths.length > 0 ? { attachments: cleaned.attachmentPaths } : {}),
    ...(cleaned.mentionedFiles.length > 0 ? { mentionedFiles: cleaned.mentionedFiles } : {}),
    userQuery: cleaned.text,
    assistantSummary: "",
    reflected: false
  };
}
