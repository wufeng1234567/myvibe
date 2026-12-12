/**
 * AI 客户端全局规则文件目录列举、详情读取、原子保存与画像同步切换子模块。
 */
import fs from "node:fs";
import path from "node:path";
import type {
  AgentGlobalRuleDetail,
  AgentGlobalRuleEntry,
  PersonaOverview
} from "../schemas/index.js";
import { normalizePathKey, writeFileAtomicSync } from "../utils/fsAtomic.js";
import {
  type AgentRuleCatalogOptions,
  applyRuleSyncTargetToggle,
  buildAllSpecs,
  getEffectiveSyncTargets,
  inspectRuleFileSyncBlock
} from "./agentRuleSpecs.js";
import { getPersonaConfig } from "./personaConfig.js";
import { getPersonaOverview } from "./personaMutations.js";
import { MAX_RULE_FILE_BYTES, snapshotRuleFileBeforeChange } from "./ruleSnapshotStore.js";

/**
 * 列出所有本机检测到的（及内置可查的）AI 客户端全局规则文件路径、形态、存在状态与同步开关状态。
 */
export function listAgentGlobalRuleFiles(
  root: string,
  opts: AgentRuleCatalogOptions = {}
): AgentGlobalRuleEntry[] {
  const cfg = getPersonaConfig(root);
  const activeTargets = getEffectiveSyncTargets(cfg, opts.homeDir);
  const activeSyncSet = new Set(activeTargets.map((p) => normalizePathKey(p)));

  const specs = buildAllSpecs(opts);
  const entries = specs.map((spec, order): { entry: AgentGlobalRuleEntry; order: number } => {
    const { fileExists, sizeBytes, hasSyncedBlock } = inspectRuleFileSyncBlock(
      spec.filePath,
      spec.editable
    );
    const hasExtraDir = Boolean(spec.extraInstalledDirs?.some((d) => fs.existsSync(d)));
    const clientInstalled =
      fs.existsSync(spec.clientDir) || fileExists || hasExtraDir || Boolean(spec.extInstalled);
    const syncEnabled = spec.syncSupported && activeSyncSet.has(normalizePathKey(spec.filePath));

    return {
      order,
      entry: {
        id: spec.id,
        name: spec.name,
        fileName: path.basename(spec.filePath),
        filePath: spec.filePath,
        clientDir: spec.clientDir,
        clientInstalled,
        fileExists,
        editable: spec.editable,
        syncSupported: spec.syncSupported,
        syncEnabled,
        hasSyncedBlock,
        sizeBytes,
        scopeNote: spec.scopeNote,
        detectedForms: spec.detectedForms,
        ...(spec.autoDiscovered ? { autoDiscovered: true } : {})
      }
    };
  });

  entries.sort(
    (a, b) =>
      Number(b.entry.syncEnabled) - Number(a.entry.syncEnabled) ||
      Number(b.entry.fileExists && b.entry.sizeBytes > 0) -
        Number(a.entry.fileExists && a.entry.sizeBytes > 0) ||
      Number(b.entry.fileExists) - Number(a.entry.fileExists) ||
      Number(b.entry.clientInstalled) - Number(a.entry.clientInstalled) ||
      a.order - b.order
  );

  return entries.map((x) => x.entry);
}

/**
 * 按注册或自动发现的 `agentId` 安全解析目标客户端条目，拒绝任意未登记路径。
 */
export function resolveAgentRuleEntry(
  root: string,
  agentId: string,
  opts: AgentRuleCatalogOptions = {}
): AgentGlobalRuleEntry {
  const found = listAgentGlobalRuleFiles(root, opts).find((e) => e.id === agentId);
  if (!found) {
    throw new Error(`未登记的 AI 客户端规则标识：${agentId}`);
  }
  return found;
}

/**
 * 读取指定 AI 客户端的全局规则文本与实时元信息。
 */
export function readAgentGlobalRuleFile(
  root: string,
  agentId: string,
  opts: AgentRuleCatalogOptions = {}
): AgentGlobalRuleDetail {
  const entry = resolveAgentRuleEntry(root, agentId, opts);
  if (!entry.editable || !entry.fileExists) {
    return { entry, content: "" };
  }
  if (entry.sizeBytes > MAX_RULE_FILE_BYTES) {
    throw new Error(`规则文件超过 512 KB 上限，无法在编辑器内直接打开：${entry.fileName}`);
  }
  const content = fs.readFileSync(entry.filePath, "utf8");
  return { entry, content };
}

/**
 * 保存编辑后的 AI 客户端全局规则文件（不存在时自动创建父目录与文件，修改前自动留存历史快照）。
 */
export function saveAgentGlobalRuleFile(
  root: string,
  agentId: string,
  content: string,
  opts: AgentRuleCatalogOptions = {}
): AgentGlobalRuleDetail {
  const entry = resolveAgentRuleEntry(root, agentId, opts);
  if (!entry.editable) {
    throw new Error(`${entry.name} 将全局规则保存在客户端内置数据库中，不支持直接文本写入`);
  }
  const normalized = String(content ?? "").replace(/\r\n/g, "\n");
  snapshotRuleFileBeforeChange(root, entry.filePath, normalized, "save");
  writeFileAtomicSync(entry.filePath, normalized);
  return readAgentGlobalRuleFile(root, agentId, opts);
}

/**
 * 切换指定 AI 客户端是否开启拾叶 L0 常驻画像热同步；
 * 开启时保留原内容并立即写入同步区块，关闭时干净剥离同步区块而不触碰原内容。
 */
export function toggleAgentRuleSync(
  root: string,
  agentId: string,
  enabled: boolean,
  opts: AgentRuleCatalogOptions = {}
): {
  entries: AgentGlobalRuleEntry[];
  detail: AgentGlobalRuleDetail;
  overview: PersonaOverview;
} {
  const entry = resolveAgentRuleEntry(root, agentId, opts);
  if (!entry.syncSupported) {
    throw new Error(`${entry.name} 不支持外部 Markdown 规则文件热同步`);
  }

  applyRuleSyncTargetToggle(root, entry.filePath, enabled, opts);

  return {
    entries: listAgentGlobalRuleFiles(root, opts),
    detail: readAgentGlobalRuleFile(root, agentId, opts),
    overview: getPersonaOverview(root)
  };
}
