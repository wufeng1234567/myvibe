/**
 * 轻量多语言查询分词与排序工具：支持中英文混排检索，并针对 3 字以上中文词做 2-gram 回退召回。
 */
const CJK_RE = /^[\u4e00-\u9fff]+$/;

export interface ParsedTerms {
  primaryTerms: string[];
  bigramTerms: string[];
}

export function parseQueryTerms(rawQuery: string): ParsedTerms {
  const cleaned = String(rawQuery || "").trim().toLowerCase();
  if (!cleaned) {
    return { primaryTerms: [], bigramTerms: [] };
  }

  const rawChunks = cleaned
    .split(/[\s,，、;；/|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const primarySet = new Set<string>();
  const bigramSet = new Set<string>();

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

export function rankByQuery<T extends { id?: string }>(
  items: T[],
  rawQuery: string,
  scoreTermFn: (item: T, term: string) => number
): T[] {
  const { primaryTerms, bigramTerms } = parseQueryTerms(rawQuery);
  if (primaryTerms.length === 0) {
    return items;
  }

  const evaluate = (terms: string[]) => {
    const scored: Array<{ item: T; matchedCount: number; totalScore: number }> = [];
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
