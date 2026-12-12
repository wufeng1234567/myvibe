/**
 * 持续对话流按会话滑窗存储、截图附件哈希暂存与后台自动反刍触发子模块：
 * - 按会话持久化存储至 `persona-streams/<session>.json`（统一使用 `writeFileAtomicSync`）
 * - 新增对话轮次达到 `autoReflectThreshold` 时自动触发防抖后台反刍调度
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import type { PersonaDialogueTurn, PersonaReflectionTrace } from "../schemas/index.js";
import { writeFileAtomicSync } from "../utils/fsAtomic.js";
import { upsertDialogueHistoryTurn } from "./dialogueHistory.js";
import {
  MAX_ATTACHMENTS_PER_TURN,
  getCachedFullReply,
  isSyntheticSystemQuery,
  normalizeCandidateAttachmentPath
} from "./dialogueTranscriptParser.js";
import {
  canAttemptAutoReflection,
  getPersonaConfig,
  getPersonaRuntimeState,
  isWorkspaceExcluded,
  redactCredentialPhrases,
  redactObservationText,
  savePersonaRuntimeState,
  scheduleBackgroundReflection,
  withPersonaLock
} from "./personaConfig.js";

const STREAMS_DIR_NAME = "persona-streams";
const ATTACHMENTS_DIR_NAME = "attachments";
const MAX_OVERLAP_REFLECTED_TURNS = 2;
const MAX_PENDING_TURNS_PER_SESSION = 18;
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const SAFE_ATTACHMENT_NAME_RE = /^[a-f0-9]{12,40}\.(png|jpg|webp|gif|bmp)$/i;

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
  writeFileAtomicSync(filePath, `${JSON.stringify(turns, null, 2)}\n`);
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
        writeFileAtomicSync(destPath, buf);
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
 * 写入一轮已完成对话切片并更新全局总待反刍计数（受跨进程锁保护，同一 turnId 幂等去重）；
 * 当累计总待处理数达到 `autoReflectThreshold` 时自动调度后台反刍提炼。
 */
export function ingestDialogueTurn(
  root: string,
  turn: PersonaDialogueTurn,
  opts: {
    cwd?: string;
    attachmentPaths?: string[];
    fullAssistantReply?: string;
    triggerBackgroundReflect?: boolean;
  } = {}
): { recorded: boolean; reason?: string; pendingTurnCount: number; totalPendingCount: number } {
  const absRoot = path.resolve(root);
  const cfg = getPersonaConfig(absRoot);

  if (!cfg.enabled || cfg.mode === "off") {
    const currentTotal = countInboxLinesQuick(absRoot) + countAllPendingTurnsUnlocked(absRoot);
    return {
      recorded: false,
      reason: "persona_capture_disabled",
      pendingTurnCount: 0,
      totalPendingCount: currentTotal
    };
  }
  if (isWorkspaceExcluded(cfg, opts.cwd)) {
    const currentTotal = countInboxLinesQuick(absRoot) + countAllPendingTurnsUnlocked(absRoot);
    return {
      recorded: false,
      reason: "workspace_excluded",
      pendingTurnCount: 0,
      totalPendingCount: currentTotal
    };
  }
  if (!turn.userQuery.trim()) {
    const currentTotal = countInboxLinesQuick(absRoot) + countAllPendingTurnsUnlocked(absRoot);
    return {
      recorded: false,
      reason: "empty_user_query",
      pendingTurnCount: 0,
      totalPendingCount: currentTotal
    };
  }

  const lockOutcome = withPersonaLock(absRoot, () => {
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

    const fullAssistantReply = opts.fullAssistantReply || getCachedFullReply(turn.turnId);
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
      return {
        recorded: false as const,
        reason: "duplicate_turn",
        pendingTurnCount,
        totalPendingCount,
        shouldScheduleReflect: false
      };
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
    const shouldScheduleReflect =
      opts.triggerBackgroundReflect !== false &&
      cfg.autoReflectThreshold > 0 &&
      totalPendingCount >= cfg.autoReflectThreshold &&
      canAttemptAutoReflection(prevState);

    return {
      recorded: true as const,
      pendingTurnCount,
      totalPendingCount,
      shouldScheduleReflect
    };
  });

  if (lockOutcome.shouldScheduleReflect) {
    scheduleBackgroundReflection(absRoot);
  }

  return {
    recorded: lockOutcome.recorded,
    ...(lockOutcome.reason ? { reason: lockOutcome.reason } : {}),
    pendingTurnCount: lockOutcome.pendingTurnCount,
    totalPendingCount: lockOutcome.totalPendingCount
  };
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
 * 并抹除 persona-last-trace.json 中的明文口令（不截断 userPrompt / rawOutput / reasoningContent）。
 */
export function sanitizeStoredPersonaStreams(root: string): {
  removedTurns: number;
  redactedTurns: number;
} {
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
        const trace = JSON.parse(fs.readFileSync(tracePath, "utf8")) as Partial<PersonaReflectionTrace>;
        if (trace && typeof trace === "object") {
          let traceDirty = false;
          if (typeof trace.userPrompt === "string") {
            const scrubbed = redactCredentialPhrases(trace.userPrompt);
            if (scrubbed !== trace.userPrompt) {
              trace.userPrompt = scrubbed;
              traceDirty = true;
            }
          }
          if (typeof trace.rawOutput === "string") {
            const scrubbed = redactCredentialPhrases(trace.rawOutput);
            if (scrubbed !== trace.rawOutput) {
              trace.rawOutput = scrubbed;
              traceDirty = true;
            }
          }
          if (typeof trace.reasoningContent === "string") {
            const scrubbed = redactCredentialPhrases(trace.reasoningContent);
            if (scrubbed !== trace.reasoningContent) {
              trace.reasoningContent = scrubbed;
              traceDirty = true;
            }
          }
          if (traceDirty) {
            writeFileAtomicSync(tracePath, `${JSON.stringify(trace, null, 2)}\n`);
          }
        }
      } catch {
        // 轨迹文件损坏时忽略
      }
    }

    return result;
  });
}
