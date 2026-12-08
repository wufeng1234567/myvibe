/**
 * 轻量多语言查询分词与排序工具：支持中英文混排检索，使用 Intl.Segmenter 切分中文复合词与未登录连续串，并拆解下划线/连字符。
 */
const CJK_RE = /^[\u4e00-\u9fff]+$/;
const CJK_WORD_SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });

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
  const singleFallback = new Set<string>();

  for (const chunk of rawChunks) {
    const parts = chunk.match(/[\u4e00-\u9fff]+|[a-z0-9_]+/g) || [chunk];
    for (const part of parts) {
      if (!part) continue;
      if (CJK_RE.test(part)) {
        const segs: string[] = [];
        for (const seg of CJK_WORD_SEGMENTER.segment(part)) {
          if (!seg.isWordLike) continue;
          const w = seg.segment.trim();
          if (w) segs.push(w);
        }

        let singleBuf = "";
        const flushSingles = (nextWord?: string) => {
          if (!singleBuf) return;
          if (singleBuf.length >= 2) {
            for (let i = 0; i <= singleBuf.length - 2; i += 1) {
              const bg = singleBuf.slice(i, i + 2);
              primarySet.add(bg);
              bigramSet.add(bg);
            }
          } else if (nextWord && nextWord.length >= 1) {
            const bridge = `${singleBuf}${nextWord[0]}`;
            primarySet.add(bridge);
            bigramSet.add(bridge);
          } else {
            singleFallback.add(singleBuf);
          }
          singleBuf = "";
        };

        for (const w of segs) {
          if (w.length === 1) {
            singleBuf += w;
          } else {
            flushSingles(w);
            primarySet.add(w);
            if (w.length >= 3) {
              for (let i = 0; i <= w.length - 2; i += 1) {
                bigramSet.add(w.slice(i, i + 2));
              }
            }
          }
        }
        flushSingles();
      } else {
        const trimmed = part.replace(/^_+|_+$/g, "");
        if (!trimmed) continue;
        primarySet.add(trimmed);
        if (trimmed.includes("_")) {
          for (const sp of trimmed.split(/_+/).filter(Boolean)) {
            bigramSet.add(sp);
          }
        }
      }
    }
  }

  if (primarySet.size === 0) {
    for (const s of singleFallback) primarySet.add(s);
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
