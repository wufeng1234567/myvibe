/**
 * 规则文件不可变历史快照底层存储模块：
 * 仅接收纯 `filePath` 入参，零上游业务模块依赖，彻底杜绝全局/项目规则读写与历史回滚之间的循环引用。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AgentRuleBackupEntry, RuleBackupDetail } from "../schemas/index.js";
import { normalizePathKey, writeFileAtomicSync } from "../utils/fsAtomic.js";

export const MAX_RULE_FILE_BYTES = 512 * 1024;
export const MAX_BACKUPS_PER_RULE_FILE = 8;
const SAFE_BACKUP_ID_RE = /^[a-zA-Z0-9._-]+$/;

export interface StoredRuleBackup {
  backupId: string;
  filePath: string;
  createdAt: string;
  sizeBytes: number;
  reason: "save" | "sync" | "restore";
  content: string;
}

export function getRuleBackupBucketDir(root: string, filePath: string): string {
  const hash = crypto.createHash("sha1").update(normalizePathKey(filePath)).digest("hex").slice(0, 16);
  return path.join(path.resolve(root), "persona-streams", "rule-backups", hash);
}

/** 修改已有规则文件前自动留存一份不可变快照，供一键历史回滚（每个文件保留最近 8 份） */
export function snapshotRuleFileBeforeChange(
  root: string,
  filePath: string,
  incomingNormalized: string | null,
  reason: "save" | "sync" | "restore"
): void {
  try {
    if (!fs.existsSync(filePath)) return;
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size === 0 || st.size > MAX_RULE_FILE_BYTES) return;
    const prevRaw = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
    if (!prevRaw.trim()) return;
    if (incomingNormalized !== null && prevRaw === incomingNormalized) return;

    const bucketDir = getRuleBackupBucketDir(root, filePath);
    fs.mkdirSync(bucketDir, { recursive: true });
    const now = new Date();
    const backupId = `${now.toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(2).toString("hex")}`;
    const record: StoredRuleBackup = {
      backupId,
      filePath: path.resolve(filePath),
      createdAt: now.toISOString(),
      sizeBytes: Buffer.byteLength(prevRaw, "utf8"),
      reason,
      content: prevRaw
    };
    const dest = path.join(bucketDir, `${backupId}.json`);
    writeFileAtomicSync(dest, JSON.stringify(record));

    const files = fs
      .readdirSync(bucketDir)
      .filter((n) => n.endsWith(".json"))
      .sort()
      .reverse();
    for (const stale of files.slice(MAX_BACKUPS_PER_RULE_FILE)) {
      fs.rmSync(path.join(bucketDir, stale), { force: true });
    }
  } catch {
    // 快照写入异常不阻断正常保存流程
  }
}

export function makeBackupSnippet(content: string): string {
  const firstLine = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("<!--"));
  if (!firstLine) return "（空白快照）";
  return firstLine.length > 56 ? `${firstLine.slice(0, 56)}…` : firstLine;
}

export function listStoredBackupsForFile(root: string, filePath: string): AgentRuleBackupEntry[] {
  const bucketDir = getRuleBackupBucketDir(root, filePath);
  if (!fs.existsSync(bucketDir)) return [];
  const entries: AgentRuleBackupEntry[] = [];
  for (const name of fs.readdirSync(bucketDir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(bucketDir, name), "utf8")) as StoredRuleBackup;
      if (!parsed.backupId || typeof parsed.content !== "string") continue;
      entries.push({
        backupId: parsed.backupId,
        createdAt: parsed.createdAt,
        sizeBytes: parsed.sizeBytes,
        reason: parsed.reason || "save",
        previewSnippet: makeBackupSnippet(parsed.content)
      });
    } catch {
      // 忽略损坏快照文件
    }
  }
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function readStoredBackupRecord(
  root: string,
  filePath: string,
  backupId: string
): RuleBackupDetail {
  const cleanId = String(backupId || "").trim();
  if (!SAFE_BACKUP_ID_RE.test(cleanId)) {
    throw new Error("无效的快照标识");
  }
  const bucketDir = getRuleBackupBucketDir(root, filePath);
  const snapshotPath = path.resolve(bucketDir, `${cleanId}.json`);
  if (!snapshotPath.startsWith(path.resolve(bucketDir) + path.sep) || !fs.existsSync(snapshotPath)) {
    throw new Error(`未找到历史快照：${cleanId}`);
  }
  const record = JSON.parse(fs.readFileSync(snapshotPath, "utf8")) as StoredRuleBackup;
  const content = String(record.content ?? "").replace(/\r\n/g, "\n");
  return {
    backupId: record.backupId || cleanId,
    createdAt: record.createdAt,
    sizeBytes: Number.isFinite(record.sizeBytes) ? record.sizeBytes : Buffer.byteLength(content, "utf8"),
    reason: record.reason || "save",
    content
  };
}
