const CJK_RE = /^[\u4e00-\u9fff]+$/;

/**
 * Parse a raw query string into primary terms (splitting CJK/ASCII boundaries)
 * and overlapping CJK 2-gram fallback terms.
 * @param {string} rawQuery
 * @returns {{ primaryTerms: string[], bigramTerms: string[] }}
 */
export function parseQueryTerms(rawQuery) {
  const cleaned = String(rawQuery || "").trim().toLowerCase();
  if (!cleaned) {
    return { primaryTerms: [], bigramTerms: [] };
  }

  const rawChunks = cleaned
    .split(/[\s,，、;；/|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const primarySet = new Set();
  const bigramSet = new Set();

  for (const chunk of rawChunks) {
    const parts = chunk.match(/[\u4e00-\u9fff]+|[a-z0-9_.-]+/g) || [chunk];
    for (const part of parts) {
      if (!part) continue;
      primarySet.add(part);
      if (CJK_RE.test(part) && part.length >= 3) {
        for (let i = 0; i <= part.length - 2; i += 1) {
          bigramSet.add(part.slice(i, i + 2));
        }
      }
    }
  }

  return {
    primaryTerms: [...primarySet],
    bigramTerms: [...bigramSet]
  };
}

/**
 * Rank items against parsed primary terms, falling back to CJK 2-grams when primary yields 0 hits.
 * @template T
 * @param {T[]} items
 * @param {string} rawQuery
 * @param {(item: T, term: string) => number} scoreTermFn
 * @returns {T[]}
 */
export function rankByQuery(items, rawQuery, scoreTermFn) {
  const { primaryTerms, bigramTerms } = parseQueryTerms(rawQuery);
  if (primaryTerms.length === 0) {
    return items;
  }

  const evaluate = (terms) => {
    const scored = [];
    for (const item of items) {
      let matchedCount = 0;
      let totalScore = 0;
      for (const term of terms) {
        const s = scoreTermFn(item, term);
        if (s > 0) {
          matchedCount += 1;
          totalScore += s;
        }
      }
      if (matchedCount > 0) {
        scored.push({ item, matchedCount, totalScore });
      }
    }
    return scored;
  };

  let pool = evaluate(primaryTerms);
  if (pool.length > 0) {
    const allMatched = pool.filter((entry) => entry.matchedCount === primaryTerms.length);
    if (allMatched.length > 0) {
      pool = allMatched;
    }
  } else if (bigramTerms.length > 0) {
    const minRequired = Math.min(2, bigramTerms.length);
    pool = evaluate(bigramTerms).filter((entry) => entry.matchedCount >= minRequired);
  }

  pool.sort((a, b) => {
    if (b.matchedCount !== a.matchedCount) return b.matchedCount - a.matchedCount;
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    return String(a.item?.id || "").localeCompare(String(b.item?.id || ""));
  });

  return pool.map((entry) => entry.item);
}

const SECRET_RULES = [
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

/**
 * Redact a matched secret value safely without exposing the full string.
 * @param {string} raw
 * @returns {string}
 */
function redactSecret(raw) {
  const trimmed = String(raw || "").trim();
  if (trimmed.length <= 6) return "***";
  return `${trimmed.slice(0, 6)}...`;
}

/**
 * Scan candidate files/documents for leaked secrets. Throws on the first batch of hits.
 * @param {Array<{ label: string, content: string }>} items
 */
export function scanSecrets(items) {
  const hits = [];

  for (const { label, content } of items) {
    if (typeof content !== "string" || !content) continue;
    for (const rule of SECRET_RULES) {
      rule.regex.lastIndex = 0;
      const match = rule.regex.exec(content);
      if (match) {
        const sample = match[1] || match[0];
        hits.push(`${label}: ${rule.name} (${redactSecret(sample)})`);
      }
    }
  }

  if (hits.length > 0) {
    throw new Error(
      `Security guard blocked save due to potential secret leak: ${hits.join("; ")}. Remove or replace secrets with placeholders before saving.`
    );
  }
}

const PROJECT_IMPORT_RE =
  /(?:from\s+|import\s*\(|require\s*\()\s*["'](@\/(?:api|stores?|services?|pages|views)\/[^"']+)["']/g;
const LOCALHOST_URL_RE =
  /https?:\/\/(?:localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3})(?::\d+)?[^\s"'`)]*/gi;

/**
 * Scan candidate files/documents for non-blocking coupling hints.
 * @param {Array<{ label: string, content: string }>} items
 * @param {{ checkProjectImports?: boolean }} [options]
 * @returns {string[]}
 */
export function scanCouplingWarnings(items, { checkProjectImports = true } = {}) {
  const warnings = [];
  const seen = new Set();

  const addWarning = (msg) => {
    if (!seen.has(msg)) {
      seen.add(msg);
      warnings.push(msg);
    }
  };

  for (const { label, content } of items) {
    if (typeof content !== "string" || !content) continue;

    if (checkProjectImports) {
      PROJECT_IMPORT_RE.lastIndex = 0;
      let m;
      while ((m = PROJECT_IMPORT_RE.exec(content)) !== null) {
        addWarning(`${label}: detected project-coupled import "${m[1]}" — consider decoupling via props/adapter.`);
      }
    }

    LOCALHOST_URL_RE.lastIndex = 0;
    let urlMatch;
    while ((urlMatch = LOCALHOST_URL_RE.exec(content)) !== null) {
      addWarning(`${label}: detected hardcoded local/LAN URL "${urlMatch[0]}" — consider passing baseUrl as config.`);
    }
  }

  return warnings;
}
