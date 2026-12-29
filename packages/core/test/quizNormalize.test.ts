import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CANONICAL_JUDGE_OPTIONS,
  extractQuizAnswerFromStem,
  gradeQuizResponse,
  normalizeQuizAnswers,
  normalizeQuizOptions,
  normalizeQuizQuestionDraft,
  quizQuestionFingerprint,
  resolveJudgeCanonicalAnswer,
  splitQuizOptionLine
} from "../src/quiz/quizNormalize.js";

describe("quizNormalize single-blank fill comma preservation", () => {
  it("preserves comma-containing single-blank fill answer and splits only on | / ｜", () => {
    const commaRes = normalizeQuizAnswers("O(n, m)", "fill", [], 1);
    assert.deepEqual(commaRes.answers, ["O(n, m)"]);
    assert.equal(commaRes.issues.length, 0);

    const altRes = normalizeQuizAnswers("foo, bar | baz｜qux", "fill", [], 1);
    assert.deepEqual(altRes.answers, ["foo, bar", "baz", "qux"]);
    assert.equal(altRes.issues.length, 0);
  });

  it("keeps array alternatives intact for single-blank fill", () => {
    const arrRes = normalizeQuizAnswers(["one, two", "three、four", "one, two"], "fill", [], 1);
    assert.deepEqual(arrRes.answers, ["one, two", "three、four"]);
    assert.equal(arrRes.issues.length, 0);
  });
});

describe("quizNormalize canonical judge T/F resolution", () => {
  it("exports canonical T/F = 对/错 options and resolves tokens semantically without blind A->T/B->F", () => {
    assert.deepEqual(CANONICAL_JUDGE_OPTIONS, [
      { key: "T", text: "对" },
      { key: "F", text: "错" }
    ]);
    assert.equal(resolveJudgeCanonicalAnswer("对", []), "T");
    assert.equal(resolveJudgeCanonicalAnswer("false", []), "F");
    assert.equal(resolveJudgeCanonicalAnswer("A", []), null);
    assert.equal(resolveJudgeCanonicalAnswer("B", []), null);
    assert.equal(
      resolveJudgeCanonicalAnswer("A", [
        { key: "A", text: "甲" },
        { key: "B", text: "乙" }
      ]),
      null
    );
    assert.equal(
      resolveJudgeCanonicalAnswer("A", [
        { key: "A", text: "错" },
        { key: "B", text: "对" }
      ]),
      "F"
    );
  });

  it("normalizes A/B and swapped judge options to canonical T/F while keeping option images", () => {
    const normal = normalizeQuizQuestionDraft(
      {
        type: "judge",
        stem: "1+1=2",
        options: [
          { key: "A", text: "对", image: "data:image/png;base64,AA==" },
          { key: "B", text: "错" }
        ],
        answer: "A"
      },
      0
    );
    assert.ok(normal.question);
    assert.deepEqual(normal.question.answer, ["T"]);
    assert.deepEqual(normal.question.options, [
      { key: "T", text: "对", image: "data:image/png;base64,AA==" },
      { key: "F", text: "错" }
    ]);

    const swapped = normalizeQuizQuestionDraft(
      {
        type: "judge",
        stem: "1+1=3",
        options: [
          { key: "A", text: "错" },
          { key: "B", text: "对" }
        ],
        answer: "A"
      },
      0
    );
    assert.ok(swapped.question);
    assert.deepEqual(swapped.question.answer, ["F"]);
    assert.deepEqual(swapped.question.options, [
      { key: "T", text: "对" },
      { key: "F", text: "错" }
    ]);
    assert.equal(gradeQuizResponse(swapped.question, "F").correct, true);
    assert.equal(gradeQuizResponse(swapped.question, "错").correct, true);
    assert.equal(gradeQuizResponse(swapped.question, "T").correct, false);

    assert.equal(normalizeQuizQuestionDraft({ type: "judge", stem: "无选项A", answer: "A" }, 0).question, null);
  });
});

describe("quizNormalize splitQuizOptionLine brace and sequence guards", () => {
  it("keeps CSS brace blocks as one option and splits sequential inline options", () => {
    assert.deepEqual(splitQuizOptionLine("A.选择器{k:v; k:v; k:v;}"), ["A.选择器{k:v; k:v; k:v;}"]);
    assert.deepEqual(splitQuizOptionLine("A. 选择器 { k: v; e: 1; f: 2; }"), ["A. 选择器 { k: v; e: 1; f: 2; }"]);
    assert.deepEqual(splitQuizOptionLine("A. div { color: red; }   B. span { b: 1; c: 2; }"), [
      "A. div { color: red; }",
      "B. span { b: 1; c: 2; }"
    ]);
    assert.deepEqual(splitQuizOptionLine("A. 0.2   B. 0.4   C. 0.6"), ["A. 0.2", "B. 0.4", "C. 0.6"]);
    assert.deepEqual(splitQuizOptionLine("A. 甲  B. 乙"), ["A. 甲", "B. 乙"]);
    assert.deepEqual(splitQuizOptionLine("A. 甲 C. 丙"), ["A. 甲 C. 丙"]);
    assert.deepEqual(splitQuizOptionLine("正文 A. 甲  B. 乙"), ["正文 A. 甲  B. 乙"]);
  });

  it("splits skipped ascending option letters only on wide (>=2 spaces / tab) gaps", () => {
    assert.deepEqual(splitQuizOptionLine("A. foo   C. bar"), ["A. foo", "C. bar"]);
    assert.deepEqual(splitQuizOptionLine("A. foo  C. bar"), ["A. foo", "C. bar"]);
    assert.deepEqual(splitQuizOptionLine("A. foo\tC. bar"), ["A. foo", "C. bar"]);
    assert.deepEqual(splitQuizOptionLine("A. 甲  C. 丙  D. 丁"), ["A. 甲", "C. 丙", "D. 丁"]);
    // 单空格跳号 / 逆序 / 重复字母仍不拆，避免误伤正文
    assert.deepEqual(splitQuizOptionLine("A. foo C. bar"), ["A. foo C. bar"]);
    assert.deepEqual(splitQuizOptionLine("A. foo  A. bar"), ["A. foo  A. bar"]);
    assert.deepEqual(splitQuizOptionLine("B. foo  A. bar"), ["B. foo  A. bar"]);
  });
});

describe("quizNormalize option.explain", () => {
  it("preserves and cleans option.explain, supports explanation/note aliases, caps at 4000, and omits empty values", () => {
    const longNote = "x".repeat(4100);
    const opts = normalizeQuizOptions([
      { key: "A", text: "甲", explain: "  Ａ\u200b 解析　内容  " },
      { key: "B", text: "乙", explanation: "  别名解释  " },
      { key: "C", text: "丙", note: longNote },
      { key: "D", text: "丁", explain: "   \u200b  " }
    ]);
    assert.equal(opts.length, 4);
    assert.equal(opts[0].explain, "A 解析 内容");
    assert.equal(opts[1].explain, "别名解释");
    assert.equal(opts[2].explain?.length, 4000);
    assert.equal("explain" in opts[3], false);

    const recordOpts = normalizeQuizOptions({
      A: { text: "一", explain: " 解释一 " },
      B: { text: "二", note: "" }
    });
    assert.equal(recordOpts[0].explain, "解释一");
    assert.equal("explain" in recordOpts[1], false);
  });

  it("ignores option.explain in quizQuestionFingerprint and keeps judge canonical T/F intact", () => {
    const q1 = normalizeQuizQuestionDraft(
      {
        type: "single",
        stem: "测试题",
        options: [
          { key: "A", text: "甲", explain: "解释 A" },
          { key: "B", text: "乙", explain: "解释 B" }
        ],
        answer: "A"
      },
      0
    ).question!;
    const q2 = normalizeQuizQuestionDraft(
      {
        type: "single",
        stem: "测试题",
        options: [
          { key: "A", text: "甲" },
          { key: "B", text: "乙", explain: "完全不同的解释" }
        ],
        answer: "A"
      },
      0
    ).question!;
    assert.equal(quizQuestionFingerprint(q1), quizQuestionFingerprint(q2));

    const judge = normalizeQuizQuestionDraft(
      {
        type: "judge",
        stem: "判断题",
        options: [
          { key: "T", text: "对", explain: "   " },
          { key: "F", text: "错", explain: "" }
        ],
        answer: "T"
      },
      0
    ).question!;
    assert.deepEqual(judge.options, CANONICAL_JUDGE_OPTIONS);
    assert.equal("explain" in judge.options[0], false);
    assert.equal("explain" in judge.options[1], false);
  });
});

describe("quizNormalize record-map options", () => {
  it("reads text from label/content/value aliases and preserves image and explain", () => {
    const opts = normalizeQuizOptions({
      A: { label: "甲", image: " assets/img/a.png ", explain: " 解析A " },
      B: { content: "乙", image: "   " },
      C: { value: "丙" },
      D: { text: "丁", image: "assets/img/d.png" },
      E: "戊"
    });
    assert.deepEqual(opts, [
      { key: "A", text: "甲", image: "assets/img/a.png", explain: "解析A" },
      { key: "B", text: "乙" },
      { key: "C", text: "丙" },
      { key: "D", text: "丁", image: "assets/img/d.png" },
      { key: "E", text: "戊" }
    ]);
  });
});

describe("quizNormalize stem answer extraction guard", () => {
  it("keeps stems ending with technical acronyms intact when answer is omitted", () => {
    const json = normalizeQuizQuestionDraft(
      {
        type: "single",
        stem: "下列哪种是常见的数据交换格式 (JSON)",
        options: ["A. JSON", "B. XML"]
      },
      0,
      { allowMissingAnswer: true }
    );
    assert.ok(json.question);
    assert.equal(json.question.stem, "下列哪种是常见的数据交换格式 (JSON)");
    assert.equal(json.question.type, "single");
    assert.deepEqual(json.question.answer, []);

    const cpu = normalizeQuizQuestionDraft(
      { type: "fill", stem: "计算机的核心部件是 (CPU)" },
      0,
      { allowMissingAnswer: true }
    );
    assert.ok(cpu.question);
    assert.equal(cpu.question.stem, "计算机的核心部件是 (CPU)");
    assert.equal(cpu.question.type, "fill");
    assert.deepEqual(cpu.question.answer, []);

    const http = normalizeQuizQuestionDraft(
      {
        type: "single",
        stem: "网页传输常用的应用层协议是 (HTTP)",
        options: ["A. FTP", "B. HTTP"]
      },
      0,
      { allowMissingAnswer: true }
    );
    assert.ok(http.question);
    assert.equal(http.question.stem, "网页传输常用的应用层协议是 (HTTP)");
    assert.deepEqual(http.question.answer, []);

    // 无选项填空题里的单字母 (T) 也不能被当成答案
    const singleLetterFill = normalizeQuizQuestionDraft(
      { type: "fill", stem: "符号标记是 (T)" },
      0,
      { allowMissingAnswer: true }
    );
    assert.ok(singleLetterFill.question);
    assert.equal(singleLetterFill.question.stem, "符号标记是 (T)");
    assert.deepEqual(singleLetterFill.question.answer, []);

    // 向后兼容：不传选项键时重复字母缩写依然被拒绝
    assert.deepEqual(extractQuizAnswerFromStem("协议是 (HTTP)"), { stem: "协议是 (HTTP)", tokens: [] });
  });

  it("extracts valid multi-choice and judge bracket answers", () => {
    const ab = normalizeQuizQuestionDraft(
      {
        type: "single",
        stem: "下列说法正确的是 (AB)",
        options: ["A. 甲", "B. 乙", "C. 丙", "D. 丁"]
      },
      0
    );
    assert.ok(ab.question);
    assert.equal(ab.question.stem, "下列说法正确的是 （ ）");
    assert.equal(ab.question.type, "multiple");
    assert.deepEqual(ab.question.answer, ["A", "B"]);

    // 无选项的判断题仍允许 (T) / (F)
    const judge = normalizeQuizQuestionDraft({ type: "judge", stem: "地球是圆的 (T)" }, 0);
    assert.ok(judge.question);
    assert.equal(judge.question.stem, "地球是圆的 （ ）");
    assert.deepEqual(judge.question.answer, ["T"]);
  });
});
