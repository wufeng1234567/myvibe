/**
 * 「题库刷题」(`quiz`) 随机抽题与选项乱序纯函数：
 * - mulberry32 可复现伪随机 + Fisher–Yates 洗牌
 * - buildQuizRound：一次生成整轮出场顺序（全量随机 / 按原序 / 只刷错题 / 限制题数）
 * - 同步生成每题选项展示顺序（可关闭）
 * 同一 seed 必然得到同一顺序，便于「换一批」与复核复现。
 */
import type {
  QuizProgressRecord,
  QuizQuestion,
  QuizQuestionType,
  QuizRound,
  QuizRoundSort,
  QuizWrongFilter
} from "../schemas/index.js";

/** 生成一个 32 位随机种子（非 0） */
export function createQuizSeed(): number {
  return (Math.floor(Math.random() * 0x7fffffff) || 1) >>> 0;
}

/** 可复现 pseudo-random generator，返回 [0,1) 浮点数 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates 洗牌（不修改入参） */
export function shuffleQuizArray<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export interface BuildQuizRoundOptions {
  /** random=随机顺序（默认）；ordered=按题库原顺序 */
  mode?: "random" | "ordered";
  /** 本轮最多出多少题（缺省=全部） */
  limit?: number;
  /** 只抽错题本里的题（答错自动进入，重答对不自动移除，须手动移出） */
  wrongOnly?: boolean;
  /** 按错题本状态筛选（all=全部错题本；still=最近仍答错；recovered=曾错但已改对） */
  wrongStatus?: QuizWrongFilter;
  /** 排序方式（设置后跳过随机洗牌，按确定性顺序排列） */
  sortBy?: QuizRoundSort;
  /** 只抽指定题型（空数组/缺省=不限题型） */
  types?: QuizQuestionType[];
  /** 只抽带指定标签之一的题（不区分大小写；空数组/缺省=不限标签） */
  tags?: string[];
  /** 只抽已收藏的题（依赖 progress.favorite === true） */
  favoriteOnly?: boolean;
  /** 只抽尚未作答的题（无进度记录或 attempts === 0） */
  untouchedOnly?: boolean;
  /** 只抽待补答案的题（answer 为空数组） */
  missingAnswerOnly?: boolean;
  /** 指定种子（可复现）；缺省自动生成 */
  seed?: number;
  /** 是否打乱每题选项展示顺序 */
  shuffleOptions?: boolean;
  /** 当前作答进度（wrongOnly 用） */
  progress?: Record<string, QuizProgressRecord>;
}

/** 判定某道题当前是否在错题本中（兼容无 inWrongBook 字段的旧记录） */
export function isQuestionInWrongBook(rec: QuizProgressRecord | undefined): boolean {
  if (!rec) return false;
  if (typeof rec.inWrongBook === "boolean") return rec.inWrongBook;
  return rec.lastCorrect === false;
}

/** 计算某题累计答错次数（主观题未自评的当次提交不计为错误） */
export function getQuestionWrongCount(rec: QuizProgressRecord | undefined): number {
  if (!rec) return 0;
  const gradedAttempts = rec.lastCorrect === null ? Math.max(0, rec.attempts - 1) : rec.attempts;
  if (gradedAttempts <= 0) return rec.lastCorrect === false ? 1 : 0;
  const diff = gradedAttempts - rec.correctCount;
  if (diff > 0) return diff;
  return rec.lastCorrect === false ? 1 : 0;
}

/** 判定某题错题状态：still=最近仍答错，recovered=错题本内且已改对，none=不在错题本 */
export function getQuestionWrongStatus(rec: QuizProgressRecord | undefined): "still" | "recovered" | "none" {
  if (!rec || !isQuestionInWrongBook(rec)) return "none";
  return rec.lastCorrect === true ? "recovered" : "still";
}

function parseAnsweredTs(rec: QuizProgressRecord | undefined): number {
  if (!rec?.lastAnsweredAt) return 0;
  const ts = Date.parse(rec.lastAnsweredAt);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * 生成一轮刷题：保证题号不重复、恰好覆盖候选池（受 limit 约束）。
 * 返回的 optionKeys 必须被 UI 用来展示选项，否则选项乱序不生效。
 */
export function buildQuizRound(
  bankId: string,
  questions: readonly QuizQuestion[],
  options: BuildQuizRoundOptions = {}
): QuizRound {
  const mode: "random" | "ordered" = options.mode === "ordered" ? "ordered" : "random";
  const seed = options.seed === undefined ? createQuizSeed() : options.seed >>> 0;
  const rng = mulberry32(seed);

  const deduped: QuizQuestion[] = [];
  const seenIds = new Set<string>();
  for (const q of questions) {
    if (seenIds.has(q.id)) continue;
    seenIds.add(q.id);
    deduped.push(q);
  }

  let pool = [...deduped].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  if (options.wrongOnly || options.wrongStatus) {
    pool = pool.filter((q) => {
      const rec = options.progress?.[q.id];
      if (!isQuestionInWrongBook(rec)) return false;
      if (options.wrongStatus === "still") return getQuestionWrongStatus(rec) === "still";
      if (options.wrongStatus === "recovered") return getQuestionWrongStatus(rec) === "recovered";
      return true;
    });
  }
  const typeSet = new Set((options.types ?? []).filter(Boolean));
  if (typeSet.size > 0) pool = pool.filter((q) => typeSet.has(q.type));
  const tagSet = new Set(
    (options.tags ?? []).map((t) => String(t).trim().toLowerCase()).filter(Boolean)
  );
  if (tagSet.size > 0) {
    pool = pool.filter((q) => q.tags.some((t) => tagSet.has(t.trim().toLowerCase())));
  }
  if (options.favoriteOnly) {
    pool = pool.filter((q) => options.progress?.[q.id]?.favorite === true);
  }
  if (options.untouchedOnly) {
    pool = pool.filter((q) => {
      const rec = options.progress?.[q.id];
      return !rec || rec.attempts <= 0;
    });
  }
  if (options.missingAnswerOnly) {
    pool = pool.filter((q) => q.answer.length === 0);
  }
  if (options.sortBy) {
    pool.sort((a, b) => {
      const ra = options.progress?.[a.id];
      const rb = options.progress?.[b.id];
      if (options.sortBy === "wrong-desc") {
        const wc = getQuestionWrongCount(rb) - getQuestionWrongCount(ra);
        if (wc !== 0) return wc;
        const ts = parseAnsweredTs(rb) - parseAnsweredTs(ra);
        if (ts !== 0) return ts;
      } else if (options.sortBy === "recent-desc") {
        const ts = parseAnsweredTs(rb) - parseAnsweredTs(ra);
        if (ts !== 0) return ts;
      } else if (options.sortBy === "recent-asc") {
        const ta = parseAnsweredTs(ra) || Number.MAX_SAFE_INTEGER;
        const tb = parseAnsweredTs(rb) || Number.MAX_SAFE_INTEGER;
        if (ta !== tb) return ta - tb;
      }
      return a.order - b.order || a.id.localeCompare(b.id);
    });
  } else if (mode === "random") {
    const blocks: QuizQuestion[][] = [];
    const blockByGroup = new Map<string, QuizQuestion[]>();
    for (const q of pool) {
      if (!q.groupId) {
        blocks.push([q]);
        continue;
      }
      const existing = blockByGroup.get(q.groupId);
      if (existing) existing.push(q);
      else {
        const block = [q];
        blockByGroup.set(q.groupId, block);
        blocks.push(block);
      }
    }
    pool = shuffleQuizArray(blocks, rng).flat();
  }

  const rawLimit = options.limit ?? pool.length;
  const limit = Number.isFinite(rawLimit) ? Math.max(0, Math.floor(rawLimit)) : pool.length;
  pool = pool.slice(0, limit);

  const optionKeys: Record<string, string[]> = {};
  for (const q of pool) {
    const keys = q.options.map((o) => o.key);
    optionKeys[q.id] = options.shuffleOptions ? shuffleQuizArray(keys, rng) : keys;
  }

  return { bankId, questionIds: pool.map((q) => q.id), optionKeys, seed, mode };
}
