import fs from "node:fs";
import path from "node:path";
import type { OutboundSecurityReport, RedLightAlert, SensitiveWarning } from "../schemas/index.js";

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
 * Scan candidate text blocks for suspected secrets and return redacted soft warnings.
 * Never throws during local Module-1/Module-2 saves; outbound export/push runs the Red-Light Gate.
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
 * Scan candidate files/documents for non-blocking coupling hints.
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

function collectFilesFlat(dir: string, baseDir: string, out: Array<{ label: string; content: string }>): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFilesFlat(full, baseDir, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, "/");
      try {
        out.push({ label: rel, content: fs.readFileSync(full, "utf8") });
      } catch {
        // Ignore unreadable files
      }
    }
  }
}

/**
 * Outbound Red-Light Security Gate run before Share Bundle Export or External Git Push.
 * Audits Module-1 bricks & notes (and optionally companion notes / light-text vault files).
 */
export function checkOutboundRedLight(
  root: string,
  options: { includeVaultCompanionNotes?: boolean } = {}
): OutboundSecurityReport {
  const alerts: RedLightAlert[] = [];
  let checkedCount = 0;

  // 1. Audit Bricks
  const bricksRoot = path.join(root, "bricks");
  if (fs.existsSync(bricksRoot)) {
    for (const catEntry of fs.readdirSync(bricksRoot, { withFileTypes: true })) {
      if (!catEntry.isDirectory() || catEntry.name.startsWith(".")) continue;
      const catDir = path.join(bricksRoot, catEntry.name);
      for (const brickEntry of fs.readdirSync(catDir, { withFileTypes: true })) {
        if (!brickEntry.isDirectory() || brickEntry.name.startsWith(".")) continue;
        const brickDir = path.join(catDir, brickEntry.name);
        const metaPath = path.join(brickDir, "brick.meta.json");
        if (!fs.existsSync(metaPath)) continue;
        checkedCount += 1;

        const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as Record<string, unknown>;
        const scanTargets: Array<{ label: string; content: string }> = [];
        const brickMdPath = path.join(brickDir, "BRICK.md");
        if (fs.existsSync(brickMdPath)) {
          scanTargets.push({ label: "BRICK.md", content: fs.readFileSync(brickMdPath, "utf8") });
        }
        collectFilesFlat(path.join(brickDir, "files"), path.join(brickDir, "files"), scanTargets);

        const hits = scanSensitivePatterns(scanTargets);
        const reasons = hits.map((h) => `${h.label}: ${h.rule}`);
        if (meta.hasSensitiveHint && reasons.length === 0) {
          reasons.push("Marked with sensitive warning on local save");
        }
        if (reasons.length > 0) {
          alerts.push({
            id: String(meta.id || `${catEntry.name}/${brickEntry.name}`),
            kind: "brick",
            title: String(meta.title || brickEntry.name),
            reasons: [...new Set(reasons)],
            samples: [...new Set(hits.map((h) => h.sample))]
          });
        }
      }
    }
  }

  // 2. Audit Notes
  const notesRoot = path.join(root, "notes");
  if (fs.existsSync(notesRoot)) {
    for (const topicEntry of fs.readdirSync(notesRoot, { withFileTypes: true })) {
      if (!topicEntry.isDirectory() || topicEntry.name.startsWith(".")) continue;
      const topicDir = path.join(notesRoot, topicEntry.name);
      for (const noteEntry of fs.readdirSync(topicDir, { withFileTypes: true })) {
        if (!noteEntry.isDirectory() || noteEntry.name.startsWith(".")) continue;
        const noteDir = path.join(topicDir, noteEntry.name);
        const metaPath = path.join(noteDir, "note.meta.json");
        if (!fs.existsSync(metaPath)) continue;
        checkedCount += 1;

        const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as Record<string, unknown>;
        const noteMdPath = path.join(noteDir, "NOTE.md");
        const hits = fs.existsSync(noteMdPath)
          ? scanSensitivePatterns([{ label: "NOTE.md", content: fs.readFileSync(noteMdPath, "utf8") }])
          : [];
        const reasons = hits.map((h) => `${h.label}: ${h.rule}`);
        if (meta.hasSensitiveHint && reasons.length === 0) {
          reasons.push("Marked with sensitive warning on local save");
        }
        if (reasons.length > 0) {
          alerts.push({
            id: String(meta.id || `${topicEntry.name}/${noteEntry.name}`),
            kind: "note",
            title: String(meta.title || noteEntry.name),
            reasons: [...new Set(reasons)],
            samples: [...new Set(hits.map((h) => h.sample))]
          });
        }
      }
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

  return {
    passed: alerts.length === 0,
    checkedCount,
    alerts
  };
}
