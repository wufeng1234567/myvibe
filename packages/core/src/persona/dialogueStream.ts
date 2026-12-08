/**
 * 持续对话问答流搬运与滑窗游标管理模块：
 * - 从宿主只读轨迹末尾抽取干净的 `(完整提问 Q, 瘦身正式回复 A)`，剔除 95% 工具调用与思考过程噪音
 * - 按会话持久化存储至 `persona-streams/<session>.json`，反刍后保留最近 2 轮作上下文衔接锚点
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { detectWorkspaceStack } from "../bricks/recall.js";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import type { PersonaDialogueTurn } from "../schemas/index.js";
import { extractSafeMentionedBasenames, upsertDialogueHistoryTurn } from "./dialogueHistory.js";
import {
  getPersonaConfig,
  getPersonaRuntimeState,
  isWorkspaceExcluded,
  redactCredentialPhrases,
  redactObservationText,
  savePersonaRuntimeState,
  withPersonaLock
} from "./personaConfig.js";

const MAX_FULL_REPLY_CACHE = 200;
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

const STREAMS_DIR_NAME = "persona-streams";
const ATTACHMENTS_DIR_NAME = "attachments";
const MAX_OVERLAP_REFLECTED_TURNS = 2;
const MAX_PENDING_TURNS_PER_SESSION = 18;
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_TURN = 24;
const SAFE_ATTACHMENT_NAME_RE = /^[a-f0-9]{12,40}\.(png|jpg|webp|gif|bmp)$/i;
const TRANSCRIPT_TAIL_BYTES = 192 * 1024;

export interface SessionDialogueBatch {
  sessionId: string;
  overlapTurns: PersonaDialogueTurn[];
  pendingTurns: PersonaDialogueTurn[];
}

export function getPersonaStreamsDir(root: string): string {
  return path.join(path.resolve(root), STREAMS_DIR_NAME);
}

export function getPersonaAttachmentsDir(root: string): string {
  return path.join(getPersonaStreamsDir(root), ATTACHMENTS_DIR_NAME);
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp"
};

function detectImageMagic(buf: Buffer): { ext: string; mimeType: string } | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: ".png", mimeType: "image/png" };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: ".jpg", mimeType: "image/jpeg" };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { ext: ".webp", mimeType: "image/webp" };
  }
  if (
    buf.length >= 6 &&
    (buf.subarray(0, 6).toString("ascii") === "GIF87a" || buf.subarray(0, 6).toString("ascii") === "GIF89a")
  ) {
    return { ext: ".gif", mimeType: "image/gif" };
  }
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
    return { ext: ".bmp", mimeType: "image/bmp" };
  }
  return null;
}

/** 严格按 hex-hash basename 解析受控图片附件（防止路径穿越与任意文件读取） */
export function resolvePersonaAttachmentFile(
  root: string,
  fileName: string
): { exists: boolean; resolvedPath: string; mimeType: string; ext: string } {
  const clean = String(fileName || "").trim();
  if (!SAFE_ATTACHMENT_NAME_RE.test(clean)) {
    return { exists: false, resolvedPath: "", mimeType: "application/octet-stream", ext: "" };
  }
  const dir = path.resolve(getPersonaAttachmentsDir(root));
  const resolvedPath = path.resolve(dir, clean);
  if (path.dirname(resolvedPath) !== dir) {
    return { exists: false, resolvedPath: "", mimeType: "application/octet-stream", ext: "" };
  }
  try {
    if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
      return { exists: false, resolvedPath: "", mimeType: "application/octet-stream", ext: "" };
    }
  } catch {
    return { exists: false, resolvedPath: "", mimeType: "application/octet-stream", ext: "" };
  }
  const ext = path.extname(clean).toLowerCase();
  return {
    exists: true,
    resolvedPath,
    mimeType: IMAGE_MIME_BY_EXT[ext] || "application/octet-stream",
    ext
  };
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

function normalizeCandidateAttachmentPath(raw: string): string {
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
    /^(?:<system-reminder>|<CONTEXT_SUMMARY>|\[plan review|<automated_reminder>|#\s*Milestone Continuation\b)/i.test(text) ||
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

  // 跳过里程碑压缩注入的系统上下文，不当成用户真实提问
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
    reqMatch ? `${body}\n${raw.match(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/i)?.[0] || ""}` : body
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

function stagePersonaAttachmentsUnlocked(root: string, candidates?: string[]): string[] {
  if (!candidates || candidates.length === 0) return [];
  const staged: string[] = [];
  const seenNames = new Set<string>();
  const attDir = getPersonaAttachmentsDir(root);

  for (const raw of candidates) {
    if (staged.length >= MAX_ATTACHMENTS_PER_TURN) break;
    const item = String(raw || "").trim();
    if (!item) continue;

    if (SAFE_ATTACHMENT_NAME_RE.test(item)) {
      if (!seenNames.has(item) && resolvePersonaAttachmentFile(root, item).exists) {
        seenNames.add(item);
        staged.push(item);
      }
      continue;
    }

    const srcPath = normalizeCandidateAttachmentPath(item);
    if (!srcPath) continue;
    try {
      if (!fs.existsSync(srcPath)) continue;
      const stat = fs.statSync(srcPath);
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_ATTACHMENT_BYTES) continue;
      const buf = fs.readFileSync(srcPath);
      const magic = detectImageMagic(buf);
      if (!magic) continue;

      const hash = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 16);
      const safeName = `${hash}${magic.ext}`;
      fs.mkdirSync(attDir, { recursive: true });
      const destPath = path.join(attDir, safeName);
      if (!fs.existsSync(destPath)) {
        fs.writeFileSync(destPath, buf);
      }
      if (!seenNames.has(safeName)) {
        seenNames.add(safeName);
        staged.push(safeName);
      }
    } catch {
      // 忽略不可读或已失效的宿主机临时截图路径
    }
  }
  return staged;
}

function pruneOrphanPersonaAttachmentsUnlocked(root: string): void {
  const streamsDir = getPersonaStreamsDir(root);
  const attDir = getPersonaAttachmentsDir(root);
  if (!fs.existsSync(attDir)) return;

  const referenced = new Set<string>();
  if (fs.existsSync(streamsDir)) {
    for (const entry of fs.readdirSync(streamsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      for (const turn of readStreamFile(path.join(streamsDir, entry.name))) {
        if (!Array.isArray(turn.attachments)) continue;
        for (const name of turn.attachments) {
          if (SAFE_ATTACHMENT_NAME_RE.test(name)) referenced.add(name);
        }
      }
    }
  }

  for (const entry of fs.readdirSync(attDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!referenced.has(entry.name)) {
      fs.rmSync(path.join(attDir, entry.name), { force: true });
    }
  }
}

/**
 * 写入一轮已完成对话切片并更新全局总待反刍计数（受跨进程锁保护，同一 turnId 幂等去重）。
 */
export function ingestDialogueTurn(
  root: string,
  turn: PersonaDialogueTurn,
  opts: { cwd?: string; attachmentPaths?: string[]; fullAssistantReply?: string } = {}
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

    const staged = stagePersonaAttachmentsUnlocked(absRoot, [
      ...(turn.attachments || []),
      ...(opts.attachmentPaths || [])
    ]);
    const sanitizedTurn: PersonaDialogueTurn = {
      turnId: turn.turnId,
      sessionId: turn.sessionId,
      createdAt: turn.createdAt,
      ...(turn.sourceAgent ? { sourceAgent: String(turn.sourceAgent).slice(0, 40) } : {}),
      ...(turn.workspaceLabel ? { workspaceLabel: turn.workspaceLabel } : {}),
      workspaceStack: Array.isArray(turn.workspaceStack) ? turn.workspaceStack : [],
      ...(turn.hasAttachment || staged.length > 0 ? { hasAttachment: true } : {}),
      ...(staged.length > 0 ? { attachments: staged } : {}),
      ...(Array.isArray(turn.mentionedFiles) && turn.mentionedFiles.length > 0
        ? { mentionedFiles: turn.mentionedFiles.slice(0, 12) }
        : {}),
      userQuery: turn.userQuery,
      assistantSummary: turn.assistantSummary || "",
      reflected: false
    };

    const fullAssistantReply = opts.fullAssistantReply || fullReplyCacheByTurnId.get(turn.turnId);
    const syncToPermanentHistory = (targetTurn: PersonaDialogueTurn) => {
      try {
        upsertDialogueHistoryTurn(absRoot, targetTurn, {
          cwd: opts.cwd,
          fullAssistantReply
        });
      } catch {
        // 永久对话索引异常不阻断主搬运与画像流程
      }
    };

    const existingIdx = existing.findIndex((t) => t.turnId === turn.turnId);
    if (existingIdx >= 0) {
      const prev = existing[existingIdx];
      let patched = false;
      const nextItem: PersonaDialogueTurn = { ...prev };
      if (!prev.sourceAgent && sanitizedTurn.sourceAgent) {
        nextItem.sourceAgent = sanitizedTurn.sourceAgent;
        patched = true;
      }
      if (!prev.assistantSummary && sanitizedTurn.assistantSummary) {
        nextItem.assistantSummary = sanitizedTurn.assistantSummary;
        patched = true;
      }
      if ((!prev.attachments || prev.attachments.length === 0) && staged.length > 0) {
        nextItem.attachments = staged;
        nextItem.hasAttachment = true;
        patched = true;
      }
      if ((!prev.mentionedFiles || prev.mentionedFiles.length === 0) && sanitizedTurn.mentionedFiles) {
        nextItem.mentionedFiles = sanitizedTurn.mentionedFiles;
        patched = true;
      }
      if (patched) {
        existing[existingIdx] = nextItem;
        writeStreamFileAtomic(streamPath, existing);
        pruneOrphanPersonaAttachmentsUnlocked(absRoot);
        syncToPermanentHistory(nextItem);
      }
      const pendingTurnCount = countAllPendingTurnsUnlocked(absRoot);
      const totalPendingCount = countInboxLinesQuick(absRoot) + pendingTurnCount;
      return { recorded: false, reason: "duplicate_turn", pendingTurnCount, totalPendingCount };
    }

    const updated = [...existing, sanitizedTurn];
    const reflected = updated.filter((t) => t.reflected).slice(-MAX_OVERLAP_REFLECTED_TURNS);
    const pending = updated.filter((t) => !t.reflected).slice(-MAX_PENDING_TURNS_PER_SESSION);
    writeStreamFileAtomic(streamPath, [...reflected, ...pending]);
    pruneOrphanPersonaAttachmentsUnlocked(absRoot);
    syncToPermanentHistory(sanitizedTurn);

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
    pruneOrphanPersonaAttachmentsUnlocked(absRoot);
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
    pruneOrphanPersonaAttachmentsUnlocked(absRoot);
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
    pruneOrphanPersonaAttachmentsUnlocked(absRoot);
  });
}

/**
 * 清理历史已落盘的污染数据：剔除合成系统提示轮次、对残留文本重新脱敏，
 * 并抹除 persona-last-trace.json 中的明文口令（不截断 userPrompt）。
 */
export function sanitizeStoredPersonaStreams(root: string): { removedTurns: number; redactedTurns: number } {
  const absRoot = path.resolve(root);
  const result = { removedTurns: 0, redactedTurns: 0 };
  if (!fs.existsSync(absRoot)) return result;

  return withPersonaLock(absRoot, () => {
    const dir = getPersonaStreamsDir(absRoot);
    let streamsChanged = false;

    if (fs.existsSync(dir)) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        const fp = path.join(dir, entry.name);
        try {
          const turns = readStreamFile(fp);
          if (turns.length === 0) continue;
          let fileChanged = false;
          const kept: PersonaDialogueTurn[] = [];
          for (const t of turns) {
            if (isSyntheticSystemQuery(String(t.userQuery || ""))) {
              result.removedTurns += 1;
              fileChanged = true;
              continue;
            }
            const nextQuery = redactObservationText(String(t.userQuery || ""), 780);
            const nextSummary = redactObservationText(String(t.assistantSummary || ""), 360);
            if (nextQuery !== t.userQuery || nextSummary !== (t.assistantSummary || "")) {
              result.redactedTurns += 1;
              fileChanged = true;
              kept.push({ ...t, userQuery: nextQuery, assistantSummary: nextSummary });
            } else {
              kept.push(t);
            }
          }
          if (!fileChanged) continue;
          streamsChanged = true;
          if (kept.length === 0) {
            fs.rmSync(fp, { force: true });
          } else {
            writeStreamFileAtomic(fp, kept);
          }
        } catch {
          // 单个流文件异常不阻断其余清理
        }
      }
    }

    if (streamsChanged) {
      pruneOrphanPersonaAttachmentsUnlocked(absRoot);
      const totalPending = countInboxLinesQuick(absRoot) + countAllPendingTurnsUnlocked(absRoot);
      if (getPersonaRuntimeState(absRoot).pendingCount !== totalPending) {
        savePersonaRuntimeState(absRoot, { pendingCount: totalPending });
      }
    }

    const tracePath = path.join(absRoot, "persona-last-trace.json");
    if (fs.existsSync(tracePath)) {
      try {
        const trace = JSON.parse(fs.readFileSync(tracePath, "utf8")) as Record<string, unknown>;
        if (trace && typeof trace === "object" && typeof trace.userPrompt === "string") {
          const scrubbed = redactCredentialPhrases(trace.userPrompt);
          if (scrubbed !== trace.userPrompt) {
            trace.userPrompt = scrubbed;
            const tmpPath = `${tracePath}.${process.pid}.tmp`;
            fs.writeFileSync(tmpPath, `${JSON.stringify(trace, null, 2)}\n`, "utf8");
            fs.renameSync(tmpPath, tracePath);
          }
        }
      } catch {
        // 轨迹文件损坏时忽略
      }
    }

    return result;
  });
}
