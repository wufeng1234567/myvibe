/**
 * 开发者核心画像 `AGENTS.md` / `CLAUDE.md` 幂等热同步模块：
 * - 仅同步轻量、低频变更的 `L0 常驻宪章` + `L1 作用域路由索引`（不把动态 L1 写入全局文件）
 * - 严格按内容一致性做原子写入（内容无变更不改写磁盘），保护 Prompt Cache 命中率
 * - 内置测试隔离守卫：单元测试临时目录 / `--test` / `MYVIBE_DISABLE_HOST_RULE_SYNC=1` 绝不误改宿主真实配置
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PersonaRuleSyncReport, PersonaRuleSyncTargetStatus } from "../schemas/index.js";
import {
  getPersonaConfig,
  registerPersonaConfigSyncHook,
  registerPersonaProfileSyncHooks
} from "./personaConfig.js";
import {
  estimatePersonaTokens,
  getPersonaProfilePath,
  parseProfileEntries,
  selectL0CharterBuckets
} from "./personaFiles.js";

export const PERSONA_SYNC_BEGIN = "<!-- BEGIN myvibe-persona-l0 -->";
export const PERSONA_SYNC_END = "<!-- END myvibe-persona-l0 -->";

const ANCHOR_END_MYVIBE_RULE = "<!-- END myvibe-rule -->";

function isTestIsolatedEnvironment(root: string): boolean {
  if (process.env.MYVIBE_DISABLE_HOST_RULE_SYNC === "1") return true;
  if (process.execArgv.some((arg) => arg === "--test" || arg.startsWith("--test-"))) return true;
  if (process.env.NODE_TEST_CONTEXT) return true;
  const absRoot = path.resolve(root).toLowerCase();
  const tmpPrefix = path.resolve(os.tmpdir()).toLowerCase();
  return absRoot === tmpPrefix || absRoot.startsWith(`${tmpPrefix}${path.sep}`);
}

/**
 * 构造可幂等写入全局规则文件的精简 L0 宪章与 L1 作用域路由提示块。
 */
export function buildPersonaSyncedRuleBlock(root: string): {
  block: string;
  tokens: number;
  active: boolean;
} {
  const cfg = getPersonaConfig(root);
  if (!cfg.enabled || cfg.mode === "off") {
    return {
      block: `${PERSONA_SYNC_BEGIN}\n${PERSONA_SYNC_END}`,
      tokens: 0,
      active: false
    };
  }

  const profilePath = getPersonaProfilePath(root);
  if (!fs.existsSync(profilePath)) {
    return {
      block: `${PERSONA_SYNC_BEGIN}\n${PERSONA_SYNC_END}`,
      tokens: 0,
      active: false
    };
  }

  const allEntries = parseProfileEntries(fs.readFileSync(profilePath, "utf8"));
  if (allEntries.length === 0) {
    return {
      block: `${PERSONA_SYNC_BEGIN}\n${PERSONA_SYNC_END}`,
      tokens: 0,
      active: false
    };
  }

  const l0Selection = selectL0CharterBuckets(allEntries, 360);
  const formattedBuckets = l0Selection.bucketLines.map((line) =>
    line.replace(/^- ([^:]+):/, "- **$1**:")
  );
  const hiddenEntries = allEntries.filter((e) => !l0Selection.keptIds.has(e.id));
  const hiddenScopes = [
    ...new Set(
      hiddenEntries
        .map((e) => (e.scope || "global").trim())
        .filter((s) => s.length > 0 && s !== "global")
    )
  ].sort();

  const innerLines: string[] = [
    "## Developer Persona — Active Core Charter (Auto-Synced)",
    ...formattedBuckets
  ];

  if (hiddenEntries.length > 0) {
    const scopePart = hiddenScopes.length > 0 ? ` for scopes \`[${hiddenScopes.join(", ")}]\`` : "";
    innerLines.push(
      `- **Task-Specific Persona Routing (MANDATORY on match)**: +${hiddenEntries.length} additional rules & \`prefs/*\` specs exist${scopePart}. Whenever the user's request or workspace touches any of these scopes (e.g. UI/sidebar/collapsible list/image preview, mini-program/UniApp, code/prompt comments, or tests), call \`myvibe\` MCP \`get_developer_persona({"intent": "<task summary>", "cwd": "<workspace>"})\` BEFORE proposing solutions or writing code; skip on unrelated tasks.`
    );
  }

  const innerBody = innerLines.join("\n");
  const block = `${PERSONA_SYNC_BEGIN}\n${innerBody}\n${PERSONA_SYNC_END}`;
  return {
    block,
    tokens: estimatePersonaTokens(innerBody),
    active: true
  };
}

/**
 * 将 `<!-- BEGIN myvibe-persona-l0 -->...<!-- END myvibe-persona-l0 -->` 区块幂等合并进目标 Markdown。
 */
export function syncPersonaBlockIntoMarkdown(existingContent: string, block: string): string {
  const normalized = String(existingContent || "").replace(/\r\n/g, "\n");
  const beginIdx = normalized.indexOf(PERSONA_SYNC_BEGIN);
  const endIdx = normalized.indexOf(PERSONA_SYNC_END);

  if (beginIdx >= 0 && endIdx > beginIdx) {
    const before = normalized.slice(0, beginIdx);
    const after = normalized.slice(endIdx + PERSONA_SYNC_END.length);
    const out = `${before}${block}${after}`;
    return out.endsWith("\n") ? out : `${out}\n`;
  }

  const endRuleIdx = normalized.indexOf(ANCHOR_END_MYVIBE_RULE);
  if (endRuleIdx >= 0) {
    const before = normalized.slice(0, endRuleIdx).replace(/\n*$/, "\n");
    const after = normalized.slice(endRuleIdx);
    const out = `${before}${block}\n${after}`;
    return out.endsWith("\n") ? out : `${out}\n`;
  }

  const trimmed = normalized.trimEnd();
  if (!trimmed) return `${block}\n`;
  return `${trimmed}\n\n${block}\n`;
}

/**
 * 从目标规则文件正文中干净剥离 `<!-- BEGIN myvibe-persona-l0 -->...<!-- END myvibe-persona-l0 -->` 区块，
 * 保留用户原有其余规则内容并整理多余空行。
 */
export function stripPersonaBlockFromMarkdown(existingContent: string): string {
  const normalized = String(existingContent || "").replace(/\r\n/g, "\n");
  const beginIdx = normalized.indexOf(PERSONA_SYNC_BEGIN);
  const endIdx = normalized.indexOf(PERSONA_SYNC_END);
  if (beginIdx < 0 || endIdx <= beginIdx) {
    return normalized;
  }
  const before = normalized.slice(0, beginIdx).replace(/\n+$/, "");
  const after = normalized.slice(endIdx + PERSONA_SYNC_END.length).replace(/^\n+/, "");
  if (!before && !after) return "";
  if (!before) return `${after}\n`.replace(/\n+$/, "\n");
  if (!after) return `${before}\n`;
  return `${before}\n\n${after}`.replace(/\n+$/, "\n");
}

/**
 * 解析当前环境允许同步的全局规则目标文件（优先显式参数 -> 用户配置 -> 宿主已存在规则文件）。
 */
export function resolveDefaultSyncRuleTargets(
  root: string,
  explicitTargets?: string[]
): Array<{ path: string; label: string }> {
  if (Array.isArray(explicitTargets) && explicitTargets.length > 0) {
    return explicitTargets
      .map((p) => String(p || "").trim())
      .filter(Boolean)
      .map((p) => ({ path: path.resolve(p), label: path.basename(p) }));
  }

  const cfg = getPersonaConfig(root);
  const isolated = isTestIsolatedEnvironment(root);

  if (isolated) {
    if (Array.isArray(cfg.syncRuleTargets)) {
      const tmpPrefix = path.resolve(os.tmpdir()).toLowerCase();
      return cfg.syncRuleTargets
        .map((p) => String(p || "").trim())
        .filter(Boolean)
        .map((p) => path.resolve(p))
        .filter((abs) => {
          const low = abs.toLowerCase();
          return low === tmpPrefix || low.startsWith(`${tmpPrefix}${path.sep}`);
        })
        .map((abs) => ({ path: abs, label: path.basename(abs) }));
    }
    return [];
  }

  if (Array.isArray(cfg.syncRuleTargets)) {
    return cfg.syncRuleTargets
      .map((p) => String(p || "").trim())
      .filter(Boolean)
      .map((p) => ({ path: path.resolve(p), label: path.basename(p) }));
  }

  const home = os.homedir();
  const defaultPluginRule = {
    path: path.join(home, ".gemini", "config", "plugins", "myvibe", "rules", "AGENTS.md"),
    label: "Antigravity (AGENTS.md)"
  };

  return fs.existsSync(defaultPluginRule.path) ? [defaultPluginRule] : [];
}

/**
 * 将当前 L0 画像幂等同步至全部目标全局规则文件（内容相同不触发落盘写操作）。
 */
export function syncPersonaToRuleFiles(
  root: string,
  opts: { targetFiles?: string[] } = {}
): PersonaRuleSyncReport {
  const { block, tokens, active } = buildPersonaSyncedRuleBlock(root);
  const targets = resolveDefaultSyncRuleTargets(root, opts.targetFiles);
  const results: PersonaRuleSyncTargetStatus[] = [];

  for (const target of targets) {
    try {
      const existingRaw = fs.existsSync(target.path) ? fs.readFileSync(target.path, "utf8") : "";
      const existingNorm = existingRaw.replace(/\r\n/g, "\n");
      const nextNorm = syncPersonaBlockIntoMarkdown(existingNorm, block);

      if (existingNorm === nextNorm) {
        results.push({ path: target.path, label: target.label, synced: true, changed: false });
        continue;
      }

      fs.mkdirSync(path.dirname(target.path), { recursive: true });
      const tmpPath = `${target.path}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, nextNorm, "utf8");
      fs.renameSync(tmpPath, target.path);
      results.push({ path: target.path, label: target.label, synced: true, changed: true });
    } catch {
      results.push({ path: target.path, label: target.label, synced: false, changed: false });
    }
  }

  return {
    enabled: active,
    blockTokens: tokens,
    targets: results
  };
}

/**
 * 只读检查当前各目标规则文件中的同步状态（严格比对与当前 PROFILE 编译出的 L0 区块内容是否一致，不产生磁盘写入）。
 */
export function inspectSyncedRuleFiles(root: string): PersonaRuleSyncTargetStatus[] {
  const { block: expectedBlock, active: shouldBeActive } = buildPersonaSyncedRuleBlock(root);
  const targets = resolveDefaultSyncRuleTargets(root);

  return targets.map((target) => {
    try {
      if (!fs.existsSync(target.path)) {
        return {
          path: target.path,
          label: target.label,
          synced: !shouldBeActive,
          changed: shouldBeActive
        };
      }
      const norm = fs.readFileSync(target.path, "utf8").replace(/\r\n/g, "\n");
      const beginIdx = norm.indexOf(PERSONA_SYNC_BEGIN);
      const endIdx = norm.indexOf(PERSONA_SYNC_END);
      if (beginIdx < 0 || endIdx <= beginIdx) {
        return {
          path: target.path,
          label: target.label,
          synced: !shouldBeActive,
          changed: shouldBeActive
        };
      }
      const currentBlock = norm.slice(beginIdx, endIdx + PERSONA_SYNC_END.length);
      const matches = currentBlock === expectedBlock;
      return {
        path: target.path,
        label: target.label,
        synced: matches,
        changed: !matches
      };
    } catch {
      return { path: target.path, label: target.label, synced: false, changed: shouldBeActive };
    }
  });
}

registerPersonaConfigSyncHook((root) => {
  syncPersonaToRuleFiles(root);
});

registerPersonaProfileSyncHooks({
  onProfileWrite: (root) => {
    syncPersonaToRuleFiles(root);
  },
  onInspectTargets: (root) => inspectSyncedRuleFiles(root)
});
