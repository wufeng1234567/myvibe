/**
 * 全局与项目级规则文件历史快照查询、一键回滚与零写盘同步差异预演子模块。
 */
import fs from "node:fs";
import path from "node:path";
import type {
  AgentRuleBackupEntry,
  ProjectRuleFileKey,
  RuleBackupDetail,
  RuleSyncPreviewResult
} from "../schemas/index.js";
import { writeFileAtomicSync } from "../utils/fsAtomic.js";
import { resolveAgentRuleEntry } from "./agentRuleGlobal.js";
import { resolveProjectRuleSpec } from "./agentRuleProject.js";
import type { AgentRuleCatalogOptions } from "./agentRuleSpecs.js";
import {
  buildPersonaSyncedRuleBlock,
  stripPersonaBlockFromMarkdown,
  syncPersonaBlockIntoMarkdown
} from "./personaSync.js";
import {
  MAX_RULE_FILE_BYTES,
  listStoredBackupsForFile,
  readStoredBackupRecord,
  snapshotRuleFileBeforeChange
} from "./ruleSnapshotStore.js";

function resolveRuleFilePathByTarget(
  root: string,
  target: { agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey },
  opts: AgentRuleCatalogOptions = {}
): string {
  if (target.agentId) {
    const entry = resolveAgentRuleEntry(root, target.agentId, opts);
    if (!entry.editable) {
      throw new Error(`${entry.name} 不支持外部文本快照回滚`);
    }
    return entry.filePath;
  }
  if (target.repoPath && target.fileKey) {
    return resolveProjectRuleSpec(root, target.repoPath, target.fileKey).filePath;
  }
  throw new Error("请指定有效的规则目标（agentId 或项目规则文件）");
}

/** 列出指定规则文件的历史快照（按时间倒序） */
export function listRuleFileBackups(
  root: string,
  target: { agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey },
  opts: AgentRuleCatalogOptions = {}
): AgentRuleBackupEntry[] {
  const filePath = resolveRuleFilePathByTarget(root, target, opts);
  return listStoredBackupsForFile(root, filePath);
}

/** 一键恢复指定历史备份快照（恢复前自动先留存当前版本快照） */
export function restoreRuleFileBackup(
  root: string,
  payload: { backupId: string; agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey },
  opts: AgentRuleCatalogOptions = {}
): { content: string; backups: AgentRuleBackupEntry[] } {
  const filePath = resolveRuleFilePathByTarget(root, payload, opts);
  const record = readStoredBackupRecord(root, filePath, payload.backupId);
  snapshotRuleFileBeforeChange(root, filePath, record.content, "restore");
  writeFileAtomicSync(filePath, record.content);
  return {
    content: record.content,
    backups: listStoredBackupsForFile(root, filePath)
  };
}

/** 只读查看单份历史快照的完整正文（不改动任何磁盘文件） */
export function readRuleFileBackup(
  root: string,
  payload: { backupId: string; agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey },
  opts: AgentRuleCatalogOptions = {}
): RuleBackupDetail {
  const filePath = resolveRuleFilePathByTarget(root, payload, opts);
  return readStoredBackupRecord(root, filePath, payload.backupId);
}

/** 预演开关画像同步后目标规则文件的文本变化：全程只读，零磁盘写入 */
export function previewPersonaSyncForRule(
  root: string,
  payload: { agentId?: string; repoPath?: string; fileKey?: ProjectRuleFileKey; enabled: boolean },
  opts: AgentRuleCatalogOptions = {}
): RuleSyncPreviewResult {
  let filePath: string;
  if (payload.agentId) {
    const entry = resolveAgentRuleEntry(root, payload.agentId, opts);
    if (!entry.editable || !entry.syncSupported) {
      throw new Error(`${entry.name} 不支持外部 Markdown 规则文件热同步，无法预览`);
    }
    filePath = entry.filePath;
  } else if (payload.repoPath && payload.fileKey) {
    filePath = resolveProjectRuleSpec(root, payload.repoPath, payload.fileKey).filePath;
  } else {
    throw new Error("请指定有效的规则目标（agentId 或项目规则文件）");
  }

  let currentContent = "";
  if (fs.existsSync(filePath)) {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size > MAX_RULE_FILE_BYTES) {
      throw new Error(`规则文件不可读取或超过 512 KB 上限：${path.basename(filePath)}`);
    }
    currentContent = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
  }
  const nextContent = payload.enabled
    ? syncPersonaBlockIntoMarkdown(currentContent, buildPersonaSyncedRuleBlock(root).block)
    : stripPersonaBlockFromMarkdown(currentContent);
  return { currentContent, nextContent, changed: currentContent !== nextContent };
}
