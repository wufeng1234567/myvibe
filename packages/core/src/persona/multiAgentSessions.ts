/**
 * 多编码 Agent 本地会话流增量采集器（DeepSeek Harness / WorkBuddy / Claude Code / Antigravity）：
 * - 基于 mtime + size 游标与固定尾窗读取实现毫秒级增量搬运，不全量解压超大历史文件
 * - 统一经过提示注入清洗与密钥脱敏后写入 `persona-streams/`，打通跨 Agent 习惯闭环
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { detectWorkspaceStack } from "../bricks/recall.js";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import type { MultiAgentSyncReport, PersonaDialogueTurn } from "../schemas/index.js";
import {
  cacheFullReplyForTurn,
  cleanUserQueryForTransport,
  extractTurnsFromTranscriptTail,
  getPersonaStreamsDir,
  ingestDialogueTurn,
  isSyntheticSystemQuery,
  sanitizeStoredPersonaStreams,
  slimAssistantReplyForTransport
} from "./dialogueStream.js";
import { getPersonaConfig, isWorkspaceExcluded } from "./personaConfig.js";

const DEFAULT_MAX_AGE_DAYS = 14;
const DEFAULT_MAX_FILES_PER_AGENT = 10;
const DSH_HEADER_WINDOW_BYTES = 8 * 1024;
const TAIL_WINDOW_BYTES = 384 * 1024;
const CLAUDE_HISTORY_WINDOW_BYTES = 128 * 1024;
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

interface SessionCursorRecord {
  mtimeMs: number;
  size: number;
}

const CURSOR_SCHEMA_VERSION = 2;

interface CursorStoreFile {
  schemaVersion: number;
  entries: Record<string, SessionCursorRecord>;
}

type CursorStore = Record<string, SessionCursorRecord>;

interface CandidateSessionFile {
  filePath: string;
  mtimeMs: number;
  size: number;
}

function getCursorFilePath(root: string): string {
  // 存放在子目录 `cursors/` 下，避免被 `dialogueStream.ts` 仅扫描顶层 `.json` 会话文件误读
  return path.join(getPersonaStreamsDir(root), "cursors", "agent-sessions.json");
}

function isDshCursorKey(key: string): boolean {
  return /[\\/]\.dsh[\\/]/i.test(key);
}

/** 读取游标存储；旧版（无 schemaVersion=2）文件会丢弃 `.dsh` 游标，使 DSH 会话在严格过滤下重新扫描。 */
function loadCursorStore(root: string): { store: CursorStore; migrated: boolean } {
  const fp = getCursorFilePath(root);
  if (!fs.existsSync(fp)) return { store: {}, migrated: false };
  try {
    const raw = JSON.parse(fs.readFileSync(fp, "utf8")) as unknown;
    if (!raw || typeof raw !== "object") return { store: {}, migrated: true };
    const obj = raw as Record<string, unknown>;
    if (obj.schemaVersion === CURSOR_SCHEMA_VERSION && obj.entries && typeof obj.entries === "object") {
      return { store: { ...(obj.entries as CursorStore) }, migrated: false };
    }
    const legacy = obj as unknown as CursorStore;
    const store: CursorStore = {};
    for (const [key, rec] of Object.entries(legacy)) {
      if (isDshCursorKey(key)) continue;
      if (rec && typeof rec === "object" && typeof rec.mtimeMs === "number" && typeof rec.size === "number") {
        store[key] = { mtimeMs: rec.mtimeMs, size: rec.size };
      }
    }
    return { store, migrated: true };
  } catch {
    return { store: {}, migrated: true };
  }
}

function saveCursorStore(root: string, store: CursorStore): void {
  ensureDataRepoGitignore(root);
  const fp = getCursorFilePath(root);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const file: CursorStoreFile = { schemaVersion: CURSOR_SCHEMA_VERSION, entries: store };
  const tmpPath = `${fp}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, fp);
}

function normalizeCursorKey(fp: string): string {
  const abs = path.resolve(fp);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

function shouldSkipRawQuery(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  return (
    /^(?:<CONTEXT_SUMMARY>|\[plan review|<automated_reminder>)/i.test(trimmed) ||
    isSyntheticSystemQuery(trimmed)
  );
}

function extractTextBlocks(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (typeof item === "string") {
      parts.push(item);
    } else if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>;
      if (typeof obj.text === "string" && (!obj.type || obj.type === "text" || obj.type === "input_text")) {
        parts.push(obj.text);
      }
    }
  }
  return parts.join("\n").trim();
}

function toIsoTimestamp(raw: unknown, fallbackMs = Date.now()): string {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return new Date(raw).toISOString();
  }
  if (typeof raw === "string" && raw.trim()) {
    const t = Date.parse(raw);
    if (Number.isFinite(t)) return new Date(t).toISOString();
  }
  return new Date(fallbackMs).toISOString();
}

function readWindowTailUtf8(filePath: string, size: number, maxBytes = TAIL_WINDOW_BYTES): string {
  if (size <= 0) return "";
  const start = Math.max(0, size - maxBytes);
  const len = size - start;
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

function listRecentFiles(
  candidates: string[],
  cutoffMs: number,
  maxFiles: number
): CandidateSessionFile[] {
  const out: CandidateSessionFile[] = [];
  for (const fp of candidates) {
    try {
      const st = fs.statSync(fp);
      if (!st.isFile() || st.size <= 0 || st.mtimeMs < cutoffMs) continue;
      out.push({ filePath: fp, mtimeMs: st.mtimeMs, size: st.size });
    } catch {
      // 忽略权限受限或正在写入的文件
    }
  }
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out.slice(0, maxFiles);
}

/** 分帧解压 DSH 多帧串联的 Zstandard 流（仅取头部会话元信息与尾部窗口，控制内存与耗时） */
function decodeDshZstdFrames(filePath: string, size: number): Record<string, unknown>[] {
  if (typeof zlib.zstdDecompressSync !== "function" || size <= 0) return [];

  const readChunk = (fd: number, offset: number, length: number): Buffer => {
    const buf = Buffer.allocUnsafe(length);
    const n = fs.readSync(fd, buf, 0, length, offset);
    return buf.subarray(0, n);
  };

  let slices: Buffer[] = [];
  const fd = fs.openSync(filePath, "r");
  try {
    if (size <= DSH_HEADER_WINDOW_BYTES + TAIL_WINDOW_BYTES) {
      slices = [readChunk(fd, 0, size)];
    } else {
      slices = [
        readChunk(fd, 0, DSH_HEADER_WINDOW_BYTES),
        readChunk(fd, size - TAIL_WINDOW_BYTES, TAIL_WINDOW_BYTES)
      ];
    }
  } finally {
    fs.closeSync(fd);
  }

  const rows: Record<string, unknown>[] = [];
  for (const buf of slices) {
    const offsets: number[] = [];
    let pos = 0;
    while (pos < buf.length) {
      const idx = buf.indexOf(ZSTD_MAGIC, pos);
      if (idx === -1) break;
      offsets.push(idx);
      pos = idx + 4;
    }
    for (let i = 0; i < offsets.length; i += 1) {
      const end = i + 1 < offsets.length ? offsets[i + 1] : buf.length;
      const frame = buf.subarray(offsets[i], end);
      try {
        const text = zlib.zstdDecompressSync(frame).toString("utf8");
        for (const line of text.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const obj = JSON.parse(trimmed) as unknown;
            if (obj && typeof obj === "object") rows.push(obj as Record<string, unknown>);
          } catch {
            // 忽略截断行
          }
        }
      } catch {
        // 尾部窗口从中间切开的首帧可能不完整，静默跳过等待后续完整帧
      }
    }
  }
  return rows;
}

function parseDshSessionRows(rows: Record<string, unknown>[], fallbackId: string): {
  cwd?: string;
  turns: PersonaDialogueTurn[];
} {
  const sessionRow = rows.find((r) => r.type === "session");
  if (sessionRow) {
    if (sessionRow.isSeeded === true || Number(sessionRow.delegationDepth || 0) > 0) {
      return { cwd: typeof sessionRow.cwd === "string" ? sessionRow.cwd : undefined, turns: [] };
    }
  }

  const sessionId = String(sessionRow?.id || fallbackId || "dsh").slice(0, 36);
  const cwd = typeof sessionRow?.cwd === "string" ? sessionRow.cwd : undefined;
  const workspaceStack = detectWorkspaceStack(cwd);
  const workspaceLabel = cwd ? path.basename(path.resolve(cwd)) : undefined;

  const turns: PersonaDialogueTurn[] = [];
  let pendingUser: {
    key: string;
    createdAt: string;
    query: string;
    hasAttachment: boolean;
    mentionedFiles: string[];
  } | null = null;
  let lastReply = "";

  const flush = () => {
    if (!pendingUser || !pendingUser.query) return;
    const hash = crypto
      .createHash("sha1")
      .update(`${sessionId}:${pendingUser.key}:${pendingUser.query.slice(0, 80)}`)
      .digest("hex")
      .slice(0, 12);
    const turnId = `turn-dsh-${hash}`;
    cacheFullReplyForTurn(turnId, lastReply);
    turns.push({
      turnId,
      sessionId,
      createdAt: pendingUser.createdAt,
      sourceAgent: "deepseek-harness",
      ...(workspaceLabel ? { workspaceLabel } : {}),
      workspaceStack,
      ...(pendingUser.hasAttachment ? { hasAttachment: true } : {}),
      ...(pendingUser.mentionedFiles.length > 0 ? { mentionedFiles: pendingUser.mentionedFiles } : {}),
      userQuery: pendingUser.query,
      assistantSummary: slimAssistantReplyForTransport(lastReply),
      reflected: false
    });
    pendingUser = null;
    lastReply = "";
  };

  for (const row of rows) {
    const t = String(row.type || "");
    if (t === "user/message") {
      flush();
      const data = row.data && typeof row.data === "object" ? (row.data as Record<string, unknown>) : {};
      const src = data.source;
      if (src && typeof src === "object") {
        const kind = (src as Record<string, unknown>).kind;
        if (typeof kind === "string" && kind.trim() !== "" && kind !== "user") {
          pendingUser = null;
          lastReply = "";
          continue;
        }
      }
      const rawText = extractTextBlocks(data.content);
      const cleaned = cleanUserQueryForTransport(rawText);
      if (!cleaned.text || isSyntheticSystemQuery(cleaned.text) || shouldSkipRawQuery(cleaned.text)) {
        pendingUser = null;
        lastReply = "";
        continue;
      }
      pendingUser = {
        key: String(data.id || row.seq || turns.length),
        createdAt: toIsoTimestamp(row.time),
        query: cleaned.text,
        hasAttachment: cleaned.hasAttachment,
        mentionedFiles: cleaned.mentionedFiles
      };
      lastReply = "";
      continue;
    }

    if (t === "assistant/message" && pendingUser) {
      const data = row.data && typeof row.data === "object" ? (row.data as Record<string, unknown>) : {};
      let reply = "";
      if (data.message && typeof data.message === "object") {
        reply = extractTextBlocks((data.message as Record<string, unknown>).content);
      }
      if (!reply && Array.isArray(data.stream)) {
        reply = data.stream
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
          .map((s) => (typeof s.chunk === "string" ? s.chunk : typeof s.text === "string" ? s.text : ""))
          .join("");
      }
      if (reply.trim()) lastReply = reply;
    }
  }

  flush();
  return { cwd, turns: turns.slice(-6) };
}

function parseWorkBuddyJsonl(rawJsonl: string, fallbackId: string): {
  cwd?: string;
  turns: PersonaDialogueTurn[];
} {
  let detectedCwd: string | undefined;
  let detectedSessionId = fallbackId;
  const rows: Record<string, unknown>[] = [];
  for (const line of rawJsonl.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      rows.push(obj);
      if (!detectedCwd && typeof obj.cwd === "string" && obj.cwd.trim()) {
        detectedCwd = obj.cwd;
      }
      if (typeof obj.sessionId === "string" && obj.sessionId.trim()) {
        detectedSessionId = obj.sessionId;
      }
    } catch {
      // 忽略尾窗截断首行
    }
  }

  const sessionId = detectedSessionId.slice(0, 36) || "workbuddy";
  const workspaceStack = detectWorkspaceStack(detectedCwd);
  const workspaceLabel = detectedCwd ? path.basename(path.resolve(detectedCwd)) : undefined;

  const turns: PersonaDialogueTurn[] = [];
  let pendingUser: {
    key: string;
    createdAt: string;
    query: string;
    hasAttachment: boolean;
    mentionedFiles: string[];
  } | null = null;
  let lastReply = "";

  const flush = () => {
    if (!pendingUser || !pendingUser.query) return;
    const hash = crypto
      .createHash("sha1")
      .update(`${sessionId}:${pendingUser.key}:${pendingUser.query.slice(0, 80)}`)
      .digest("hex")
      .slice(0, 12);
    const turnId = `turn-wb-${hash}`;
    cacheFullReplyForTurn(turnId, lastReply);
    turns.push({
      turnId,
      sessionId,
      createdAt: pendingUser.createdAt,
      sourceAgent: "workbuddy",
      ...(workspaceLabel ? { workspaceLabel } : {}),
      workspaceStack,
      ...(pendingUser.hasAttachment ? { hasAttachment: true } : {}),
      ...(pendingUser.mentionedFiles.length > 0 ? { mentionedFiles: pendingUser.mentionedFiles } : {}),
      userQuery: pendingUser.query,
      assistantSummary: slimAssistantReplyForTransport(lastReply),
      reflected: false
    });
    pendingUser = null;
    lastReply = "";
  };

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.type !== "message") continue;
    const role = String(row.role || "");
    if (role === "user") {
      flush();
      const rawText = extractTextBlocks(row.content);
      if (shouldSkipRawQuery(rawText)) {
        pendingUser = null;
        lastReply = "";
        continue;
      }
      const cleaned = cleanUserQueryForTransport(rawText);
      if (!cleaned.text || shouldSkipRawQuery(cleaned.text)) {
        pendingUser = null;
        lastReply = "";
        continue;
      }
      pendingUser = {
        key: String(row.id || i),
        createdAt: toIsoTimestamp(row.timestamp),
        query: cleaned.text,
        hasAttachment: cleaned.hasAttachment,
        mentionedFiles: cleaned.mentionedFiles
      };
      lastReply = "";
      continue;
    }

    if (role === "assistant" && pendingUser) {
      const reply = extractTextBlocks(row.content);
      if (reply.trim()) lastReply = reply;
    }
  }

  flush();
  return { cwd: detectedCwd, turns: turns.slice(-6) };
}

function collectDshSessionFiles(homeDir: string): string[] {
  const base = path.join(homeDir, ".dsh", "sessions");
  if (!fs.existsSync(base)) return [];
  const out: string[] = [];
  for (const proj of fs.readdirSync(base, { withFileTypes: true })) {
    if (!proj.isDirectory()) continue;
    const projDir = path.join(base, proj.name);
    try {
      for (const sess of fs.readdirSync(projDir, { withFileTypes: true })) {
        if (!sess.isDirectory()) continue;
        const candidate = path.join(projDir, sess.name, "session.v4.jsonl.zstd");
        if (fs.existsSync(candidate)) out.push(candidate);
      }
    } catch {
      // 忽略异常目录
    }
  }
  return out;
}

function collectWorkBuddySessionFiles(homeDir: string): string[] {
  const base = path.join(homeDir, ".workbuddy", "projects");
  if (!fs.existsSync(base)) return [];
  const out: string[] = [];
  for (const proj of fs.readdirSync(base, { withFileTypes: true })) {
    if (!proj.isDirectory()) continue;
    const projDir = path.join(base, proj.name);
    try {
      for (const item of fs.readdirSync(projDir, { withFileTypes: true })) {
        if (item.isFile() && item.name.endsWith(".jsonl")) {
          out.push(path.join(projDir, item.name));
        }
      }
    } catch {
      // 忽略异常目录
    }
  }
  return out;
}

function collectClaudeProjectFiles(homeDir: string): string[] {
  const base = path.join(homeDir, ".claude", "projects");
  if (!fs.existsSync(base)) return [];
  const out: string[] = [];
  for (const proj of fs.readdirSync(base, { withFileTypes: true })) {
    if (!proj.isDirectory()) continue;
    const projDir = path.join(base, proj.name);
    try {
      for (const item of fs.readdirSync(projDir, { withFileTypes: true })) {
        if (item.isFile() && item.name.endsWith(".jsonl")) {
          out.push(path.join(projDir, item.name));
        }
      }
    } catch {
      // 忽略异常目录
    }
  }
  return out;
}

function collectAntigravityTranscriptFiles(homeDir: string): string[] {
  const base = path.join(homeDir, ".gemini", "antigravity", "brain");
  if (!fs.existsSync(base)) return [];
  const out: string[] = [];
  for (const conv of fs.readdirSync(base, { withFileTypes: true })) {
    if (!conv.isDirectory()) continue;
    const candidate = path.join(base, conv.name, ".system_generated", "logs", "transcript.jsonl");
    if (fs.existsSync(candidate)) out.push(candidate);
  }
  return out;
}

/**
 * 增量扫描本机 DeepSeek Harness / WorkBuddy / Claude Code / Antigravity 最近会话，
 * 将干净提问与瘦身回复统一导入 `persona-streams/`，实现跨 Agent 记忆闭环。
 */
export function syncLocalAgentSessions(
  root: string,
  opts: {
    homeDir?: string;
    maxAgeDays?: number;
    maxFilesPerAgent?: number;
    force?: boolean;
  } = {}
): MultiAgentSyncReport {
  const absRoot = path.resolve(root);
  try {
    sanitizeStoredPersonaStreams(absRoot);
  } catch {
    // 历史污染清理失败不阻断增量采集
  }
  const cfg = getPersonaConfig(absRoot);
  if (!cfg.enabled || cfg.mode === "off") {
    return { scannedFiles: 0, importedTurns: 0, byAgent: {} };
  }

  const homeDir = path.resolve(opts.homeDir || os.homedir());
  const maxAgeDays = Math.max(1, opts.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS);
  const maxFilesPerAgent = Math.max(1, opts.maxFilesPerAgent ?? DEFAULT_MAX_FILES_PER_AGENT);
  const cutoffMs = Date.now() - maxAgeDays * 86_400_000;
  const { store: cursors, migrated: cursorsMigrated } = loadCursorStore(absRoot);
  let cursorsChanged = cursorsMigrated;

  const report: MultiAgentSyncReport = {
    scannedFiles: 0,
    importedTurns: 0,
    byAgent: {}
  };

  const recordAgentTurn = (agentKey: string, turn: PersonaDialogueTurn, cwd?: string): void => {
    if (shouldSkipRawQuery(turn.userQuery)) return;
    if (cwd && isWorkspaceExcluded(cfg, cwd)) return;
    const res = ingestDialogueTurn(
      absRoot,
      { ...turn, sourceAgent: agentKey },
      { cwd }
    );
    if (res.recorded) {
      report.importedTurns += 1;
      report.byAgent[agentKey] = (report.byAgent[agentKey] || 0) + 1;
    }
  };

  const isUnchanged = (item: CandidateSessionFile): boolean => {
    if (opts.force) return false;
    const prev = cursors[normalizeCursorKey(item.filePath)];
    return Boolean(prev && prev.mtimeMs === item.mtimeMs && prev.size === item.size);
  };

  const updateCursor = (item: CandidateSessionFile): void => {
    cursors[normalizeCursorKey(item.filePath)] = { mtimeMs: item.mtimeMs, size: item.size };
    cursorsChanged = true;
  };

  // 1. DeepSeek Harness (.dsh/sessions/*/*/session.v4.jsonl.zstd)
  for (const item of listRecentFiles(collectDshSessionFiles(homeDir), cutoffMs, maxFilesPerAgent)) {
    if (isUnchanged(item)) continue;
    report.scannedFiles += 1;
    try {
      const rows = decodeDshZstdFrames(item.filePath, item.size);
      const fallbackId = path.basename(path.dirname(item.filePath));
      const { cwd, turns } = parseDshSessionRows(rows, fallbackId);
      for (const t of turns) recordAgentTurn("deepseek-harness", t, cwd);
      updateCursor(item);
    } catch {
      // 忽略异常损坏会话文件
    }
  }

  // 2. WorkBuddy (.workbuddy/projects/*/*.jsonl)
  for (const item of listRecentFiles(collectWorkBuddySessionFiles(homeDir), cutoffMs, maxFilesPerAgent)) {
    if (isUnchanged(item)) continue;
    report.scannedFiles += 1;
    try {
      const tail = readWindowTailUtf8(item.filePath, item.size, TAIL_WINDOW_BYTES);
      const fallbackId = path.basename(item.filePath, ".jsonl");
      const { cwd, turns } = parseWorkBuddyJsonl(tail, fallbackId);
      for (const t of turns) recordAgentTurn("workbuddy", t, cwd);
      updateCursor(item);
    } catch {
      // 忽略异常日志文件
    }
  }

  // 3. Claude Code (.claude/projects/*/*.jsonl + .claude/history.jsonl)
  const seenClaudeSessions = new Set<string>();
  for (const item of listRecentFiles(collectClaudeProjectFiles(homeDir), cutoffMs, maxFilesPerAgent)) {
    if (isUnchanged(item)) continue;
    report.scannedFiles += 1;
    try {
      const tail = readWindowTailUtf8(item.filePath, item.size, TAIL_WINDOW_BYTES);
      const sessionId = path.basename(item.filePath, ".jsonl");
      seenClaudeSessions.add(sessionId);
      const turns = extractTurnsFromTranscriptTail(tail, { sessionId, maxTurns: 6 });
      for (const t of turns) recordAgentTurn("claude-code", t);
      updateCursor(item);
    } catch {
      // 忽略异常日志
    }
  }

  const claudeHistory = path.join(homeDir, ".claude", "history.jsonl");
  if (fs.existsSync(claudeHistory)) {
    try {
      const st = fs.statSync(claudeHistory);
      const histItem: CandidateSessionFile = { filePath: claudeHistory, mtimeMs: st.mtimeMs, size: st.size };
      if (st.isFile() && st.size > 0 && st.mtimeMs >= cutoffMs && !isUnchanged(histItem)) {
        report.scannedFiles += 1;
        const tail = readWindowTailUtf8(claudeHistory, st.size, CLAUDE_HISTORY_WINDOW_BYTES);
        const lines = tail.split(/\r?\n/).filter((l) => l.trim()).slice(-24);
        for (let i = 0; i < lines.length; i += 1) {
          try {
            const row = JSON.parse(lines[i]) as Record<string, unknown>;
            const rawDisplay = typeof row.display === "string" ? row.display : "";
            const sessionId = String(row.sessionId || "claude-hist").slice(0, 36);
            if (!rawDisplay || seenClaudeSessions.has(sessionId) || shouldSkipRawQuery(rawDisplay)) continue;
            const cleaned = cleanUserQueryForTransport(rawDisplay);
            if (!cleaned.text || shouldSkipRawQuery(cleaned.text)) continue;
            const projectDir = typeof row.project === "string" ? row.project : undefined;
            const hash = crypto
              .createHash("sha1")
              .update(`${sessionId}:${row.timestamp || i}:${cleaned.text.slice(0, 80)}`)
              .digest("hex")
              .slice(0, 12);
            recordAgentTurn(
              "claude-code",
              {
                turnId: `turn-clh-${hash}`,
                sessionId,
                createdAt: toIsoTimestamp(row.timestamp, st.mtimeMs),
                sourceAgent: "claude-code",
                ...(projectDir ? { workspaceLabel: path.basename(path.resolve(projectDir)) } : {}),
                workspaceStack: detectWorkspaceStack(projectDir),
                userQuery: cleaned.text,
                assistantSummary: "",
                reflected: false
              },
              projectDir
            );
          } catch {
            // 忽略单行解析异常
          }
        }
        updateCursor(histItem);
      }
    } catch {
      // 忽略历史文件读取失败
    }
  }

  // 4. Antigravity (.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl)
  for (const item of listRecentFiles(
    collectAntigravityTranscriptFiles(homeDir),
    cutoffMs,
    maxFilesPerAgent
  )) {
    if (isUnchanged(item)) continue;
    report.scannedFiles += 1;
    try {
      const tail = readWindowTailUtf8(item.filePath, item.size, TAIL_WINDOW_BYTES);
      const sessionId = path.basename(path.dirname(path.dirname(path.dirname(item.filePath))));
      const turns = extractTurnsFromTranscriptTail(tail, { sessionId, maxTurns: 6 });
      for (const t of turns) recordAgentTurn("antigravity", t);
      updateCursor(item);
    } catch {
      // 忽略异常日志
    }
  }

  if (cursorsChanged) {
    saveCursorStore(absRoot, cursors);
  }
  return report;
}
