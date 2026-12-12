/**
 * 跨会话永久问答档案与 FTS5 全文检索引擎：
 * - 将宿主搬运的 `(Q, A, 工作区, 安全文件名)` 幂等落库到 SQLite `dialogue_history` + `fts_dialogues`
 * - 独立于 `persona-streams/*.json` 的 18 轮滑动反刍队列，画像反刍裁剪后历史对话仍永久可查
 * - 严格仅保留安全文件名 basename，绝不向历史索引或检索返回泄露宿主机用户名路径或密钥
 */
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  buildFtsMatchQueries,
  getDatabase,
  runInImmediateTransaction,
  tokenizeForFts
} from "../db/database.js";
import type { DialogueHistoryRecord, DialogueSearchHit, PersonaDialogueTurn } from "../schemas/index.js";
import { redactObservationText } from "./personaConfig.js";

const MAX_MENTIONED_FILES = 12;
const STREAMS_DIR_NAME = "persona-streams";
const UUID_SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KNOWN_FILE_EXT_RE =
  /(?:pptx?|ppsx|potx|docx?|xlsx?|ods|odt|odp|pdf|md|markdown|txt|csv|tsv|html?|xml|json|jsonl|yaml|yml|zip|rar|7z|tar|tgz|epub|eml|vue|ts|tsx|js|jsx|mjs|py|java|go|rs|sql|png|jpe?g|webp|svg)/i;

const STANDALONE_FILENAME_RE = new RegExp(
  `([\\w\\u4e00-\\u9fff().+-]{1,100}\\.${KNOWN_FILE_EXT_RE.source})(?=$|[\\s\\]|\\)"'\`,;，。！？])`,
  "gi"
);

function normalizeSafeBasename(rawCandidate: string): string {
  const cleaned = String(rawCandidate || "")
    .trim()
    .replace(/^["'`(<[]+|[>"'`)\],;，。！？]+$/g, "");
  if (!cleaned || cleaned === "<local-path>" || cleaned.startsWith("<")) return "";
  const segments = cleaned.split(/[\\/]/).filter(Boolean);
  const base = (segments[segments.length - 1] || "").trim();
  if (!base || base.length < 3 || base.length > 120) return "";
  if (base.includes(":") && !base.includes(".")) return "";
  return base;
}

/** 从提问或摘要原文中安全抽取文件名 basename（在路径脱敏替换 `<local-path>` 前执行） */
export function extractSafeMentionedBasenames(rawText: string): string[] {
  const text = String(rawText || "");
  if (!text.trim()) return [];
  const out: string[] = [];
  const seen = new Set<string>();

  const pushCandidate = (raw: string) => {
    const base = normalizeSafeBasename(raw);
    if (!base) return;
    const key = base.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(base);
  };

  // 1. Antigravity @[path/to/file] 引用语法
  const atBracketRe = /@\[([^\]]+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = atBracketRe.exec(text)) !== null) {
    pushCandidate(m[1]);
    if (out.length >= MAX_MENTIONED_FILES) return out;
  }

  // 2. Windows / POSIX 绝对路径末尾文件名
  const absPathRe = /(?:[a-zA-Z]:\\|\/Users\/|\/home\/)[^\r\n"'`<>|\]]+/g;
  while ((m = absPathRe.exec(text)) !== null) {
    pushCandidate(m[0]);
    if (out.length >= MAX_MENTIONED_FILES) return out;
  }

  // 3. 正文中显式提及的带常见扩展名的文件名
  STANDALONE_FILENAME_RE.lastIndex = 0;
  while ((m = STANDALONE_FILENAME_RE.exec(text)) !== null) {
    pushCandidate(m[1]);
    if (out.length >= MAX_MENTIONED_FILES) return out;
  }

  return out;
}

function mergeMentionedFiles(existing: string[], extra: string[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const item of [...existing, ...extra]) {
    const base = normalizeSafeBasename(item);
    if (!base) continue;
    const key = base.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(base);
    if (merged.length >= MAX_MENTIONED_FILES) break;
  }
  return merged;
}

function parseJsonStringArray(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.map((x) => String(x || "").trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function upsertDialogueRowUnlocked(
  db: DatabaseSync,
  turn: PersonaDialogueTurn,
  opts: { cwd?: string; fullAssistantReply?: string } = {}
): void {
  const turnId = String(turn.turnId || "").trim();
  const sessionId = String(turn.sessionId || "").trim();
  if (!turnId || !sessionId) return;

  const userQuery = redactObservationText(String(turn.userQuery || ""), 1200);
  if (!userQuery) return;

  const candidateSummary = redactObservationText(
    String(opts.fullAssistantReply || turn.assistantSummary || ""),
    1200
  );
  const workspaceLabel = String(
    turn.workspaceLabel || (opts.cwd ? path.basename(path.resolve(opts.cwd)) : "")
  ).trim();
  const sourceAgent = String(turn.sourceAgent || "").trim();
  const createdAt = String(turn.createdAt || new Date().toISOString());
  const now = new Date().toISOString();

  const incomingFiles = mergeMentionedFiles(
    Array.isArray(turn.mentionedFiles) ? turn.mentionedFiles : [],
    extractSafeMentionedBasenames(`${turn.userQuery || ""} ${opts.fullAssistantReply || turn.assistantSummary || ""}`)
  );

  const prev = db
    .prepare(
      "SELECT workspace_label, source_agent, assistant_summary, mentioned_files_json, created_at FROM dialogue_history WHERE turn_id = ?"
    )
    .get(turnId) as
    | {
        workspace_label: string;
        source_agent: string;
        assistant_summary: string;
        mentioned_files_json: string;
        created_at: string;
      }
    | undefined;

  const finalSummary =
    prev && prev.assistant_summary.length > candidateSummary.length
      ? prev.assistant_summary
      : candidateSummary;
  const finalWorkspace = workspaceLabel || prev?.workspace_label || "";
  const finalAgent = sourceAgent || prev?.source_agent || "";
  const finalFiles = mergeMentionedFiles(
    parseJsonStringArray(prev?.mentioned_files_json),
    incomingFiles
  );
  const finalCreatedAt = prev?.created_at || createdAt;

  db.prepare(
    `INSERT OR REPLACE INTO dialogue_history (
      turn_id, session_id, source_agent, workspace_label, workspace_path,
      user_query, assistant_summary, mentioned_files_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    turnId,
    sessionId,
    finalAgent,
    finalWorkspace,
    "",
    userQuery,
    finalSummary,
    JSON.stringify(finalFiles),
    finalCreatedAt,
    now
  );

  db.prepare("DELETE FROM fts_dialogues WHERE turn_id = ?").run(turnId);
  db.prepare(
    `INSERT INTO fts_dialogues (
      turn_id, session_id, workspace_tokens, files_tokens, query_tokens, reply_tokens
    ) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    turnId,
    sessionId,
    tokenizeForFts(finalWorkspace),
    tokenizeForFts(finalFiles.join(" ")),
    tokenizeForFts(userQuery),
    tokenizeForFts(finalSummary)
  );
}

/** 幂等写入/更新单轮对话到 SQLite 永久档案与 FTS5 索引（双表原子事务，不随反刍队列裁剪） */
export function upsertDialogueHistoryTurn(
  root: string,
  turn: PersonaDialogueTurn,
  opts: { cwd?: string; fullAssistantReply?: string } = {}
): void {
  const db = getDatabase(path.resolve(root));
  runInImmediateTransaction(db, () => {
    upsertDialogueRowUnlocked(db, turn, opts);
  });
}

/** 扫描 `persona-streams/*.json` 并幂等回填缺失轮次至 SQLite 对话索引 */
export function backfillDialogueHistoryFromStreams(root: string): { imported: number } {
  const absRoot = path.resolve(root);
  const streamsDir = path.join(absRoot, STREAMS_DIR_NAME);
  if (!fs.existsSync(streamsDir)) return { imported: 0 };

  const db = getDatabase(absRoot);
  const existingRows = db.prepare("SELECT turn_id FROM dialogue_history").all() as Array<{ turn_id: string }>;
  const existingSet = new Set(existingRows.map((r) => r.turn_id));

  const pendingToInsert: PersonaDialogueTurn[] = [];
  const entries = fs.readdirSync(streamsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const fp = path.join(streamsDir, entry.name);
    let turns: PersonaDialogueTurn[] = [];
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, "utf8")) as unknown;
      if (Array.isArray(parsed)) turns = parsed as PersonaDialogueTurn[];
    } catch {
      continue;
    }

    for (const turn of turns) {
      if (!turn || typeof turn.turnId !== "string" || !turn.userQuery?.trim()) continue;
      if (existingSet.has(turn.turnId)) continue;
      existingSet.add(turn.turnId);
      pendingToInsert.push(turn);
    }
  }

  if (pendingToInsert.length === 0) return { imported: 0 };

  runInImmediateTransaction(db, () => {
    for (const turn of pendingToInsert) {
      upsertDialogueRowUnlocked(db, turn);
    }
  });

  return { imported: pendingToInsert.length };
}

function buildDialogueExcerpt(text: string, terms: string[]): string | null {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  let bestIdx = -1;
  for (const term of terms) {
    if (!term) continue;
    const idx = lower.indexOf(term);
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
    }
  }
  if (bestIdx === -1) return null;
  const start = Math.max(0, bestIdx - 28);
  const end = Math.min(clean.length, bestIdx + 120);
  return `${start > 0 ? "..." : ""}${clean.slice(start, end)}${end < clean.length ? "..." : ""}`;
}

function buildConversationUri(sessionId: string, sourceAgent: string): string | undefined {
  if (!sessionId) return undefined;
  if (sourceAgent === "antigravity" || UUID_SESSION_RE.test(sessionId)) {
    return `conversation://${sessionId}`;
  }
  return undefined;
}

/** 跨会话全历史 FTS5 + 多词子串联合检索，返回紧凑命中摘要与 Antigravity 会话 URI */
export function searchDialogues(
  root: string,
  {
    query,
    workspace,
    sessionId,
    sourceAgent,
    limit = 10
  }: {
    query: string;
    workspace?: string;
    sessionId?: string;
    sourceAgent?: string;
    limit?: number;
  }
): DialogueSearchHit[] {
  const cleanRaw = String(query || "").trim();
  if (!cleanRaw) return [];

  const absRoot = path.resolve(root);
  const db = getDatabase(absRoot);

  const countRow = db.prepare("SELECT COUNT(*) AS cnt FROM dialogue_history").get() as
    | { cnt: number }
    | undefined;
  if ((countRow?.cnt || 0) === 0) {
    backfillDialogueHistoryFromStreams(absRoot);
  }

  const built = buildFtsMatchQueries(cleanRaw);
  const safeLimit = Math.min(50, Math.max(1, Math.round(limit)));

  const baseFilters: string[] = [];
  const filterParams: SQLInputValue[] = [];
  if (workspace && workspace.trim()) {
    baseFilters.push("LOWER(dh.workspace_label) = LOWER(?)");
    filterParams.push(workspace.trim());
  }
  if (sessionId && sessionId.trim()) {
    baseFilters.push("dh.session_id = ?");
    filterParams.push(sessionId.trim());
  }
  if (sourceAgent && sourceAgent.trim()) {
    baseFilters.push("LOWER(dh.source_agent) = LOWER(?)");
    filterParams.push(sourceAgent.trim());
  }

  interface CandidateRow {
    turn_id: string;
    session_id: string;
    source_agent: string;
    workspace_label: string;
    user_query: string;
    assistant_summary: string;
    mentioned_files_json: string;
    created_at: string;
    rank_score: number;
    tier: number;
  }

  const candidateMap = new Map<string, CandidateRow>();
  const addCandidate = (row: CandidateRow) => {
    const prev = candidateMap.get(row.turn_id);
    if (!prev || row.tier < prev.tier) {
      candidateMap.set(row.turn_id, row);
    }
  };

  const runFtsTier = (matchExpr: string, tier: number, takeLimit: number) => {
    if (!matchExpr) return;
    const whereParts = ["fts_dialogues MATCH ?", ...baseFilters];
    const sql = `
      SELECT dh.turn_id, dh.session_id, dh.source_agent, dh.workspace_label,
             dh.user_query, dh.assistant_summary, dh.mentioned_files_json, dh.created_at,
             bm25(fts_dialogues, 0.0, 0.0, 2.0, 4.0, 3.0, 1.5) AS rank_score
      FROM fts_dialogues
      INNER JOIN dialogue_history dh ON dh.turn_id = fts_dialogues.turn_id
      WHERE ${whereParts.join(" AND ")}
      ORDER BY rank_score ASC, dh.created_at DESC
      LIMIT ?
    `;
    const rows = db.prepare(sql).all(matchExpr, ...filterParams, takeLimit) as Array<
      Omit<CandidateRow, "tier">
    >;
    for (const r of rows) {
      addCandidate({ ...r, tier });
    }
  };

  // Tier 1: 精确词元 AND
  if (built.andQuery) {
    runFtsTier(built.andQuery, 1, safeLimit * 2);
  }

  // Tier 1.5: 宽容 2-gram / 下划线 / 驼峰 FTS5 AND（在全表子串扫描之前执行，保障复合词与驼峰命名走索引高优召回）
  if (candidateMap.size === 0 && built.relaxedAndQuery) {
    runFtsTier(built.relaxedAndQuery, 1.5, safeLimit * 2);
  }

  // Tier 2: 多词子串补漏（仅在 FTS 索引命中不足时覆盖文件名、会话 ID、工作区等分词边缘场景）
  const subTerms =
    built.primaryTerms.length > 0 ? built.primaryTerms.slice(0, 8) : [cleanRaw.toLowerCase()];
  if (candidateMap.size < safeLimit && subTerms.length > 0) {
    const termClauses = subTerms.map(
      () =>
        `(instr(LOWER(dh.user_query), ?) > 0 OR instr(LOWER(dh.assistant_summary), ?) > 0 OR instr(LOWER(dh.mentioned_files_json), ?) > 0 OR instr(LOWER(dh.workspace_label), ?) > 0 OR instr(LOWER(dh.session_id), ?) > 0)`
    );
    const termParams: SQLInputValue[] = [];
    for (const t of subTerms) {
      termParams.push(t, t, t, t, t);
    }
    const whereClause = [...baseFilters, ...termClauses].join(" AND ");
    const sql = `
      SELECT dh.turn_id, dh.session_id, dh.source_agent, dh.workspace_label,
             dh.user_query, dh.assistant_summary, dh.mentioned_files_json, dh.created_at,
             -1.5 AS rank_score
      FROM dialogue_history dh
      WHERE ${whereClause}
      ORDER BY dh.created_at DESC
      LIMIT ?
    `;
    const subRows = db
      .prepare(sql)
      .all(...filterParams, ...termParams, safeLimit * 2) as Array<Omit<CandidateRow, "tier">>;
    for (const r of subRows) {
      addCandidate({ ...r, tier: 2 });
    }
  }

  // Tier 3: OR 兜底（仅在前序阶段全部零命中时触发，多词查询要求至少命中 2 个主词元）
  if (candidateMap.size === 0 && built.orQuery && built.orQuery !== built.andQuery) {
    runFtsTier(built.orQuery, 3, safeLimit * 3);
  }

  const excerptTerms = built.expandedTerms.length > 0 ? built.expandedTerms : [cleanRaw.toLowerCase()];
  const minOrHits = built.primaryTerms.length >= 3 ? 2 : 1;

  const hits: Array<DialogueSearchHit & { _tier: number }> = [];
  for (const row of candidateMap.values()) {
    const files = parseJsonStringArray(row.mentioned_files_json);
    const combinedLower =
      `${row.workspace_label} ${files.join(" ")} ${row.user_query} ${row.assistant_summary}`.toLowerCase();

    let tier3OverlapBias = 0;
    if (row.tier === 3) {
      let matchedCnt = 0;
      for (const pt of built.primaryTerms) {
        if (combinedLower.includes(pt)) matchedCnt += 1;
      }
      if (built.primaryTerms.length >= 3 && matchedCnt < minOrHits) continue;
      tier3OverlapBias =
        built.primaryTerms.length > 0
          ? Number(((matchedCnt / built.primaryTerms.length) * 3).toFixed(4))
          : 0;
    }

    const fileExcerpt = files.length > 0 ? buildDialogueExcerpt(files.join(", "), excerptTerms) : null;
    const queryExcerpt = buildDialogueExcerpt(row.user_query, excerptTerms);
    const replyExcerpt = buildDialogueExcerpt(row.assistant_summary, excerptTerms);
    const wsExcerpt = buildDialogueExcerpt(row.workspace_label, excerptTerms);

    let matchedIn: DialogueSearchHit["matchedIn"] = "query";
    let snippet = "";
    if (fileExcerpt && !queryExcerpt) {
      matchedIn = "file";
      snippet = `提及文件：${fileExcerpt}`;
    } else if (queryExcerpt) {
      matchedIn = "query";
      snippet = queryExcerpt;
    } else if (replyExcerpt) {
      matchedIn = "reply";
      snippet = replyExcerpt;
    } else if (wsExcerpt) {
      matchedIn = "workspace";
      snippet = `工作区：${wsExcerpt}`;
    } else {
      snippet = row.user_query.slice(0, 140);
    }

    const tierBias = row.tier === 1 ? 10 : row.tier === 1.5 ? 8 : row.tier === 2 ? 6 : tier3OverlapBias;
    const bm25Score = Number((-Number(row.rank_score || 0)).toFixed(4));
    const score = Number((tierBias + bm25Score).toFixed(4));
    const convUri = buildConversationUri(row.session_id, row.source_agent);

    hits.push({
      turnId: row.turn_id,
      sessionId: row.session_id,
      sourceAgent: row.source_agent,
      workspaceLabel: row.workspace_label,
      mentionedFiles: files,
      userQuery: row.user_query,
      assistantSummary: row.assistant_summary,
      snippet,
      matchedIn,
      score,
      createdAt: row.created_at,
      ...(convUri ? { conversationUri: convUri } : {}),
      _tier: row.tier
    });
  }

  hits.sort((a, b) => {
    if (a._tier !== b._tier) return a._tier - b._tier;
    if (b.score !== a.score) return b.score - a.score;
    return b.createdAt.localeCompare(a.createdAt);
  });

  return hits.slice(0, safeLimit).map(({ _tier: _ignored, ...rest }) => rest);
}

export function getDialogueHistoryStats(root: string): { totalTurns: number; totalSessions: number } {
  const db = getDatabase(path.resolve(root));
  const row = db
    .prepare("SELECT COUNT(*) AS turns, COUNT(DISTINCT session_id) AS sessions FROM dialogue_history")
    .get() as { turns: number; sessions: number } | undefined;
  return {
    totalTurns: Number(row?.turns || 0),
    totalSessions: Number(row?.sessions || 0)
  };
}

interface DialogueHistoryDbRow {
  turn_id: string;
  session_id: string;
  source_agent: string | null;
  workspace_label: string | null;
  workspace_path: string | null;
  user_query: string | null;
  assistant_summary: string | null;
  mentioned_files_json: string | null;
  created_at: string;
  updated_at: string;
}

export function listRecentDialogueRecords(root: string, limit = 20): DialogueHistoryRecord[] {
  const db = getDatabase(path.resolve(root));
  const rows = db
    .prepare(
      `SELECT turn_id, session_id, source_agent, workspace_label, workspace_path,
              user_query, assistant_summary, mentioned_files_json, created_at, updated_at
       FROM dialogue_history
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(limit) as unknown as DialogueHistoryDbRow[];
  return rows.map((r) => ({
    turnId: String(r.turn_id),
    sessionId: String(r.session_id),
    sourceAgent: String(r.source_agent || ""),
    workspaceLabel: String(r.workspace_label || ""),
    workspacePath: String(r.workspace_path || ""),
    userQuery: String(r.user_query || ""),
    assistantSummary: String(r.assistant_summary || ""),
    mentionedFiles: parseJsonStringArray(r.mentioned_files_json),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  }));
}
