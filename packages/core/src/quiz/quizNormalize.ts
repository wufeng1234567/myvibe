/**
 * 「题库刷题」(`quiz`) 数据清洗纯函数：
 * 把大肥鱼 / 反重力 Agent 从 Word / PDF 提取出的松散题目草稿，规整为可判分的 QuizQuestion：
 * - 文本：Unicode NFC、去零宽字符、压缩空白、去「1. / 第1题 / (1)」题号前缀
 * - 选项：支持 "A. 文本" 字符串数组 / 对象数组 / 记录对象 / 含多个选项的单行文本
 * - 答案：支持 "a"、"A"、"Ａ"、"AB"、"A,C"、数组、1 起始序号；判断/填空白话写法归一
 * - 题干预埋答案：自动抽取「（ C ）」「答案：C」并从句干移除，防止泄露答案
 * - 去重：按「题干 + 选项文本 + 答案」指纹去重
 * - 判分：gradeQuizResponse 纯函数处理单选 / 多选 / 判断 / 填空
 */
import type { QuizAnswerGrade, QuizImportIssue, QuizOption, QuizQuestion, QuizQuestionType } from "../schemas/index.js";

const ZERO_WIDTH_RE = /[\u200b-\u200d\ufeff]/g;

/** 通用文本清洗：NFC、全角空格、零宽字符、换行与重复空白 */
export function cleanQuizText(value: unknown): string {
  if (value === undefined || value === null) return "";
  let s = typeof value === "string" ? value : String(value);
  s = s.normalize("NFC").replace(/\u00a0|\u3000/g, " ").replace(ZERO_WIDTH_RE, "");
  // 全角字母 / 数字 → 半角（保留全角标点，避免误伤中文行文）
  s = s.replace(/[\uff21-\uff3a\uff41-\uff5a\uff10-\uff19]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
  );
  s = s.replace(/\r\n?/g, "\n");
  s = s
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n");
  return s.replace(/\n{3,}/g, "\n\n").trim();
}

/** 去掉题干前的题号（"1. " / "第1题" / "(1)" / "Q1."），不误伤 "1.5 是小数" */
export function stripQuizQuestionNumber(stem: string): string {
  let s = stem.trim();
  s = s.replace(/^\s*(?:第\s*\d+\s*题|题目\s*\d+|Q\s*\d+)\s*[.．、:：]?\s*/i, "");
  s = s.replace(/^\s*[（(【\[]\s*\d+\s*[）)】\]]\s*/, "");
  s = s.replace(/^\s*\d+\s*[.．、:：)）]\s*(?!\d)/, "");
  return s.trim();
}

/** 中文 / 英文题型写法归一为四种 canonical 题型 */
export function normalizeQuizQuestionType(value: unknown): QuizQuestionType | null {
  const s = cleanQuizText(value).toLowerCase();
  if (!s) return null;
  if (s.includes("多选") || s.includes("多项选择") || s.includes("multiple")) return "multiple";
  if (s.includes("判断") || s.includes("是非") || s.includes("judge") || s.includes("true_false") || s.includes("truefalse")) return "judge";
  if (s.includes("填空") || s.includes("fill") || s.includes("blank")) return "fill";
  if (
    s.includes("简答") || s.includes("问答") || s.includes("主观") ||
    s.includes("计算") || s.includes("设计") || s.includes("编程") ||
    s.includes("代码") || s.includes("论述") || s.includes("案例") ||
    s.includes("作图") || s.includes("翻译") || s.includes("写作") ||
    s.includes("short")
  ) return "short";
  if (s.includes("单选") || s.includes("单项选择") || s.includes("single") || s === "choice") return "single";
  return null;
}

/** 判断题唯一标准选项（全链路统一 T/F = 对/错） */
export const CANONICAL_JUDGE_OPTIONS: readonly QuizOption[] = [
  { key: "T", text: "对" },
  { key: "F", text: "错" }
];

const LEADING_OPT_MARKER_RE = /^[（(【\[]?\s*([A-Za-z])\s*[）)\]】]?\s*[.．、:：)）]/;
const INLINE_OPT_MARKER_RE = /^([A-Za-z])\s*[.．、:：)）]/;

/** 把一行"可能含多个选项"的文本拆成选项片段：如 "A. 0.2   B. 0.4   C. 0.6" */
export function splitQuizOptionLine(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [];
  const first = trimmed.match(LEADING_OPT_MARKER_RE);
  if (!first) return [trimmed];

  let lastCode = first[1].toUpperCase().charCodeAt(0);
  const cuts: number[] = [];
  let brace = 0;
  let paren = 0;
  let bracket = 0;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "{") brace += 1;
    else if (ch === "}") brace = Math.max(0, brace - 1);
    else if (ch === "(" || ch === "（") paren += 1;
    else if (ch === ")" || ch === "）") paren = Math.max(0, paren - 1);
    else if (ch === "[" || ch === "【") bracket += 1;
    else if (ch === "]" || ch === "】") bracket = Math.max(0, bracket - 1);
    else if (brace === 0 && paren === 0 && bracket === 0 && /\s/.test(ch)) {
      let j = i;
      while (j < trimmed.length && /\s/.test(trimmed[j])) j += 1;
      if (j < trimmed.length) {
        const m = trimmed.slice(j).match(INLINE_OPT_MARKER_RE);
        const code = m ? m[1].toUpperCase().charCodeAt(0) : 0;
        const gap = trimmed.slice(i, j);
        const wideGap = gap.length >= 2 || gap.includes("\t");
        // 允许严格递增的跳号选项（如 "A. foo   C. bar"），跳号须有两空格 / tab 宽间隔以防误拆正文
        if (m && code > lastCode && code <= 90 && (code === lastCode + 1 || wideGap)) {
          cuts.push(j);
          lastCode = code;
        }
      }
      i = Math.max(i, j - 1);
    }
  }

  if (cuts.length === 0) return [trimmed];
  const parts: string[] = [];
  let start = 0;
  for (const cut of cuts) {
    const seg = trimmed.slice(start, cut).trim();
    if (seg) parts.push(seg);
    start = cut;
  }
  const tail = trimmed.slice(start).trim();
  if (tail) parts.push(tail);
  return parts.length >= 2 ? parts : [trimmed];
}

function parseQuizOptionPiece(piece: string): { key?: string; text: string } {
  const s = piece.trim();
  let m = s.match(/^[（(\[【]?\s*([A-Za-z])\s*[）)\]】]?\s*[.．、:：)）]\s*(.*)$/su);
  if (m && m[2].trim()) return { key: m[1].toUpperCase(), text: m[2].trim() };
  m = s.match(/^[（(\[【]?\s*([A-Za-z])\s*[）)\]】]\s*(.*)$/su);
  if (m && m[2].trim()) return { key: m[1].toUpperCase(), text: m[2].trim() };
  m = s.match(/^([A-Za-z])\s+(.+)$/su);
  if (m) return { key: m[1].toUpperCase(), text: m[2].trim() };
  m = s.match(/^\d{1,2}\s*[.．、:：)）]\s*(.+)$/su);
  if (m) return { text: m[1].trim() };
  return { text: s };
}

function nextFreeOptionKey(used: Set<string>): string {
  for (let i = 0; i < 26; i += 1) {
    const k = String.fromCharCode(65 + i);
    if (!used.has(k)) return k;
  }
  for (let i = 1; i <= 99; i += 1) {
    const k = String(i);
    if (!used.has(k)) return k;
  }
  return `X${used.size + 1}`;
}

/**
 * 选项规整：接受字符串数组 / 对象数组 / 记录对象 / 多行或单行文本。
 * 自动拆 "A. 文本"、自动补选项字母、去重同文选项、限制最多 16 个。
 */
export function normalizeQuizOptions(raw: unknown): QuizOption[] {
  const collected: Array<{ key?: string; text: string; image?: string; explain?: string }> = [];

  const pushText = (text: unknown) => {
    const cleaned = cleanQuizText(text);
    if (!cleaned) return;
    for (const line of cleaned.split(/\n+/)) {
      for (const piece of splitQuizOptionLine(line)) {
        const parsed = parseQuizOptionPiece(piece);
        if (parsed.text) collected.push(parsed);
      }
    }
  };

  if (typeof raw === "string") {
    pushText(raw);
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" || typeof item === "number") {
        pushText(item);
      } else if (item && typeof item === "object") {
        const o = item as Record<string, unknown>;
        const text = cleanQuizText(o.text ?? o.label ?? o.content ?? o.value ?? "");
        if (!text) continue;
        const rawKey = o.key ?? o.letter ?? o.optionKey;
        const explain = cleanQuizText(o.explain ?? o.explanation ?? o.note ?? "").slice(0, 4000);
        collected.push({
          key: rawKey === undefined ? undefined : String(rawKey),
          text,
          image: typeof o.image === "string" && o.image.trim() ? o.image.trim() : undefined,
          ...(explain ? { explain } : {})
        });
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const obj = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
      const text = cleanQuizText(
        typeof v === "string" ? v : obj ? (obj.text ?? obj.label ?? obj.content ?? obj.value ?? "") : ""
      );
      if (!text) continue;
      const explain = obj
        ? cleanQuizText(obj.explain ?? obj.explanation ?? obj.note ?? "").slice(0, 4000)
        : "";
      const rawImage = obj?.image;
      const image = typeof rawImage === "string" && rawImage.trim() ? rawImage.trim() : undefined;
      collected.push({
        key: k,
        text,
        // 与数组分支一致：记录对象也保留 image
        image,
        ...(explain ? { explain } : {})
      });
    }
  }

  const out: QuizOption[] = [];
  const usedKeys = new Set<string>();
  const usedTexts = new Set<string>();
  for (const c of collected) {
    if (out.length >= 16) break;
    const text = cleanQuizText(c.text);
    if (!text || usedTexts.has(text)) continue;
    let key = String(c.key ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
    if (!key || usedKeys.has(key)) key = nextFreeOptionKey(usedKeys);
    usedKeys.add(key);
    usedTexts.add(text);
    out.push({
      key,
      text,
      ...(c.image ? { image: c.image } : {}),
      ...(c.explain ? { explain: c.explain } : {})
    });
  }
  return out;
}

export type QuizAnswerKind = "choice" | "text" | "judge";

function tokenizeAnswerRaw(raw: unknown): string[] {
  if (raw === null || raw === undefined) return [];
  if (typeof raw === "number" && Number.isFinite(raw)) return [String(Math.trunc(raw))];
  if (Array.isArray(raw)) return raw.flatMap((it) => tokenizeAnswerRaw(it));
  const s = cleanQuizText(raw);
  if (!s) return [];
  // 判断题的英文白话答案必须先整体识别，不能按字母拆成 F,A,L,S,E
  if (/^(?:true|false|correct|incorrect|yes|no)$/i.test(s)) return [s.toLowerCase()];
  if (/^\d+(?:\s+\d+)+$/.test(s)) return s.split(/\s+/);
  if (/^[A-Za-z](?:[\s,，、;；/|]*[A-Za-z])*$/.test(s)) {
    return s.replace(/[^A-Za-z]/g, "").toUpperCase().split("");
  }
  return s
    .split(/\s*(?:\||｜|；|;|,|，|、)\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function normalizeJudgeToken(token: string): "T" | "F" | null {
  const t = token.trim().toLowerCase();
  if (["t", "true", "1", "对", "正确", "是", "√", "✓", "对的", "yes", "correct"].includes(t)) return "T";
  if (["f", "false", "0", "错", "错误", "否", "×", "x", "错的", "no", "incorrect"].includes(t)) return "F";
  return null;
}

/**
 * 将判断题答案或作答 token 语义解析为标准 "T" | "F"：
 * 1) 先直接识别标准/白话 T/F token；
 * 2) 若未命中，则在 incomingOptions 中按 key 查找对应选项，严格根据该选项 text 判断；
 * 绝不盲猜 A->T / B->F，无法确定时返回 null。
 */
export function resolveJudgeCanonicalAnswer(
  token: string,
  incomingOptions: readonly QuizOption[] = []
): "T" | "F" | null {
  const direct = normalizeJudgeToken(token);
  if (direct) return direct;
  const upper = token.trim().toUpperCase();
  if (!upper) return null;
  const matched = incomingOptions.find((o) => o.key.trim().toUpperCase() === upper);
  if (!matched) return null;
  return normalizeJudgeToken(matched.text);
}

/** 判断括号内 token 能否当作选择题答案：拒绝重复字母缩写，并按选项键集合校验 */
function isStemAnswerTokenAcceptable(
  rawToken: string,
  validOptionKeys?: ReadonlySet<string>,
  hintType?: QuizQuestionType | null
): boolean {
  if (!/^[A-Za-z]+$/.test(rawToken)) return true;
  const upper = rawToken.toUpperCase();
  const letters = upper.split("");
  // 含重复字母（HTTP / CSS / REST 等）不可能是多选题答案
  if (new Set(letters).size !== letters.length) return false;
  if (validOptionKeys === undefined) return true;
  if (validOptionKeys.size === 0) {
    // 无选项（填空 / 简答 / 待补题）：仅判断题的单字母 T/F 才认括号答案
    return hintType === "judge" && letters.length === 1 && (upper === "T" || upper === "F");
  }
  return letters.every((ch) => validOptionKeys.has(ch));
}

/** 抽取题干预埋答案：「（ C ）」「( AB )」「答案：C」；返回清理后的题干与答案 token */
export function extractQuizAnswerFromStem(
  stem: string,
  validOptionKeys?: ReadonlySet<string>,
  hintType?: QuizQuestionType | null
): { stem: string; tokens: string[] } {
  const bracketRe = /[（(【\[]\s*([A-Za-z]{1,8}|对|错|正确|错误|√|×|✓)\s*[）)】\]]/g;
  let match: RegExpExecArray | null = null;
  let last: RegExpExecArray | null = null;
  while ((match = bracketRe.exec(stem)) !== null) last = match;
  // 只在题干末尾附近（20 字符以内）才认这是答案括号，避免误删正文中间的括号内容
  if (
    last &&
    last.index + last[0].length >= stem.length - 20 &&
    isStemAnswerTokenAcceptable(last[1].trim(), validOptionKeys, hintType)
  ) {
    const rawToken = last[1].trim();
    const tokens = /^[A-Za-z]+$/.test(rawToken) ? rawToken.toUpperCase().split("") : [rawToken];
    const cleaned = `${stem.slice(0, last.index)}（ ）${stem.slice(last.index + last[0].length)}`.trim();
    return { stem: cleaned, tokens };
  }
  const inline = stem.match(/(?:答案|参考答案|正确答案)\s*[:：]\s*([A-Za-z]{1,8}|对|错|正确|错误)\s*[。.]?\s*$/);
  if (inline) {
    const rawToken = inline[1].trim();
    const tokens = /^[A-Za-z]+$/.test(rawToken) ? rawToken.toUpperCase().split("") : [rawToken];
    return { stem: stem.slice(0, inline.index).trim(), tokens };
  }
  return { stem, tokens: [] };
}

/** 归一化一个题的答案（选择题）或可接受答案集合（填空题），并返回问题列表 */
export function normalizeQuizAnswers(
  raw: unknown,
  type: QuizQuestionType,
  options: QuizOption[],
  fillBlanks?: number
): { answers: string[]; issues: string[] } {
  const issues: string[] = [];

  if (type === "short") {
    // 主观题参考答案按原文保留，不能按逗号/分号拆成多个答案
    const arr = Array.isArray(raw) ? raw.map((x) => cleanQuizText(x)) : [cleanQuizText(raw)];
    const answers = [...new Set(arr.filter(Boolean))].slice(0, 16);
    if (answers.length === 0) issues.push("缺少答案");
    return { answers, issues };
  }

  const rawTokens = tokenizeAnswerRaw(raw);

  if (type === "fill") {
    const blanks = typeof fillBlanks === "number" && Number.isFinite(fillBlanks) ? Math.trunc(fillBlanks) : 0;
    if (blanks >= 2) {
      // 多空填空：answer[i] 对应第 i 空，元素内 `|` 为同空备选（不拆开）
      const rawGroups = Array.isArray(raw)
        ? raw.map((x) => cleanQuizText(x))
        : cleanQuizText(raw).split(/\s*(?:\r?\n|；|;)\s*/);
      const groups = rawGroups
        .map((g) =>
          g
            .split(/\s*[|｜]\s*/)
            .map((alt) => alt.trim().slice(0, 120))
            .filter(Boolean)
            .join("|")
        )
        .filter(Boolean);
      if (groups.length < blanks) {
        issues.push(`缺少答案：多空填空需要 ${blanks} 个空的答案，实际只有 ${groups.length} 个`);
        return { answers: groups.slice(0, 16), issues };
      }
      if (groups.length > blanks) issues.push(`多空填空只声明了 ${blanks} 个空，多余的答案已忽略`);
      return { answers: groups.slice(0, blanks).map((g) => g.slice(0, 500)), issues };
    }
    // 单空填空仅按 `|` 拆分同义备选答案，避免把英文逗号/中文顿号误拆成多个答案
    const rawSingle = Array.isArray(raw)
      ? raw.map((x) => cleanQuizText(x))
      : cleanQuizText(raw).split(/\s*[|｜]\s*/);
    const answers = [...new Set(rawSingle.map((t) => t.trim()).filter(Boolean))].slice(0, 16);
    if (answers.length === 0) issues.push("缺少答案");
    return { answers, issues };
  }

  if (type === "judge") {
    const answers = [
      ...new Set(
        rawTokens
          .map((t) => resolveJudgeCanonicalAnswer(t, options))
          .filter((x): x is "T" | "F" => x === "T" || x === "F")
      )
    ];
    if (answers.length === 0) issues.push("缺少或无法识别的判断题答案");
    return { answers: answers.slice(0, 16), issues };
  }

  const validKeys = new Set(options.map((o) => o.key.toUpperCase()));
  // 允许直接给完整选项文本（如 answer: "北京"），优先按选项文本命中
  if (typeof raw === "string") {
    const rawText = cleanQuizText(raw);
    const byTextHit = options.find((o) => o.text.trim() === rawText);
    if (rawText && byTextHit) return { answers: [byTextHit.key.toUpperCase()], issues: [] };
  }
  const picked: string[] = [];
  for (const token of rawTokens) {
    let t = token.trim();
    if (/^\d+$/.test(t)) {
      const idx = Number(t) - 1;
      if (idx >= 0 && idx < options.length) {
        picked.push(options[idx].key.toUpperCase());
        continue;
      }
    }
    t = t.toUpperCase();
    if (validKeys.has(t)) {
      picked.push(t);
      continue;
    }
    const byText = options.find((o) => o.text.trim() === token.trim());
    if (byText) {
      picked.push(byText.key.toUpperCase());
      continue;
    }
    issues.push(`答案 "${token}" 不匹配任何选项`);
  }
  const answers = [...new Set(picked)].slice(0, 16);
  if (answers.length === 0 && issues.length === 0) issues.push("缺少答案");
  return { answers, issues };
}

/** 数据结构层面的题目指纹（不含 id / order / source，供去重） */
export function quizQuestionFingerprint(q: Pick<QuizQuestion, "type" | "stem" | "options" | "answer">): string {
  const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();
  const opts = q.options.map((o) => `${o.key.toUpperCase()}:${norm(o.text)}`).join("|");
  const ans = [...q.answer].map((a) => norm(a)).sort().join(",");
  return `${q.type}||${norm(q.stem)}||${opts}||${ans}`;
}

export interface QuizDraftNormalizeResult {
  question: QuizQuestion | null;
  issues: string[];
}

/** 草稿清洗可选项；allowMissingAnswer 默认 false 保持向后兼容 */
export interface QuizDraftNormalizeOptions {
  /** true 时缺答案的题不再丢弃：入库 answer: [] 并在 issues 提示「待补答案」 */
  allowMissingAnswer?: boolean;
}

/** 原始答案字段是否提供了任何有效输入（用于区分「没写答案」与「写了但无法识别」） */
function hasAnyAnswerInput(raw: unknown, type: QuizQuestionType): boolean {
  if (type === "short") {
    const arr = Array.isArray(raw) ? raw : [raw];
    return arr.some((x) => cleanQuizText(x).length > 0);
  }
  if (raw === null || raw === undefined) return false;
  if (Array.isArray(raw)) return raw.some((x) => hasAnyAnswerInput(x, type));
  if (typeof raw === "number") return Number.isFinite(raw);
  return cleanQuizText(raw).length > 0;
}

/**
 * 单题草稿清洗：把任意松散的题目草稿规整为 QuizQuestion。
 * 缺失的必填字段 / 无效答案会给 issues 并返回 question: null。
 */
export function normalizeQuizQuestionDraft(
  raw: unknown,
  index: number,
  opts: QuizDraftNormalizeOptions = {}
): QuizDraftNormalizeResult {
  const issues: string[] = [];
  if (!raw || typeof raw !== "object") return { question: null, issues: ["不是题目对象"] };
  const r = raw as Record<string, unknown>;

  let stem = cleanQuizText(r.stem ?? r.question ?? r.title ?? r.content ?? "");
  stem = stripQuizQuestionNumber(stem);
  if (!stem) issues.push("缺少题干");

  const options = normalizeQuizOptions(r.options ?? r.choices ?? r.optionList);
  let type = normalizeQuizQuestionType(r.type ?? r.questionType);

  const answerRaw =
    r.answer ?? r.answers ?? r.correctAnswer ?? r.correct_answer ?? r.answerKey ?? r.answer_key;

  let effectiveAnswer = answerRaw;
  if (answerRaw === undefined || answerRaw === null || answerRaw === "") {
    const validOptionKeys = new Set(options.map((o) => o.key.toUpperCase()));
    const extracted = extractQuizAnswerFromStem(stem, validOptionKeys, type);
    if (extracted.tokens.length > 0) {
      stem = extracted.stem;
      if (!type) type = extracted.tokens.length > 1 ? "multiple" : "single";
      effectiveAnswer = extracted.tokens;
    }
  }

  if (!type) {
    if (options.length >= 2) type = "single";
    else type = "fill";
  }

  const rawBlanks = r.fillBlanks ?? r.blanks ?? r.blankCount;
  const blanksNum =
    typeof rawBlanks === "number" ? rawBlanks : typeof rawBlanks === "string" ? Number(rawBlanks) : NaN;
  const fillBlanks =
    type === "fill" && Number.isFinite(blanksNum) && blanksNum >= 2
      ? Math.min(16, Math.trunc(blanksNum))
      : undefined;
  const { answers: rawAnswers, issues: answerIssues } = normalizeQuizAnswers(
    effectiveAnswer,
    type,
    options,
    fillBlanks
  );
  let finalOptions = options;
  if (type === "judge") {
    const metaByCanon = new Map<"T" | "F", { image?: string; explain?: string }>();
    for (const o of options) {
      if (!o.image && !o.explain) continue;
      const canon = resolveJudgeCanonicalAnswer(o.text, []) ?? resolveJudgeCanonicalAnswer(o.key, []);
      if (!canon) continue;
      const prev = metaByCanon.get(canon) ?? {};
      metaByCanon.set(canon, {
        image: prev.image ?? (o.image || undefined),
        explain: prev.explain ?? (o.explain || undefined)
      });
    }
    finalOptions = CANONICAL_JUDGE_OPTIONS.map((o) => {
      const meta = metaByCanon.get(o.key as "T" | "F");
      return {
        ...o,
        ...(meta?.image ? { image: meta.image } : {}),
        ...(meta?.explain ? { explain: meta.explain } : {})
      };
    });
  }
  let answers = type === "judge" ? rawAnswers.filter((a): a is "T" | "F" => a === "T" || a === "F") : rawAnswers;
  if (opts.allowMissingAnswer === true && answers.length === 0 && !hasAnyAnswerInput(effectiveAnswer, type)) {
    // 纯缺答案：放行为待补题（answer: []），移除「缺少答案」类致命提示，改为非致命「待补答案」
    answers = [];
    issues.push("待补答案");
  } else if (answerIssues.length) {
    issues.push(...answerIssues);
  }

  if ((type === "single" || type === "multiple") && finalOptions.length < 2) {
    issues.push("选择题至少需要 2 个选项");
  }
  if (type === "single" && answers.length > 1) {
    type = "multiple";
    issues.push("单选题给了多个答案，已按多选题处理");
  }

  const imageSources = Array.isArray(r.images)
    ? r.images.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
    : typeof r.images === "string" && r.images.trim()
      ? [r.images.trim()]
      : [];

  const tagSource = Array.isArray(r.tags) ? r.tags : typeof r.tags === "string" ? [r.tags] : [];
  const tags = [...new Set(tagSource.map((t) => cleanQuizText(t)).filter(Boolean))].slice(0, 16);

  if (issues.some((m) => /缺少题干|缺少答案|至少需要|不匹配任何选项|无法识别/.test(m))) {
    return { question: null, issues };
  }

  const rawGroupId = typeof r.groupId === "string" ? cleanQuizText(r.groupId).replace(/\s+/g, "-").slice(0, 80) : "";
  const groupTitle = cleanQuizText(r.groupTitle ?? "").slice(0, 300);
  const groupContext = cleanQuizText(r.groupContext ?? "").slice(0, 20000);

  const providedId = typeof r.id === "string" ? r.id.trim().replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80) : "";
  const question: QuizQuestion = {
    id: providedId || `q-${String(index + 1).padStart(3, "0")}`,
    type,
    stem,
    options: finalOptions,
    answer: answers,
    ...(fillBlanks ? { fillBlanks } : {}),
    explanation: cleanQuizText(r.explanation ?? r.analysis ?? r.analysisText ?? ""),
    images: imageSources,
    source: cleanQuizText(r.source ?? ""),
    tags,
    ...(rawGroupId ? { groupId: rawGroupId } : {}),
    ...(groupTitle ? { groupTitle } : {}),
    ...(groupContext ? { groupContext } : {}),
    order: typeof r.order === "number" && Number.isFinite(r.order) ? Math.max(0, Math.trunc(r.order)) : index
  };
  return { question, issues };
}

/** 批量清洗 + 去重 + 分配唯一 id / 连续 order */
export function normalizeQuizQuestionDrafts(
  rawDrafts: readonly unknown[],
  options: QuizDraftNormalizeOptions = {}
): {
  questions: QuizQuestion[];
  issues: QuizImportIssue[];
  dropped: number;
  duplicates: number;
} {
  const questions: QuizQuestion[] = [];
  const issues: QuizImportIssue[] = [];
  const seen = new Set<string>();
  const usedIds = new Set<string>();
  let dropped = 0;
  let duplicates = 0;

  rawDrafts.forEach((raw, index) => {
    const res = normalizeQuizQuestionDraft(raw, index, options);
    if (!res.question) {
      dropped += 1;
      issues.push({ index, message: res.issues.join("；") || "无效题目" });
      return;
    }
    const fp = quizQuestionFingerprint(res.question);
    if (seen.has(fp)) {
      duplicates += 1;
      return;
    }
    seen.add(fp);
    let unique = res.question.id;
    let n = 2;
    while (usedIds.has(unique)) unique = `${res.question.id}-${n++}`;
    usedIds.add(unique);
    res.question.id = unique;
    res.question.order = questions.length;
    questions.push(res.question);
    if (res.issues.length) issues.push({ index, message: res.issues.join("；") });
  });

  return { questions, issues, dropped, duplicates };
}

function normalizeFillForCompare(s: string): string {
  return cleanQuizText(s)
    .toLowerCase()
    .replace(/[\s，。,.!?！？；;：:'"“”‘’（）()\[\]【】]/g, "");
}

/**
 * 判分纯函数：
 * - single：规范化后选项 key 完全匹配
 * - multiple：集合完全相等（少选 / 多选均错）
 * - judge：对 / 错 的白话写法统一到选项 key
 * - fill 单空：忽略空白 / 大小写 / 标点后与任一可接受答案相同（支持 `北京|北京市`）
 * - fill 多空（fillBlanks >= 2）：按空逐一比对，每空的备选由 `|` 分隔
 * - 待补答案（answer 为空）：不抛错，返回 correct:false / expected:[]，仅回传规范化作答
 *   （建议编辑补答案后再判分；submitQuizAnswer 对这类题保持 lastCorrect=null，不写入错题本）
 */
export function gradeQuizResponse(question: QuizQuestion, response: unknown): QuizAnswerGrade {
  const expected = [...question.answer];
  if (expected.length === 0) {
    let normalizedResponse: string[] = [];
    if (question.type === "fill" || question.type === "short") {
      const blanks = question.type === "fill" ? (question.fillBlanks ?? 0) : 0;
      if (blanks >= 2) {
        const source =
          typeof response === "string"
            ? response.split(/\s*(?:\r?\n|；|;)\s*/)
            : Array.isArray(response)
              ? response.map((x) => String(x ?? ""))
              : [];
        normalizedResponse = source.slice(0, blanks).map((v) => cleanQuizText(v));
      } else {
        const raw = typeof response === "string" ? [response] : Array.isArray(response) ? response.map(String) : [];
        normalizedResponse = raw.map((s) => cleanQuizText(s)).filter(Boolean);
      }
    } else {
      const rawTokens = tokenizeAnswerRaw(response);
      normalizedResponse =
        question.type === "judge"
          ? rawTokens.map((t) => resolveJudgeCanonicalAnswer(t, question.options) ?? t.trim().toUpperCase())
          : rawTokens.map((t) => t.trim().toUpperCase());
    }
    return { correct: false, expected: [], normalizedResponse };
  }
  let normalizedResponse: string[] = [];

  if (question.type === "fill" || question.type === "short") {
    const blanks = question.type === "fill" ? (question.fillBlanks ?? 0) : 0;
    if (blanks >= 2) return gradeFillBlanks(response, expected, blanks);
    const raw = typeof response === "string" ? [response] : Array.isArray(response) ? response.map(String) : [];
    normalizedResponse = raw.map((s) => cleanQuizText(s)).filter(Boolean);
    const got = normalizedResponse.length ? normalizeFillForCompare(normalizedResponse[0]) : "";
    const correct =
      Boolean(got) &&
      expected.some((a) => splitFillAlternatives(a).some((alt) => normalizeFillForCompare(alt) === got));
    return { correct, expected, normalizedResponse };
  }

  const rawTokens = tokenizeAnswerRaw(response);
  if (question.type === "judge") {
    normalizedResponse = rawTokens.map((t) => resolveJudgeCanonicalAnswer(t, question.options) ?? t.trim().toUpperCase());
  } else {
    normalizedResponse = rawTokens.map((t) => t.trim().toUpperCase());
  }
  const got = new Set(normalizedResponse);
  const want = new Set(expected.map((x) => x.toUpperCase()));
  let correct = got.size === want.size && [...want].every((x) => got.has(x));
  if (question.type === "single") correct = normalizedResponse.length === 1 && want.has(normalizedResponse[0]);
  return { correct, expected, normalizedResponse };
}

/** 备选答案拆分：`北京|北京市` → ["北京", "北京市"] */
function splitFillAlternatives(text: string): string[] {
  return cleanQuizText(text)
    .split(/\s*[|｜]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 多空填空判分：response 传 string[]（每空一个值）或单字符串（按换行 / 分号拆空） */
function gradeFillBlanks(response: unknown, expected: string[], blanks: number): QuizAnswerGrade {
  const source: string[] =
    typeof response === "string"
      ? response.split(/\s*(?:\r?\n|；|;)\s*/)
      : Array.isArray(response)
        ? response.map((x) => String(x ?? ""))
        : [];
  const normalizedResponse: string[] = [];
  let correct = true;
  for (let i = 0; i < blanks; i += 1) {
    const value = cleanQuizText(source[i] ?? "");
    normalizedResponse.push(value);
    const alts = splitFillAlternatives(expected[i] ?? "");
    const got = normalizeFillForCompare(value);
    if (!got || !alts.some((alt) => normalizeFillForCompare(alt) === got)) correct = false;
  }
  return { correct, expected, normalizedResponse };
}
