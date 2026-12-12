/**
 * 本地项目级 Agent 规则文件（`AGENTS.md` / `CLAUDE.md` / `.cursorrules` / `CODEBUDDY.md`）发现、编辑与同步子模块：
 * 复用 `applyRuleSyncTargetToggle` 统一维护 `syncRuleTargets`，修复开启项目同步误清空默认插件全局同步的缺陷。
 */
import fs from "node:fs";
import path from "node:path";
import type {
  PersonaOverview,
  ProjectAgentRuleDetail,
  ProjectAgentRuleEntry,
  ProjectRuleFileKey
} from "../schemas/index.js";
import { normalizePathKey, writeFileAtomicSync } from "../utils/fsAtomic.js";
import {
  type AgentRuleCatalogOptions,
  PROJECT_RULE_SPECS,
  applyRuleSyncTargetToggle,
  getEffectiveSyncTargets,
  inspectRuleFileSyncBlock
} from "./agentRuleSpecs.js";
import { assertAllowedLocalProjectDir } from "./localRepoGuard.js";
import { getPersonaConfig } from "./personaConfig.js";
import { getPersonaOverview } from "./personaMutations.js";
import { discoverLocalGitRepos } from "./personaSignals.js";
import { MAX_RULE_FILE_BYTES, snapshotRuleFileBeforeChange } from "./ruleSnapshotStore.js";

export function resolveProjectRuleSpec(
  root: string,
  repoPath: string,
  fileKey: ProjectRuleFileKey
): { absRepo: string; filePath: string; fileName: string; clientHint: string } {
  const absRepo = assertAllowedLocalProjectDir(root, repoPath);
  const spec = PROJECT_RULE_SPECS.find((s) => s.fileKey === fileKey);
  if (!spec) {
    throw new Error(`不支持的项目级规则文件名：${String(fileKey)}`);
  }
  const filePath = path.resolve(absRepo, spec.relPath);
  if (!filePath.startsWith(absRepo + path.sep)) {
    throw new Error(`项目规则路径越界：${filePath}`);
  }
  return { absRepo, filePath, fileName: spec.fileKey, clientHint: spec.clientHint };
}

/** 汇总所有已发现本地 Git 仓库中实际存在的项目级规则文件（单仓异常不影响整体） */
export function listAllDiscoveredProjectRuleFiles(
  root: string,
  opts: AgentRuleCatalogOptions = {}
): ProjectAgentRuleEntry[] {
  const out: ProjectAgentRuleEntry[] = [];
  for (const repo of discoverLocalGitRepos(root)) {
    try {
      for (const entry of listProjectAgentRuleFiles(root, repo.path, opts)) {
        if (entry.fileExists === true) out.push(entry);
      }
    } catch {
      // 单个仓库不可访问时跳过
    }
  }
  return out.sort(
    (a, b) => a.repoName.localeCompare(b.repoName) || a.fileKey.localeCompare(b.fileKey)
  );
}

/** 列出指定本地项目仓库下的 4 类 Agent 项目级规则文件状态 */
export function listProjectAgentRuleFiles(
  root: string,
  repoPath: string,
  opts: AgentRuleCatalogOptions = {}
): ProjectAgentRuleEntry[] {
  const absRepo = assertAllowedLocalProjectDir(root, repoPath);
  const repoName = path.basename(absRepo);
  const cfg = getPersonaConfig(root);
  const activeSyncSet = new Set(
    getEffectiveSyncTargets(cfg, opts.homeDir).map((p) => normalizePathKey(p))
  );

  return PROJECT_RULE_SPECS.map((spec) => {
    const filePath = path.resolve(absRepo, spec.relPath);
    const { fileExists, sizeBytes, hasSyncedBlock } = inspectRuleFileSyncBlock(filePath, true);
    return {
      fileKey: spec.fileKey,
      fileName: spec.fileKey,
      filePath,
      repoName,
      repoPath: absRepo,
      fileExists,
      sizeBytes,
      hasSyncedBlock,
      syncEnabled: activeSyncSet.has(normalizePathKey(filePath)),
      clientHint: spec.clientHint
    };
  });
}

export function readProjectAgentRuleFile(
  root: string,
  repoPath: string,
  fileKey: ProjectRuleFileKey,
  opts: AgentRuleCatalogOptions = {}
): ProjectAgentRuleDetail {
  const list = listProjectAgentRuleFiles(root, repoPath, opts);
  const entry = list.find((item) => item.fileKey === fileKey);
  if (!entry) {
    throw new Error(`未识别的项目规则文件：${String(fileKey)}`);
  }
  if (!entry.fileExists) {
    return { entry, content: "" };
  }
  if (entry.sizeBytes > MAX_RULE_FILE_BYTES) {
    throw new Error(`项目规则文件超过 512 KB 上限，无法直接打开：${entry.fileName}`);
  }
  return {
    entry,
    content: fs.readFileSync(entry.filePath, "utf8")
  };
}

export function saveProjectAgentRuleFile(
  root: string,
  repoPath: string,
  fileKey: ProjectRuleFileKey,
  content: string,
  opts: AgentRuleCatalogOptions = {}
): ProjectAgentRuleDetail {
  const spec = resolveProjectRuleSpec(root, repoPath, fileKey);
  const normalized = String(content ?? "").replace(/\r\n/g, "\n");
  snapshotRuleFileBeforeChange(root, spec.filePath, normalized, "save");
  writeFileAtomicSync(spec.filePath, normalized);
  return readProjectAgentRuleFile(root, spec.absRepo, fileKey, opts);
}

export function toggleProjectRuleSync(
  root: string,
  repoPath: string,
  fileKey: ProjectRuleFileKey,
  enabled: boolean,
  opts: AgentRuleCatalogOptions = {}
): {
  entries: ProjectAgentRuleEntry[];
  detail: ProjectAgentRuleDetail;
  overview: PersonaOverview;
} {
  const spec = resolveProjectRuleSpec(root, repoPath, fileKey);
  applyRuleSyncTargetToggle(root, spec.filePath, enabled, opts);

  return {
    entries: listProjectAgentRuleFiles(root, spec.absRepo, opts),
    detail: readProjectAgentRuleFile(root, spec.absRepo, fileKey, opts),
    overview: getPersonaOverview(root)
  };
}
