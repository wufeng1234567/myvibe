import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CANONICAL_JUDGE_OPTIONS,
  gradeQuizResponse,
  normalizeQuizAnswers,
  normalizeQuizQuestionDraft,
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
    assert.deepEqual(splitQuizOptionLine("A. 甲  C. 丙  D. 丁"), ["A. 甲  C. 丙  D. 丁"]);
    assert.deepEqual(splitQuizOptionLine("正文 A. 甲  B. 乙"), ["正文 A. 甲  B. 乙"]);
  });
});
