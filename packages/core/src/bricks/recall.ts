/**
 * 三层渐进式披露索引生成（buildProgressiveIndex）与透明 IDF+工作区技术栈精排召回（recallContext）。
 * 通过字段隔离、停用词过滤、动态 DF 上限剪枝与双关键词门禁，避免黑盒打分并控制高误报。
 */
import fs from "node:fs";
import path from "node:path";
import { getDatabase } from "../db/database.js";
import { getPersonaConfig } from "../persona/personaConfig.js";
import {
  compilePersonaPrompt,
  getPersonaObservationsPath,
  parseObservationsMarkdown
} from "../persona/personaFiles.js";
import { searchDialogues } from "../persona/dialogueHistory.js";
import type {
  BrickMeta,
  CompiledPersonaContext,
  DialogueSearchHit,
  NoteDomain,
  NoteMeta,
  VaultSearchHit
} from "../schemas/index.js";
import { searchVault } from "../vault/vaultStore.js";
import { readAllBricks } from "./bricksStore.js";
import { formatNoteDomainLabel, normalizeNoteDomain } from "./noteTaxonomy.js";
import { readAllNotes } from "./notesStore.js";

const CJK_WORD_SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });

const ECHO_PATTERNS = [
  /\[AI Bricks Auto-Recall\]/i,
  /call\s+bricks\/get_brick/i,
  /mcp__bricks__/i,
  /mcp__myvibe__/i,
  /\bbricks_status\b/i
];
const BADGE_LINE_RE = /^\s*(?:[-*]\s*)?\[(?:Brick|Preference|Pitfall|Pattern|Reference|Note)(?:·[^\]]+)?\]/i;

const UNIVERSAL_STOPWORDS = new Set([
  "ai", "app", "web", "h5", "ui", "ux", "ts", "js", "vue", "vue3", "react", "css",
  "node", "nodejs", "python", "java", "uniapp", "uni-app", "flutter", "mysql", "postgresql",
  "fastapi", "spring", "springboot", "utils", "prefs", "refs", "pitfalls", "patterns",
  "bricks", "notes", "brick", "note", "mcp", "myvibe", "json", "pdf",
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

/** 探测工作区所属项目名、工程端层倾向与技术栈信号，作为精排上下文加权/跨专项防串台依据 */
export function detectWorkspaceContext(cwd?: string): {
  projectName?: string;
  domains: NoteDomain[];
  stack: string[];
} {
  if (!cwd || typeof cwd !== "string") {
    return { domains: [], stack: [] };
  }
  const signals = new Set<string>();
  const domainSet = new Set<NoteDomain>();
  const resolved = path.resolve(cwd);
  const baseName = path.basename(resolved).trim().toLowerCase();
  const projectName = baseName && baseName !== path.parse(resolved).root.toLowerCase() ? baseName : undefined;

  const exists = (rel: string) => {
    try {
      return fs.existsSync(path.join(cwd, rel));
    } catch {
      return false;
    }
  };

  let hasUiFramework = false;
  let hasServerFramework = false;

  if (exists("pages.json") || exists("manifest.json")) {
    signals.add("uniapp");
    signals.add("微信小程序");
    domainSet.add("mobile");
  }
  if (exists("project.config.json")) {
    signals.add("微信小程序");
    domainSet.add("mobile");
  }
  if (exists("pubspec.yaml")) {
    signals.add("flutter");
    domainSet.add("mobile");
  }
  if (exists("pom.xml") || exists("build.gradle") || exists("go.mod")) {
    hasServerFramework = true;
  }

  try {
    const pkgPath = path.join(cwd, "package.json");
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      const depNames = Object.keys(deps);
      const hasDep = (name: string) => Object.prototype.hasOwnProperty.call(deps, name);

      if (hasDep("@dcloudio/uni-app")) {
        signals.add("uniapp");
        signals.add("微信小程序");
        domainSet.add("mobile");
      }
      if (hasDep("electron")) {
        signals.add("electron");
        domainSet.add("desktop");
      }
      if (hasDep("vue") || hasDep("nuxt") || hasDep("element-plus") || hasDep("ant-design-vue")) {
        signals.add("vue");
        signals.add("vue-ui");
        hasUiFramework = true;
      }
      if (hasDep("react") || hasDep("next")) {
        signals.add("react");
        signals.add("react-ui");
        hasUiFramework = true;
      }
      if (hasDep("tailwindcss")) signals.add("tailwind");
      if (hasDep("typescript") || depNames.some((d) => d.startsWith("@types/"))) signals.add("typescript");
      if (hasDep("express") || hasDep("fastify") || hasDep("koa") || hasDep("@nestjs/core")) {
        signals.add("node-backend");
        hasServerFramework = true;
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
        hasServerFramework = true;
      }
      if (text.includes("fastapi") || text.includes("flask") || text.includes("django")) {
        signals.add("python");
        hasServerFramework = true;
      }
    }
  } catch {
    // Ignore
  }

  if (hasUiFramework && hasServerFramework) {
    domainSet.add("fullstack");
    domainSet.add("frontend");
    domainSet.add("backend");
  } else if (hasUiFramework) {
    domainSet.add("frontend");
  } else if (hasServerFramework) {
    domainSet.add("backend");
  }

  return {
    ...(projectName ? { projectName } : {}),
    domains: [...domainSet],
    stack: [...signals]
  };
}

/** 识别并探测当前工作区目录的技术栈信号，仅作为平分/接近场景的轻量加权依据 */
export function detectWorkspaceStack(cwd?: string): string[] {
  return detectWorkspaceContext(cwd).stack;
}

function shorten(text: string, maxLen = 60): string {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function getNoteBadge(note: string | { id: string; domain?: NoteDomain | string; projects?: string[] }): string {
  const id = typeof note === "string" ? note : note.id;
  let topicTag = "Note";
  if (id.startsWith("prefs/")) topicTag = "Preference";
  else if (id.startsWith("pitfalls/")) topicTag = "Pitfall";
  else if (id.startsWith("patterns/")) topicTag = "Pattern";
  else if (id.startsWith("refs/")) topicTag = "Reference";

  if (typeof note === "string") {
    return `[${topicTag}]`;
  }

  const parts = [topicTag];
  if (note.domain) {
    parts.push(formatNoteDomainLabel(note.domain));
  }
  if (Array.isArray(note.projects) && note.projects.length > 0) {
    parts.push(note.projects[0]);
  }
  return `[${parts.join("·")}]`;
}

/**
 * 第一层渐进式披露目录（注入 MCP Server instructions）：
 * <= maxInlineAssets 条时直列精简清单，超阈值切换分类概览并附带文件台汇总提示。
 */
export function buildProgressiveIndex(
  root: string,
  { maxInlineAssets = 30 }: { maxInlineAssets?: number } = {}
): string {
  const bricks = readAllBricks(root);
  const notes = readAllNotes(root);
  const total = bricks.length + notes.length;

  let vaultCount = 0;
  try {
    const dbPath = path.join(root, "myvibe.sqlite");
    if (fs.existsSync(dbPath)) {
      const db = getDatabase(root);
      const row = db.prepare("SELECT COUNT(*) AS cnt FROM assets WHERE kind = 'file'").get() as
        | { cnt: number }
        | undefined;
      vaultCount = row?.cnt || 0;
    }
  } catch {
    vaultCount = 0;
  }

  const lines: string[] = [];

  if (total === 0) {
    lines.push("Local bricks/notes catalog is currently empty.");
  } else if (total <= maxInlineAssets) {
    lines.push(
      `[Local Catalog (${total} assets — scan before calling get_brick/get_note; skip if unrelated)]`
    );
    for (const b of bricks) {
      lines.push(`- [Brick] \`${b.id}\` (v${b.version || "1.0.0"}) | ${b.title || b.name}`);
    }
    for (const n of notes) {
      lines.push(`- ${getNoteBadge(n)} \`${n.id}\` | ${n.title || n.slug}`);
    }
  } else {
    const countBy = <T>(items: T[], keyFn: (x: T) => string) => {
      const map = new Map<string, number>();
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
    lines.push(`[Local Catalog Overview (${total} assets — call recall_context(intent, cwd) to search)]`);
    lines.push(`- Bricks (${bricks.length}): ${brickSummary}`);
    lines.push(`- Notes (${notes.length}): ${noteSummary}`);
  }

  if (vaultCount > 0) {
    lines.push(
      `[Document Vault (${vaultCount} local files managed/linked — call search_vault(query) and read_file_chunk(id, chunkIndex) only when searching user documents)]`
    );
  }

  return lines.join("\n");
}

function isEchoInput(query: string): boolean {
  const raw = String(query || "");
  if (ECHO_PATTERNS.some((re) => re.test(raw))) return true;
  let badgeLines = 0;
  for (const line of raw.split(/\r?\n/)) {
    if (BADGE_LINE_RE.test(line)) badgeLines += 1;
  }
  return badgeLines >= 2;
}

function sanitizeQuery(raw: string): string {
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

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function queryMatchesAnchor(sanitizedLower: string, term: string): boolean {
  if (!term || term.length < 2) return false;
  if (ASCII_TOKEN_RE.test(term)) {
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(term)}(?:[^a-z0-9]|$)`, "i");
    return re.test(sanitizedLower);
  }
  return sanitizedLower.includes(term);
}

function extractTermsFromText(text: string): string[] {
  const cleaned = String(text || "").toLowerCase();
  if (!cleaned) return [];
  const terms = new Set<string>();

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
    if (!UNIVERSAL_STOPWORDS.has(w)) terms.add(w);
  }
  return [...terms];
}

interface PrecisionAsset {
  id: string;
  kind: "brick" | "note";
  meta: BrickMeta | NoteMeta;
  identityTerms: string[];
  summaryTerms: string[];
  rawPhrases: string[];
  symptomSentences: Array<{ raw: string; terms: string[] }>;
}

function buildPrecisionIndex(
  assets: Array<{
    id: string;
    kind: "brick" | "note";
    meta: BrickMeta | NoteMeta;
    title?: string;
    summary?: string;
    aliases?: string[];
    tags?: string[];
    triggers?: string[];
    symptoms?: string[];
  }>
) {
  const totalAssets = assets.length;
  const docFreq = new Map<string, number>();
  const parsedAssets: PrecisionAsset[] = [];

  for (const asset of assets) {
    const identityPhrases = [
      ...(asset.title ? [asset.title] : []),
      ...(Array.isArray(asset.aliases) ? asset.aliases : []),
      ...(Array.isArray(asset.tags) ? asset.tags : []),
      ...(Array.isArray(asset.triggers) ? asset.triggers : [])
    ];

    const identityTerms = new Set<string>();
    const rawPhrases = new Set<string>();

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

    const summaryTerms = extractTermsFromText(asset.summary || "").filter((t) => !identityTerms.has(t));

    const symptomSentences = (Array.isArray(asset.symptoms) ? asset.symptoms : []).map((sym) => ({
      raw: String(sym || ""),
      terms: extractTermsFromText(sym)
    }));

    const allAssetTerms = new Set([...identityTerms, ...symptomSentences.flatMap((s) => s.terms)]);
    for (const term of allAssetTerms) {
      docFreq.set(term, (docFreq.get(term) || 0) + 1);
    }

    parsedAssets.push({
      id: asset.id,
      kind: asset.kind,
      meta: asset.meta,
      identityTerms: [...identityTerms],
      summaryTerms,
      rawPhrases: [...rawPhrases],
      symptomSentences
    });
  }

  const useDfCutoff = totalAssets >= 6;
  const maxAllowedDf = Math.max(2, Math.floor(totalAssets * 0.4));
  const idfMap = new Map<string, number>();
  for (const [term, df] of docFreq.entries()) {
    if (useDfCutoff && df >= maxAllowedDf) continue;
    idfMap.set(term, Math.log((totalAssets + 1) / (df + 1)) + 1);
  }

  return { parsedAssets, idfMap, totalAssets };
}

function computeStackTieBreaker(
  meta: BrickMeta | NoteMeta,
  kindCategory: string,
  activeStackSet: Set<string>
): number {
  if (activeStackSet.size === 0) return 0;
  if ("topic" in meta && meta.topic === "refs") return 0;

  const categoryOrTopicLabel = "categoryLabel" in meta ? meta.categoryLabel : meta.topicLabel;
  const hay = [
    kindCategory,
    categoryOrTopicLabel,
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

export interface RecallContextResult {
  detectedStack: string[];
  bricks: Array<{ id: string; title: string; version: string; summary: string; score: number }>;
  notes: Array<{
    id: string;
    title: string;
    summary: string;
    domain?: NoteDomain;
    projects?: string[];
    score: number;
  }>;
  vaultHits?: VaultSearchHit[];
  dialogueHits?: DialogueSearchHit[];
  personaContext?: CompiledPersonaContext;
  compactText: string;
}

/** 基于透明 IDF 与症状短语双锚点进行精准召回，可选联合文档台与跨会话永久对话索引作紧凑兜底 */
export function recallContext(
  root: string,
  {
    query,
    cwd,
    stack = [],
    maxBricks = 3,
    maxNotes = 3,
    excludeKeys = [],
    includeVault = false,
    includeDialogues = false,
    maxVault = 3,
    maxDialogues = 3
  }: {
    query: string;
    cwd?: string;
    stack?: string[];
    maxBricks?: number;
    maxNotes?: number;
    excludeKeys?: string[];
    includeVault?: boolean;
    includeDialogues?: boolean;
    maxVault?: number;
    maxDialogues?: number;
  }
): RecallContextResult {
  const wsContext = detectWorkspaceContext(cwd);
  const detectedStack = wsContext.stack;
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
      kind: "brick" as const,
      meta,
      title: meta.title,
      summary: meta.summary,
      aliases: meta.aliases,
      tags: meta.tags,
      triggers: meta.triggers,
      symptoms: []
    })),
    ...notes.map((meta) => ({
      id: meta.id,
      kind: "note" as const,
      meta,
      title: meta.title,
      summary: meta.summary,
      aliases: meta.aliases,
      tags: meta.tags,
      triggers: meta.triggers,
      symptoms: meta.symptoms
    }))
  ];

  const appendCrossStoreHits = (
    baseLines: string[],
    hasPrimaryHits: boolean
  ): { vaultHits: VaultSearchHit[]; dialogueHits: DialogueSearchHit[]; lines: string[] } => {
    const lines = [...baseLines];
    let vaultHits: VaultSearchHit[] = [];
    let dialogueHits: DialogueSearchHit[] = [];

    if (includeVault && maxVault > 0) {
      try {
        const rawVault = searchVault(root, { query, limit: Math.max(maxVault, 5) });
        vaultHits = rawVault
          .filter((h) => h.score >= 6 || (!hasPrimaryHits && h.score >= 1.2))
          .slice(0, maxVault);
        for (const v of vaultHits) {
          const loc = v.matchedLocator ? ` (${v.matchedLocator})` : "";
          const desc = v.snippet || v.companionPreview || v.resolvedPath;
          lines.push(`- [Vault File] \`${v.id}\` | ${v.title}${loc} — ${shorten(desc, 90)}`);
        }
      } catch {
        // 忽略文档台检索异常，保证主召回稳定
      }
    }

    if (includeDialogues && maxDialogues > 0) {
      try {
        const rawDialogues = searchDialogues(root, { query, limit: Math.max(maxDialogues, 5) });
        dialogueHits = rawDialogues
          .filter((d) => d.score >= 6 || (!hasPrimaryHits && d.score >= 1.5))
          .slice(0, maxDialogues);
        for (const d of dialogueHits) {
          const ref = d.conversationUri || d.sessionId;
          const ws = d.workspaceLabel ? ` (${d.workspaceLabel})` : "";
          lines.push(`- [Past Dialogue] ${ref}${ws} | ${shorten(d.snippet || d.userQuery, 95)}`);
        }
      } catch {
        // 忽略对话历史检索异常，保证主召回稳定
      }
    }

    return { vaultHits, dialogueHits, lines };
  };

  if (allAssets.length === 0) {
    const personaCtx = compilePersonaPrompt(root, {
      intent: query,
      cwd,
      mode: "contextual",
      maxTokens: 240
    });
    const baseLines = personaCtx.promptBlock ? [personaCtx.promptBlock] : [];
    const cross = appendCrossStoreHits(baseLines, false);
    return {
      detectedStack: activeStack,
      bricks: [],
      notes: [],
      ...(cross.vaultHits.length > 0 ? { vaultHits: cross.vaultHits } : {}),
      ...(cross.dialogueHits.length > 0 ? { dialogueHits: cross.dialogueHits } : {}),
      ...(personaCtx.promptBlock ? { personaContext: personaCtx } : {}),
      compactText: cross.lines.join("\n")
    };
  }

  const { parsedAssets, idfMap, totalAssets } = buildPrecisionIndex(allAssets);
  const isSmallCorpus = totalAssets < 6;
  const minScoreGate = isSmallCorpus ? 2.5 : 4.2;

  const scoredBricks: Array<{ meta: BrickMeta; queryScore: number; score: number }> = [];
  const scoredNotes: Array<{ meta: NoteMeta; queryScore: number; score: number }> = [];

  for (const asset of parsedAssets) {
    if (excludeSet.has(`${asset.kind}:${asset.id}`)) continue;

    let queryScore = 0;
    const matchedTerms = new Set<string>();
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

    for (const term of asset.summaryTerms) {
      const idf = idfMap.get(term);
      if (!idf) continue;
      if (queryMatchesAnchor(sanitizedLower, term)) {
        matchedTerms.add(term);
        queryScore += idf * 0.75;
      }
    }

    let bestSymptomBonus = 0;
    let hasSymptomPair = false;
    for (const sym of asset.symptomSentences) {
      const hits: Array<{ term: string; idf: number }> = [];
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

    if (asset.kind === "brick") {
      const meta = asset.meta as BrickMeta;
      const stackBoost = computeStackTieBreaker(meta, meta.category, activeStackSet);
      scoredBricks.push({ meta, queryScore, score: Number((queryScore + stackBoost).toFixed(3)) });
    } else {
      const meta = asset.meta as NoteMeta;
      const stackBoost = computeStackTieBreaker(meta, meta.topic, activeStackSet);
      const noteProjects = Array.isArray(meta.projects) ? meta.projects : [];
      let projectAdj = 0;
      if (noteProjects.length > 0) {
        const matchesWs = Boolean(
          wsContext.projectName && noteProjects.some((p) => p.toLowerCase() === wsContext.projectName)
        );
        const mentionedInQuery = noteProjects.some((p) =>
          queryMatchesAnchor(sanitizedLower, p.toLowerCase())
        );
        if (matchesWs || mentionedInQuery) {
          projectAdj = 1.2;
        } else if (wsContext.projectName) {
          projectAdj = -1.4;
        }
      }
      const noteDomain = normalizeNoteDomain(meta.domain);
      let domainAdj = 0;
      if (
        noteDomain &&
        (wsContext.domains.includes(noteDomain) ||
          (noteDomain === "fullstack" &&
            (wsContext.domains.includes("frontend") || wsContext.domains.includes("backend"))))
      ) {
        domainAdj = 0.4;
      }
      const totalScore = Number(Math.max(0, queryScore + stackBoost + projectAdj + domainAdj).toFixed(3));
      scoredNotes.push({ meta, queryScore, score: totalScore });
    }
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
      ...(x.meta.domain ? { domain: x.meta.domain } : {}),
      ...(x.meta.projects && x.meta.projects.length > 0 ? { projects: x.meta.projects } : {}),
      score: x.score
    }));

  const lines: string[] = [];
  for (const b of topBricks) {
    lines.push(`- [Brick] \`${b.id}\` (v${b.version}) | ${b.title} — ${shorten(b.summary)}`);
  }
  for (const n of topNotes) {
    lines.push(`- ${getNoteBadge(n)} \`${n.id}\` | ${n.title} — ${shorten(n.summary)}`);
  }

  // 分层动态路由开发者画像（L1 任务域/技术栈定向匹配 + 候选轻提示）
  const personaCtx = compilePersonaPrompt(root, {
    intent: query,
    cwd,
    mode: "contextual",
    maxTokens: 240
  });
  if (personaCtx.promptBlock) {
    lines.push(personaCtx.promptBlock);
  }

  const personaCfg = getPersonaConfig(root);
  if (personaCfg.enabled && personaCfg.mode !== "off") {
    try {
      const obsPath = getPersonaObservationsPath(root);
      if (fs.existsSync(obsPath)) {
        const obs = parseObservationsMarkdown(fs.readFileSync(obsPath, "utf8"));
        const matchingObs = obs
          .filter((c) => {
            if (!c.scope || c.scope === "global") return activeStack.length === 0;
            const scopeVal = c.scope.replace(/^stack:/i, "").toLowerCase();
            return activeStackSet.has(scopeVal);
          })
          .slice(0, 2);
        for (const item of matchingObs) {
          lines.push(`- [Persona Hint] (${item.scope}) ${shorten(item.rule)}`);
        }
      }
    } catch {
      // 忽略损坏的观察文件，避免影响主召回
    }
  }

  const hasPrimaryHits = topBricks.length > 0 || topNotes.length > 0;
  const cross = appendCrossStoreHits(lines, hasPrimaryHits);

  return {
    detectedStack: activeStack,
    bricks: topBricks,
    notes: topNotes,
    ...(cross.vaultHits.length > 0 ? { vaultHits: cross.vaultHits } : {}),
    ...(cross.dialogueHits.length > 0 ? { dialogueHits: cross.dialogueHits } : {}),
    ...(personaCtx.promptBlock ? { personaContext: personaCtx } : {}),
    compactText: cross.lines.join("\n")
  };
}
