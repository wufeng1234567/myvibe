import fs from "node:fs";
import path from "node:path";
import { readAllNotes } from "./notes.mjs";
import { readAllBricks } from "./store.mjs";

const CJK_WORD_SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });

const ECHO_PATTERNS = [
  /\[AI Bricks Auto-Recall\]/i,
  /call\s+bricks\/get_brick/i,
  /mcp__bricks__/i,
  /\bbricks_status\b/i
];
const BADGE_LINE_RE = /^\s*(?:[-*]\s*)?\[(?:Brick|Preference|Pitfall|Pattern|Reference|Note)\]/i;

const UNIVERSAL_STOPWORDS = new Set([
  "ai", "app", "web", "h5", "ui", "ux", "ts", "js", "vue", "vue3", "react", "css",
  "node", "nodejs", "python", "java", "uniapp", "uni-app", "flutter", "mysql", "postgresql",
  "fastapi", "spring", "springboot", "utils", "prefs", "refs", "pitfalls", "patterns",
  "bricks", "notes", "brick", "note", "mcp", "json", "pdf",
  "小程序", "微信小程序", "微信", "前端", "后端", "全栈", "开发", "桌面", "桌面开发",
  "项目", "功能", "页面", "系统", "模块", "代码", "工具", "技术", "方案", "设计",
  "优化", "问题", "习惯", "样式", "报错", "错误", "异常", "按钮", "提交", "显示",
  "偏好", "规范", "原则", "资料", "笔记", "积木", "知识库", "积木库", "参考", "经验",
  "避坑", "状态", "管理", "后台", "用户", "内容", "版本", "基础", "通用", "本地",
  "测试", "文件", "数据", "使用", "怎么", "什么", "如何", "可以", "这个", "那个",
  "需要", "支持", "设计偏好", "个人", "其他", "所有", "自动", "相关", "一下", "看看"
]);

const ASCII_TOKEN_RE = /^[a-z0-9][a-z0-9_.-]*$/;
const CJK_RE = /[\u4e00-\u9fff]/;

/**
 * Inspect a workspace directory to infer active tech stack hints (< 2ms, fail-safe).
 * @param {string | undefined} cwd
 * @returns {string[]}
 */
export function detectWorkspaceStack(cwd) {
  if (!cwd || typeof cwd !== "string") return [];
  const signals = new Set();

  const exists = (rel) => {
    try {
      return fs.existsSync(path.join(cwd, rel));
    } catch {
      return false;
    }
  };

  if (exists("pages.json") || exists("manifest.json")) {
    signals.add("uniapp");
    signals.add("微信小程序");
  }
  if (exists("project.config.json")) {
    signals.add("微信小程序");
  }

  try {
    const pkgPath = path.join(cwd, "package.json");
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      const deps = {
        ...(pkg.dependencies || {}),
        ...(pkg.devDependencies || {})
      };
      const depNames = Object.keys(deps);
      const hasDep = (name) => Object.prototype.hasOwnProperty.call(deps, name);

      if (hasDep("@dcloudio/uni-app")) {
        signals.add("uniapp");
        signals.add("微信小程序");
      }
      if (hasDep("vue") || hasDep("nuxt") || hasDep("element-plus") || hasDep("ant-design-vue")) {
        signals.add("vue");
        signals.add("vue-ui");
      }
      if (hasDep("react") || hasDep("next")) {
        signals.add("react");
        signals.add("react-ui");
      }
      if (hasDep("tailwindcss")) {
        signals.add("tailwind");
      }
      if (hasDep("typescript") || depNames.some((d) => d.startsWith("@types/"))) {
        signals.add("typescript");
      }
      if (hasDep("express") || hasDep("fastify") || hasDep("koa") || hasDep("@nestjs/core")) {
        signals.add("node-backend");
      }
    }
  } catch {
    // Ignore malformed package.json
  }

  try {
    for (const pyFile of ["requirements.txt", "pyproject.toml"]) {
      const full = path.join(cwd, pyFile);
      if (!fs.existsSync(full)) continue;
      const text = fs.readFileSync(full, "utf8").toLowerCase();
      if (text.includes("sqlalchemy") || text.includes("pymysql") || text.includes("alembic")) {
        signals.add("python");
        signals.add("database");
        signals.add("mysql");
      }
      if (text.includes("fastapi") || text.includes("flask") || text.includes("django")) {
        signals.add("python");
      }
    }
  } catch {
    // Ignore unreadable Python manifests
  }

  return [...signals];
}

/**
 * Truncate text cleanly for compact single-line summaries.
 * @param {string} text
 * @param {number} maxLen
 * @returns {string}
 */
function shorten(text, maxLen = 60) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

/**
 * Return semantic recall badge based on note category prefix.
 * @param {string} id
 * @returns {string}
 */
function getNoteBadge(id) {
  if (id.startsWith("prefs/")) return "[Preference]";
  if (id.startsWith("pitfalls/")) return "[Pitfall]";
  if (id.startsWith("patterns/")) return "[Pattern]";
  if (id.startsWith("refs/")) return "[Reference]";
  return "[Note]";
}

/**
 * Build a progressive Layer-1 catalog block for MCP SERVER_INSTRUCTIONS.
 * Emits a compact 1-line-per-asset menu up to `maxInlineAssets`, switching to a
 * category/topic overview once the library grows larger.
 * @param {string} root
 * @param {{ maxInlineAssets?: number }} [options]
 * @returns {string}
 */
export function buildProgressiveIndex(root, { maxInlineAssets = 30 } = {}) {
  const bricks = readAllBricks(root);
  const notes = readAllNotes(root);
  const total = bricks.length + notes.length;

  if (total === 0) {
    return "Local catalog is currently empty.";
  }

  if (total <= maxInlineAssets) {
    const lines = [
      `[Local Catalog (${total} assets — scan before calling get_brick/get_note; skip if unrelated)]`,
      ...bricks.map((b) => `- [Brick] \`${b.id}\` (v${b.version || "1.0.0"}) | ${b.title || b.name}`),
      ...notes.map((n) => `- ${getNoteBadge(n.id)} \`${n.id}\` | ${n.title || n.slug}`)
    ];
    return lines.join("\n");
  }

  const countBy = (items, keyFn) => {
    const map = new Map();
    for (const item of items) {
      const k = keyFn(item);
      map.set(k, (map.get(k) || 0) + 1);
    }
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => `${k}(${v})`)
      .join(", ");
  };

  const brickSummary = bricks.length > 0 ? countBy(bricks, (b) => b.category || "other") : "none";
  const noteSummary = notes.length > 0 ? countBy(notes, (n) => n.topic || "other") : "none";

  return [
    `[Local Catalog Overview (${total} assets — call recall_context(intent, cwd) to search)]`,
    `- Bricks (${bricks.length}): ${brickSummary}`,
    `- Notes (${notes.length}): ${noteSummary}`
  ].join("\n");
}

function isEchoInput(query) {
  const raw = String(query || "");
  if (ECHO_PATTERNS.some((re) => re.test(raw))) return true;
  let badgeLines = 0;
  for (const line of raw.split(/\r?\n/)) {
    if (BADGE_LINE_RE.test(line)) badgeLines += 1;
  }
  return badgeLines >= 2;
}

function sanitizeQuery(raw) {
  let s = String(raw || "");
  s = s.replace(/```[\s\S]*?```/g, " ");
  s = s
    .split(/\r?\n/)
    .filter((line) => {
      if (/^\s*at\s+\S+/.test(line)) return false;
      if (/^\s*(?:Type|Reference|Syntax|Range|Eval|URI)?Error:/i.test(line)) return false;
      return true;
    })
    .join("\n");
  s = s.replace(/https?:\/\/\S+/gi, " ");
  s = s.replace(/[a-zA-Z]:\\[^\s]+/g, " ");
  s = s.replace(/\b[\w-]+\/[\w./-]+\.[a-z0-9]{1,6}\b/gi, " ");
  s = s.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, " ");
  s = s.replace(/(^|[^\w.-])\d+(?:\.\d+)*(?=[^\w.-]|$)/g, "$1 ");
  return s.replace(/\s+/g, " ").trim();
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function queryMatchesAnchor(sanitizedLower, term) {
  if (!term || term.length < 2) return false;
  if (ASCII_TOKEN_RE.test(term)) {
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(term)}(?:[^a-z0-9]|$)`, "i");
    return re.test(sanitizedLower);
  }
  return sanitizedLower.includes(term);
}

function extractTermsFromText(text) {
  const cleaned = String(text || "").toLowerCase();
  if (!cleaned) return [];
  const terms = new Set();

  const asciiMatches = cleaned.match(/[a-z0-9][a-z0-9_.-]{1,}/g) || [];
  for (const m of asciiMatches) {
    if (/^\d+(?:\.\d+)*$/.test(m)) continue;
    if (!UNIVERSAL_STOPWORDS.has(m)) terms.add(m);
  }

  for (const seg of CJK_WORD_SEGMENTER.segment(cleaned)) {
    if (!seg.isWordLike) continue;
    const w = seg.segment.trim();
    if (!CJK_RE.test(w)) continue;
    if (w.length < 2) continue;
    if (!UNIVERSAL_STOPWORDS.has(w)) {
      terms.add(w);
    }
  }
  return [...terms];
}

/**
 * Build data-driven corpus IDF index over curated identity fields + sentence-level symptoms.
 * Strict field isolation prevents body prose or tech-stack lists from false-triggering recall.
 * @param {Array<Record<string, any>>} assets
 */
function buildPrecisionIndex(assets) {
  const totalAssets = assets.length;
  const docFreq = new Map();
  const parsedAssets = [];

  for (const asset of assets) {
    const identityPhrases = [
      ...(asset.title ? [asset.title] : []),
      ...(Array.isArray(asset.aliases) ? asset.aliases : []),
      ...(Array.isArray(asset.tags) ? asset.tags : []),
      ...(Array.isArray(asset.triggers) ? asset.triggers : [])
    ];

    const identityTerms = new Set();
    const rawPhrases = new Set();

    for (const phrase of identityPhrases) {
      const pLower = String(phrase || "").trim().toLowerCase();
      if (!pLower) continue;
      if (pLower.length >= 2 && !UNIVERSAL_STOPWORDS.has(pLower) && !/^\d+$/.test(pLower)) {
        rawPhrases.add(pLower);
      }
      for (const t of extractTermsFromText(pLower)) {
        identityTerms.add(t);
      }
    }

    const symptomSentences = (Array.isArray(asset.symptoms) ? asset.symptoms : []).map((sym) => ({
      raw: String(sym || ""),
      terms: extractTermsFromText(sym)
    }));

    const allAssetTerms = new Set([
      ...identityTerms,
      ...symptomSentences.flatMap((s) => s.terms)
    ]);

    for (const term of allAssetTerms) {
      docFreq.set(term, (docFreq.get(term) || 0) + 1);
    }

    parsedAssets.push({
      id: asset.id,
      kind: asset.kind,
      meta: asset.meta,
      identityTerms: [...identityTerms],
      rawPhrases: [...rawPhrases],
      symptomSentences
    });
  }

  const useDfCutoff = totalAssets >= 6;
  const maxAllowedDf = Math.max(2, Math.floor(totalAssets * 0.4));
  const idfMap = new Map();
  for (const [term, df] of docFreq.entries()) {
    if (useDfCutoff && df >= maxAllowedDf) continue;
    idfMap.set(term, Math.log((totalAssets + 1) / (df + 1)) + 1);
  }

  return { parsedAssets, idfMap, totalAssets };
}

/**
 * Compute secondary stack affinity tie-breaker boost for an asset that already passed relevance.
 * Disabled for `refs/*` personal reference sheets so tech-stack mentions don't skew profile facts.
 * @param {Record<string, any>} meta
 * @param {string} kindCategory
 * @param {Set<string>} activeStackSet
 * @returns {number}
 */
function computeStackTieBreaker(meta, kindCategory, activeStackSet) {
  if (activeStackSet.size === 0 || meta.topic === "refs") return 0;
  const hay = [
    kindCategory,
    meta.categoryLabel,
    meta.topicLabel,
    ...(Array.isArray(meta.stack) ? meta.stack : []),
    ...(Array.isArray(meta.tags) ? meta.tags : [])
  ]
    .filter(Boolean)
    .map((v) => String(v).toLowerCase());

  let hits = 0;
  for (const signal of activeStackSet) {
    if (hay.some((field) => field === signal || field.includes(signal))) {
      hits += 1;
    }
  }
  return Math.min(hits * 0.6, 1.2);
}

/**
 * Recall the most relevant bricks and notes using precision field-isolated matching
 * with automatic workspace tech-stack tie-breaking.
 * @param {string} root
 * @param {{
 *   query: string,
 *   cwd?: string,
 *   stack?: string[],
 *   maxBricks?: number,
 *   maxNotes?: number,
 *   excludeKeys?: string[]
 * }} options
 */
export function recallContext(
  root,
  { query, cwd, stack = [], maxBricks = 3, maxNotes = 3, excludeKeys = [] }
) {
  const detectedStack = detectWorkspaceStack(cwd);
  const activeStack = [
    ...new Set([...detectedStack, ...stack.map((s) => String(s).trim().toLowerCase())].filter(Boolean))
  ];
  const activeStackSet = new Set(activeStack);
  const excludeSet = new Set(Array.isArray(excludeKeys) ? excludeKeys : []);

  if (isEchoInput(query)) {
    return { detectedStack: activeStack, bricks: [], notes: [], compactText: "" };
  }

  const sanitized = sanitizeQuery(query);
  if (sanitized.replace(/[\s\p{P}]/gu, "").length < 2) {
    return { detectedStack: activeStack, bricks: [], notes: [], compactText: "" };
  }
  const sanitizedLower = sanitized.toLowerCase();

  const bricks = maxBricks > 0 ? readAllBricks(root) : [];
  const notes = maxNotes > 0 ? readAllNotes(root) : [];
  const allAssets = [
    ...bricks.map((meta) => ({
      id: meta.id,
      kind: "brick",
      meta,
      title: meta.title,
      aliases: meta.aliases,
      tags: meta.tags,
      triggers: meta.triggers,
      symptoms: []
    })),
    ...notes.map((meta) => ({
      id: meta.id,
      kind: "note",
      meta,
      title: meta.title,
      aliases: meta.aliases,
      tags: meta.tags,
      triggers: meta.triggers,
      symptoms: meta.symptoms
    }))
  ];

  if (allAssets.length === 0) {
    return { detectedStack: activeStack, bricks: [], notes: [], compactText: "" };
  }

  const { parsedAssets, idfMap, totalAssets } = buildPrecisionIndex(allAssets);
  const isSmallCorpus = totalAssets < 6;
  const minScoreGate = isSmallCorpus ? 2.5 : 4.2;

  const scoredBricks = [];
  const scoredNotes = [];

  for (const asset of parsedAssets) {
    const excludeKey = `${asset.kind}:${asset.id}`;
    if (excludeSet.has(excludeKey)) continue;

    let queryScore = 0;
    const matchedTerms = new Set();
    let hasStrongSingleAnchor = false;

    for (const phrase of asset.rawPhrases) {
      const isSpecificCompound = phrase.length >= 6 || /[a-z0-9][-_x][a-z0-9]/i.test(phrase);
      if (!isSpecificCompound && !isSmallCorpus) continue;
      if (queryMatchesAnchor(sanitizedLower, phrase)) {
        queryScore += 4.5;
        hasStrongSingleAnchor = true;
      }
    }

    for (const term of asset.identityTerms) {
      const idf = idfMap.get(term);
      if (!idf) continue;
      if (queryMatchesAnchor(sanitizedLower, term)) {
        matchedTerms.add(term);
        queryScore += idf * 1.6;
        const isUniqueTechnical =
          (ASCII_TOKEN_RE.test(term) && term.length >= 3 && idf >= 2.0) ||
          (CJK_RE.test(term) && term.length >= 3 && idf >= 2.0);
        if (isUniqueTechnical) {
          hasStrongSingleAnchor = true;
        }
      }
    }

    let bestSymptomBonus = 0;
    let hasSymptomPair = false;
    for (const sym of asset.symptomSentences) {
      const hits = [];
      for (const term of sym.terms) {
        const idf = idfMap.get(term);
        if (!idf) continue;
        if (queryMatchesAnchor(sanitizedLower, term)) {
          hits.push({ term, idf });
        }
      }
      if (hits.length >= 2) {
        hasSymptomPair = true;
        const symScore = hits.reduce((sum, h) => sum + h.idf, 0) * 1.4;
        if (symScore > bestSymptomBonus) bestSymptomBonus = symScore;
        for (const h of hits) matchedTerms.add(h.term);
      }
    }
    queryScore += bestSymptomBonus;

    const qualified = isSmallCorpus
      ? matchedTerms.size >= 1 || hasStrongSingleAnchor
      : matchedTerms.size >= 2 || hasSymptomPair || (hasStrongSingleAnchor && queryScore >= minScoreGate);

    if (!qualified || queryScore < minScoreGate) continue;

    const kindCategory = asset.kind === "brick" ? asset.meta.category : asset.meta.topic;
    const stackBoost = computeStackTieBreaker(asset.meta, kindCategory, activeStackSet);
    const totalScore = Number((queryScore + stackBoost).toFixed(3));

    const entry = {
      meta: asset.meta,
      queryScore,
      score: totalScore
    };

    if (asset.kind === "brick") scoredBricks.push(entry);
    else scoredNotes.push(entry);
  }

  scoredBricks.sort((a, b) => b.score - a.score || String(a.meta.id).localeCompare(String(b.meta.id)));
  scoredNotes.sort((a, b) => b.score - a.score || String(a.meta.id).localeCompare(String(b.meta.id)));

  const overallTopQueryScore = Math.max(
    scoredBricks[0]?.queryScore || 0,
    scoredNotes[0]?.queryScore || 0
  );
  const pruneFloor = overallTopQueryScore * 0.6;

  const topBricks = scoredBricks
    .filter((item) => item.queryScore >= pruneFloor)
    .slice(0, maxBricks)
    .map((x) => ({
      id: x.meta.id,
      title: x.meta.title || x.meta.name,
      version: x.meta.version || "1.0.0",
      summary: x.meta.summary,
      score: x.score
    }));

  const topNotes = scoredNotes
    .filter((item) => item.queryScore >= pruneFloor)
    .slice(0, maxNotes)
    .map((x) => ({
      id: x.meta.id,
      title: x.meta.title || x.meta.slug,
      summary: x.meta.summary,
      score: x.score
    }));

  const lines = [];
  for (const b of topBricks) {
    lines.push(`- [Brick] \`${b.id}\` (v${b.version}) | ${b.title} — ${shorten(b.summary)}`);
  }
  for (const n of topNotes) {
    lines.push(`- ${getNoteBadge(n.id)} \`${n.id}\` | ${n.title} — ${shorten(n.summary)}`);
  }

  return {
    detectedStack: activeStack,
    bricks: topBricks,
    notes: topNotes,
    compactText: lines.join("\n")
  };
}
