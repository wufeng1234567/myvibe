/**
 * 文件台（Document Vault）四级全文检索与深层分段定位子模块：
 * 严格按 Tier 1（精确 FTS5 AND）→ Tier 1.5（2-gram/驼峰/下划线 FTS5 AND）→ Tier 2（多词子串 `instr` 补漏）→ Tier 3（宽泛 OR 降权兜底）顺序检索，
 * 避免全表子串扫描压制高优 FTS5 复合词索引并显著降低常规检索延迟。
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { buildFtsMatchQueries, getDatabase } from "../db/database.js";
import { describeFileType } from "../extractors/fileTypes.js";
import type { VaultAsset, VaultListFilters, VaultSearchHit, VaultSubKind } from "../schemas/index.js";
import {
  ASSET_SELECT_COLUMNS,
  type VaultAssetDbRow,
  mapBatchedRowToVaultAsset,
  readCompanionContent
} from "./vaultCommon.js";

interface VaultAssetRankedDbRow extends VaultAssetDbRow {
  rank_score?: number | null;
}

function countKeywordOccurrences(text: string, keywords: string[]): number {
  if (!text || keywords.length === 0) return 0;
  const lower = text.toLowerCase();
  let total = 0;
  for (const kw of keywords) {
    if (!kw) continue;
    let pos = 0;
    while (pos < lower.length) {
      const idx = lower.indexOf(kw, pos);
      if (idx === -1) break;
      total += 1;
      pos = idx + kw.length;
      if (total >= 999) return 999;
    }
  }
  return total;
}

/** 从原始分段文本与完整伴生便签中提取命中摘要、计数与页码/工作表定位器（先查前 6 段，未命中再 SQL 精准跳页） */
function inspectHitDetails(
  db: DatabaseSync,
  root: string,
  mapped: VaultAsset,
  exactTerms: string[],
  expandedTerms: string[]
): {
  snippet: string;
  matchCount: number;
  matchedIn: "title" | "content" | "remark";
  matchedLocator?: string;
} {
  const findExcerpt = (source: string, terms: string[]): string | null => {
    const clean = source.replace(/\s+/g, " ").trim();
    if (!clean) return null;
    const lower = clean.toLowerCase();
    let bestIdx = -1;
    for (const kw of terms) {
      if (!kw) continue;
      const idx = lower.indexOf(kw);
      if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
        bestIdx = idx;
      }
    }
    if (bestIdx === -1) return null;
    const start = Math.max(0, bestIdx - 22);
    const end = Math.min(clean.length, bestIdx + 86);
    return `${start > 0 ? "..." : ""}${clean.slice(start, end)}${end < clean.length ? "..." : ""}`;
  };

  const primaryList = exactTerms.length > 0 ? exactTerms : expandedTerms;
  const fallbackList = expandedTerms.length > 0 ? expandedTerms : exactTerms;

  const companionFull =
    mapped.companionNotePath && (mapped.companionPreview || mapped.indexStatus === "ready")
      ? readCompanionContent(root, mapped.companionNotePath).slice(0, 65_536) || mapped.companionPreview
      : mapped.companionPreview;

  const scanSamples = (
    samples: Array<{ locator: string; sample: string }>,
    terms: string[]
  ): { hits: number; snippet: string | null; locator?: string } => {
    let hits = 0;
    let snippet: string | null = null;
    let locator: string | undefined;
    for (const row of samples) {
      const txt = row.sample || "";
      const c = countKeywordOccurrences(txt, terms);
      if (c > 0) {
        hits += c;
        if (!snippet) {
          snippet = findExcerpt(txt, terms);
          locator = row.locator || undefined;
        }
      }
    }
    return { hits, snippet, locator };
  };

  const frontSamples = db
    .prepare(
      "SELECT locator, substr(raw_text, 1, 16000) AS sample FROM extracted_chunks WHERE asset_id = ? ORDER BY chunk_index ASC LIMIT 6"
    )
    .all(mapped.id) as Array<{ locator: string; sample: string }>;

  const queryDeepSamples = (terms: string[]): Array<{ locator: string; sample: string }> => {
    if (mapped.chunkCount <= 6) return [];
    const probes = terms.filter(Boolean).slice(0, 6);
    if (probes.length === 0) return [];
    const whereOr = probes.map(() => "instr(LOWER(substr(raw_text, 1, 16000)), ?) > 0").join(" OR ");
    return db
      .prepare(
        `SELECT locator, substr(raw_text, 1, 16000) AS sample
         FROM extracted_chunks
         WHERE asset_id = ? AND chunk_index >= 6 AND (${whereOr})
         ORDER BY chunk_index ASC
         LIMIT 4`
      )
      .all(mapped.id, ...probes) as Array<{ locator: string; sample: string }>;
  };

  const scanBodyForTerms = (terms: string[]) => {
    const front = scanSamples(frontSamples, terms);
    if (front.snippet) return front;
    const deepRows = queryDeepSamples(terms);
    if (deepRows.length > 0) return scanSamples(deepRows, terms);
    return front;
  };

  // 1) 优先用原始精确词在正文（含深层分段）与完整伴生备注中匹配，防止派生子词抢占精确命中
  const primaryBody = scanBodyForTerms(primaryList);
  const primaryRemarkCount = countKeywordOccurrences(companionFull, primaryList);
  if (primaryBody.snippet) {
    return {
      snippet: primaryBody.snippet,
      matchCount: Math.max(1, Math.min(999, primaryBody.hits + primaryRemarkCount)),
      matchedIn: "content",
      matchedLocator: primaryBody.locator
    };
  }
  if (companionFull) {
    const primaryCompExcerpt = findExcerpt(companionFull, primaryList);
    if (primaryCompExcerpt) {
      return {
        snippet: primaryCompExcerpt,
        matchCount: Math.max(1, Math.min(999, primaryRemarkCount)),
        matchedIn: "remark"
      };
    }
  }

  // 2) 若精确词未命中正文与伴生备注（例如复合中文词或驼峰拆词），再使用扩展切分词元提取摘要与页码
  if (fallbackList !== primaryList) {
    const fbBody = scanBodyForTerms(fallbackList);
    const fbRemarkCount = countKeywordOccurrences(companionFull, fallbackList);
    if (fbBody.snippet) {
      return {
        snippet: fbBody.snippet,
        matchCount: Math.max(1, Math.min(999, fbBody.hits + fbRemarkCount)),
        matchedIn: "content",
        matchedLocator: fbBody.locator
      };
    }
    if (companionFull) {
      const fbCompExcerpt = findExcerpt(companionFull, fallbackList);
      if (fbCompExcerpt) {
        return {
          snippet: fbCompExcerpt,
          matchCount: Math.max(1, Math.min(999, fbRemarkCount)),
          matchedIn: "remark"
        };
      }
    }
  }

  // 仅文件名/路径/标签命中但正文未直接出现关键词时，标记 matchedIn 为 title，不伪造正文命中计数
  return {
    snippet: "",
    matchCount: 0,
    matchedIn: "title"
  };
}

export function searchVault(
  root: string,
  {
    query,
    subKind,
    category,
    tag,
    limit = 20
  }: { query: string; subKind?: VaultSubKind; category?: VaultListFilters["category"]; tag?: string; limit?: number }
): VaultSearchHit[] {
  const cleanRaw = String(query || "").trim();
  if (!cleanRaw) return [];

  const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
  const fetchLimit = category ? Math.max(safeLimit * 4, 80) : safeLimit * 2;
  const built = buildFtsMatchQueries(cleanRaw);
  const db = getDatabase(root);

  const baseFilters: string[] = ["a.kind = 'file'"];
  const filterParams: SQLInputValue[] = [];

  if (subKind) {
    baseFilters.push("a.sub_kind = ?");
    filterParams.push(subKind);
  }
  if (tag && tag.trim()) {
    baseFilters.push(
      `EXISTS (
        SELECT 1 FROM asset_tags atf
        INNER JOIN tags tf ON tf.id = atf.tag_id
        WHERE atf.asset_id = a.id AND LOWER(tf.name) = LOWER(?)
      )`
    );
    filterParams.push(tag.trim());
  }

  const rowMap = new Map<string, { row: VaultAssetRankedDbRow; tier: number }>();
  const addCandidate = (row: VaultAssetRankedDbRow, tier: number) => {
    const id = String(row.id);
    const prev = rowMap.get(id);
    if (!prev || tier < prev.tier) {
      rowMap.set(id, { row, tier });
    }
  };

  const countCategoryCandidates = (): number => {
    if (!category) return rowMap.size;
    let count = 0;
    for (const { row } of rowMap.values()) {
      if (describeFileType(String(row.ext || "")).category === category) {
        count += 1;
      }
    }
    return count;
  };

  const hasCategoryCandidate = (): boolean => countCategoryCandidates() > 0;

  const runFtsMatch = (() => {
    if (!built.andQuery && !built.relaxedAndQuery && !built.orQuery) {
      return null;
    }
    const ftsWhere = [...baseFilters, "fts_assets MATCH ?"];
    const ftsSql = `
      SELECT ${ASSET_SELECT_COLUMNS},
             bm25(fts_assets, 0.0, 5.0, 4.0, 3.0, 1.0) AS rank_score
      FROM fts_assets
      INNER JOIN assets a ON a.id = fts_assets.asset_id
      WHERE ${ftsWhere.join(" AND ")}
      ORDER BY rank_score ASC
      LIMIT ?
    `;
    const stmt = db.prepare(ftsSql);
    return (matchExpr: string, take: number) =>
      stmt.all(matchExpr, ...filterParams, take) as unknown as VaultAssetRankedDbRow[];
  })();

  // 阶段 1：精确词元 AND（要求全部主词元命中，严禁调用 snippet() 扫描大词表）
  if (runFtsMatch && built.andQuery) {
    for (const r of runFtsMatch(built.andQuery, fetchLimit)) {
      addCandidate(r, 1);
    }
  }

  // 阶段 1.5：宽容 2-gram / 下划线 / 驼峰 FTS5 AND（在全表子串扫描之前执行，保障复合词与驼峰命名走索引高优召回）
  if (runFtsMatch && !hasCategoryCandidate() && built.relaxedAndQuery) {
    for (const r of runFtsMatch(built.relaxedAndQuery, fetchLimit)) {
      addCandidate(r, 1.5);
    }
  }

  // 阶段 2：多词子串补充检索（仅在 FTS 索引命中数不足请求上限时降级补漏局部英文子串、路径文件名与分词盲区）
  const lowerPhrase = cleanRaw.toLowerCase();
  const subTerms =
    built.primaryTerms.length > 0 ? built.primaryTerms.slice(0, 8) : [lowerPhrase];
  if (countCategoryCandidates() < safeLimit && subTerms.length > 0) {
    const termClauses = subTerms.map(
      () =>
        `(
          instr(LOWER(a.title), ?) > 0
          OR instr(LOWER(a.file_path), ?) > 0
          OR instr(LOWER(a.companion_preview), ?) > 0
          OR EXISTS (
            SELECT 1 FROM asset_tags att
            INNER JOIN tags tt ON tt.id = att.tag_id
            WHERE att.asset_id = a.id AND instr(LOWER(tt.name), ?) > 0
          )
          OR EXISTS (
            SELECT 1 FROM extracted_chunks ec
            WHERE ec.asset_id = a.id
              AND instr(LOWER(substr(ec.raw_text, 1, 60000)), ?) > 0
          )
        )`
    );
    const termParams: SQLInputValue[] = [];
    for (const t of subTerms) {
      termParams.push(t, t, t, t, t);
    }
    const subWhere = [...baseFilters, ...termClauses];
    const subSql = `
      SELECT ${ASSET_SELECT_COLUMNS}, -1.2 AS rank_score
      FROM assets a
      WHERE ${subWhere.join(" AND ")}
      ORDER BY (CASE WHEN instr(LOWER(a.title), ?) > 0 THEN 0 ELSE 1 END) ASC, a.updated_at DESC
      LIMIT ?
    `;
    const subRows = db
      .prepare(subSql)
      .all(...filterParams, ...termParams, subTerms[0], fetchLimit) as unknown as VaultAssetRankedDbRow[];
    for (const r of subRows) {
      addCandidate(r, 2);
    }
  }

  // 阶段 3：宽泛 OR 兜底（仅在前序严格阶段全部零命中时触发，并对多词仅命中单个弱词的结果降噪过滤）
  if (runFtsMatch && !hasCategoryCandidate() && built.orQuery && built.orQuery !== built.andQuery) {
    for (const r of runFtsMatch(built.orQuery, fetchLimit * 2)) {
      addCandidate(r, 3);
    }
  }

  const rawKeywords = lowerPhrase
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const exactKeywords = rawKeywords.length > 0 ? rawKeywords : [lowerPhrase];
  const expandedKeywords = built.expandedTerms.length > 0 ? built.expandedTerms : exactKeywords;

  const minOrMatches = built.primaryTerms.length >= 3 ? 2 : 1;
  const checkFtsOrTerms = built.primaryTerms;
  const tier3ChunkCheckStmt = db.prepare(
    "SELECT 1 AS hit FROM extracted_chunks WHERE asset_id = ? AND instr(LOWER(substr(raw_text, 1, 16000)), ?) > 0 LIMIT 1"
  );

  const candidates: Array<VaultSearchHit & { _tier: number }> = [];
  for (const { row, tier } of rowMap.values()) {
    const mapped = mapBatchedRowToVaultAsset(root, row);
    if (category && mapped.category !== category) continue;

    let tier3OverlapBias = 0;
    if (tier === 3) {
      const metaHay = `${mapped.title} ${mapped.tags.join(" ")} ${mapped.resolvedPath} ${mapped.companionPreview}`.toLowerCase();
      let hitTerms = 0;
      for (const pt of checkFtsOrTerms) {
        if (metaHay.includes(pt) || tier3ChunkCheckStmt.get(mapped.id, pt)) {
          hitTerms += 1;
        }
      }
      if (built.primaryTerms.length >= 3 && hitTerms < minOrMatches) continue;
      tier3OverlapBias =
        built.primaryTerms.length > 0
          ? Number(((hitTerms / built.primaryTerms.length) * 3).toFixed(4))
          : 0;
    }

    const info = inspectHitDetails(db, root, mapped, exactKeywords, expandedKeywords);
    const tierOffset = tier === 1 ? 10 : tier === 1.5 ? 8 : tier === 2 ? 6 : tier3OverlapBias;
    const baseScore = Number((-Number(row.rank_score || 0)).toFixed(4));
    candidates.push({
      id: mapped.id,
      title: mapped.title,
      subKind: mapped.subKind,
      category: mapped.category,
      formatLabel: mapped.formatLabel,
      sourceMode: mapped.sourceMode,
      openMode: mapped.openMode,
      ext: mapped.ext,
      resolvedPath: mapped.resolvedPath,
      indexStatus: mapped.indexStatus,
      tags: mapped.tags,
      fileSize: mapped.fileSize,
      fileMtimeMs: mapped.fileMtimeMs,
      snippet: info.snippet,
      matchCount: info.matchCount,
      matchedIn: info.matchedIn,
      matchedLocator: info.matchedLocator,
      companionPreview: mapped.companionPreview,
      chunkCount: mapped.chunkCount,
      pinned: mapped.pinned,
      pinnedAt: mapped.pinnedAt,
      score: Number((tierOffset + baseScore).toFixed(4)),
      updatedAt: mapped.updatedAt,
      _tier: tier
    });
  }

  candidates.sort((a, b) => {
    if (a._tier !== b._tier) return a._tier - b._tier;
    if (b.score !== a.score) return b.score - a.score;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return candidates.slice(0, safeLimit).map(({ _tier: _ignored, ...rest }) => rest);
}
