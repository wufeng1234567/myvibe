import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeQuizAnswers } from "../src/quiz/quizNormalize.js";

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
