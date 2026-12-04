/**
 * 模块一安全防线（「本地宽进、出口严出」两级门禁）：
 * - 本地写入仅做密钥正则软警告 + 放行确认（模块二文件台完全不启用此扫描）
 * - 对外分享打包或推送外部 Git 前通过 checkOutboundRedLight 亮红灯拦截提醒
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { collectFilesRecursive, scanTwoLevelMeta } from "../bricks/repoCommon.js";
import type { BrickMeta, NoteMeta, OutboundSecurityReport, RedLightAlert, SensitiveWarning } from "../schemas/index.js";

const SECRET_RULES: Array<{ name: string; regex: RegExp }> = [
  {
    name: "Private Key PEM Header",
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g
  },
  {
    name: "OpenAI/Anthropic API Key",
    regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g
  },
  {
    name: "GitHub Token",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g
  },
  {
    name: "Google API Key",
    regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g
  },
  {
    name: "AWS Access Key ID",
    regex: /\bAKIA[0-9A-Z]{16}\b/g
  },
  {
    name: "Hardcoded Secret Assignment",
    regex:
      /(?:api[_-]?key|secret[_-]?key|access[_-]?token|password|passwd|db_password)\s*[:=]\s*["'](?!your[-_]|example|placeholder|xxx|\*|<|\$\{)([A-Za-z0-9_+/=.-]{16,})["']/gi
  }
];

function redactSecret(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (trimmed.length <= 6) return "***";
  return `${trimmed.slice(0, 6)}...`;
}

/**
 * 扫描文本块中的疑似密钥并返回脱敏后的软警告，本地保存阶段绝不硬拦截。
 */
export function scanSensitivePatterns(
  items: Array<{ label: string; content: string }>
): SensitiveWarning[] {
  const warnings: SensitiveWarning[] = [];
  const seen = new Set<string>();

  for (const { label, content } of items) {
    if (typeof content !== "string" || !content) continue;
    for (const rule of SECRET_RULES) {
      rule.regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = rule.regex.exec(content)) !== null) {
        const sample = redactSecret(match[1] || match[0]);
        const key = `${label}|${rule.name}|${sample}`;
        if (!seen.has(key)) {
          seen.add(key);
          warnings.push({ label, rule: rule.name, sample });
        }
      }
    }
  }

  return warnings;
}

const PROJECT_IMPORT_RE =
  /(?:from\s+|import\s*\(|require\s*\()\s*["'](@\/(?:api|stores?|services?|pages|views)\/[^"']+)["']/g;
const LOCALHOST_URL_RE =
  /https?:\/\/(?:localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3})(?::\d+)?[^\s"'`)]*/gi;

/**
 * 扫描候选源码中的项目耦合引用（如 `@/api`、`@/stores`）或本机局域网硬编码 URL，给出非阻断提示。
 */
export function scanCouplingWarnings(
  items: Array<{ label: string; content: string }>,
  { checkProjectImports = true }: { checkProjectImports?: boolean } = {}
): string[] {
  const warnings: string[] = [];
  const seen = new Set<string>();

  const addWarning = (msg: string) => {
    if (!seen.has(msg)) {
      seen.add(msg);
      warnings.push(msg);
    }
  };

  for (const { label, content } of items) {
    if (typeof content !== "string" || !content) continue;

    if (checkProjectImports) {
      PROJECT_IMPORT_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = PROJECT_IMPORT_RE.exec(content)) !== null) {
        addWarning(
          `${label}: detected project-coupled import "${m[1]}" — consider decoupling via props/adapter.`
        );
      }
    }

    LOCALHOST_URL_RE.lastIndex = 0;
    let urlMatch: RegExpExecArray | null;
    while ((urlMatch = LOCALHOST_URL_RE.exec(content)) !== null) {
      addWarning(
        `${label}: detected hardcoded local/LAN URL "${urlMatch[0]}" — consider passing baseUrl as config.`
      );
    }
  }

  return warnings;
}

/**
 * 对外分享或外部 Git 推送前执行的出口红灯安检：
 * 扫描模块一全部积木与笔记（可选同时扫描模块二伴生便签），命中敏感特征即生成告警清单。
 */
export function checkOutboundRedLight(
  root: string,
  options: { includeVaultCompanionNotes?: boolean } = {}
): OutboundSecurityReport {
  const alerts: RedLightAlert[] = [];
  let checkedCount = 0;

  // 1. Audit Bricks
  const bricksRoot = path.join(root, "bricks");
  for (const meta of scanTwoLevelMeta<BrickMeta>(bricksRoot, "brick.meta.json")) {
    checkedCount += 1;
    const brickDir = path.join(bricksRoot, meta.category, meta.name);
    const scanTargets: Array<{ label: string; content: string }> = [];
    const brickMdPath = path.join(brickDir, "BRICK.md");
    if (fs.existsSync(brickMdPath)) {
      scanTargets.push({ label: "BRICK.md", content: fs.readFileSync(brickMdPath, "utf8") });
    }
    const codeFiles = collectFilesRecursive(path.join(brickDir, "files"));
    for (const f of codeFiles) {
      scanTargets.push({ label: f.path, content: f.content });
    }

    const hits = scanSensitivePatterns(scanTargets);
    const reasons = hits.map((h) => `${h.label}: ${h.rule}`);
    if (meta.hasSensitiveHint && reasons.length === 0) {
      reasons.push("Marked with sensitive warning on local save");
    }
    if (reasons.length > 0) {
      alerts.push({
        id: meta.id,
        kind: "brick",
        title: meta.title || meta.name,
        reasons: [...new Set(reasons)],
        samples: [...new Set(hits.map((h) => h.sample))]
      });
    }
  }

  // 2. Audit Notes
  const notesRoot = path.join(root, "notes");
  for (const meta of scanTwoLevelMeta<NoteMeta>(notesRoot, "note.meta.json")) {
    checkedCount += 1;
    const noteMdPath = path.join(notesRoot, meta.topic, meta.slug, "NOTE.md");
    const hits = fs.existsSync(noteMdPath)
      ? scanSensitivePatterns([{ label: "NOTE.md", content: fs.readFileSync(noteMdPath, "utf8") }])
      : [];
    const reasons = hits.map((h) => `${h.label}: ${h.rule}`);
    if (meta.hasSensitiveHint && reasons.length === 0) {
      reasons.push("Marked with sensitive warning on local save");
    }
    if (reasons.length > 0) {
      alerts.push({
        id: meta.id,
        kind: "note",
        title: meta.title || meta.slug,
        reasons: [...new Set(reasons)],
        samples: [...new Set(hits.map((h) => h.sample))]
      });
    }
  }

  // 3. Optional Companion Notes check on outward share
  if (options.includeVaultCompanionNotes) {
    const compDir = path.join(root, "companion-notes");
    if (fs.existsSync(compDir)) {
      for (const entry of fs.readdirSync(compDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
        checkedCount += 1;
        const content = fs.readFileSync(path.join(compDir, entry.name), "utf8");
        const hits = scanSensitivePatterns([{ label: entry.name, content }]);
        if (hits.length > 0) {
          alerts.push({
            id: `file:${entry.name.replace(/\.md$/, "")}`,
            kind: "file",
            title: `Companion Note (${entry.name})`,
            reasons: [...new Set(hits.map((h) => `${h.label}: ${h.rule}`))],
            samples: [...new Set(hits.map((h) => h.sample))]
          });
        }
      }
    }
  }

  // 4. Audit local AI gateway config if accidentally tracked by Git
  const gatewayFile = path.join(root, "ai-gateway.json");
  if (fs.existsSync(gatewayFile) && fs.existsSync(path.join(root, ".git"))) {
    let tracked = false;
    try {
      execFileSync("git", ["ls-files", "--error-unmatch", "ai-gateway.json"], {
        cwd: root,
        windowsHide: true,
        stdio: ["ignore", "ignore", "ignore"]
      });
      tracked = true;
    } catch {
      tracked = false;
    }
    if (tracked) {
      checkedCount += 1;
      const raw = fs.readFileSync(gatewayFile, "utf8");
      const hits = scanSensitivePatterns([{ label: "ai-gateway.json", content: raw }]);
      const reasons = ["ai-gateway.json: Tracked in Git repository", ...hits.map((h) => `${h.label}: ${h.rule}`)];
      const samples = [...new Set(hits.map((h) => h.sample))];
      try {
        const parsed = JSON.parse(raw) as { apiKey?: unknown };
        const keyVal = typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "";
        if (keyVal && keyVal !== "magpie" && samples.length === 0) {
          samples.push(redactSecret(keyVal));
        }
      } catch {
        // 忽略 JSON 解析异常，保持 Git 追踪告警
      }
      alerts.push({
        id: "config:ai-gateway",
        kind: "config",
        title: "AI 网关配置 (ai-gateway.json)",
        reasons: [...new Set(reasons)],
        samples
      });
    }
  }

  // 5. Audit white-box Persona Markdown files
  const personaFiles: Array<{ id: string; title: string; relPath: string }> = [
    { id: "persona:profile", title: "核心开发者画像 (PROFILE.md)", relPath: path.join("persona", "PROFILE.md") },
    {
      id: "persona:observations",
      title: "开发者观察候选池 (OBSERVATIONS.md)",
      relPath: path.join("persona", "OBSERVATIONS.md")
    }
  ];
  for (const pf of personaFiles) {
    const absPath = path.join(root, pf.relPath);
    if (!fs.existsSync(absPath)) continue;
    checkedCount += 1;
    const hits = scanSensitivePatterns([{ label: path.basename(absPath), content: fs.readFileSync(absPath, "utf8") }]);
    if (hits.length > 0) {
      alerts.push({
        id: pf.id,
        kind: "persona",
        title: pf.title,
        reasons: [...new Set(hits.map((h) => `${h.label}: ${h.rule}`))],
        samples: [...new Set(hits.map((h) => h.sample))]
      });
    }
  }

  return {
    passed: alerts.length === 0,
    checkedCount,
    alerts
  };
}
