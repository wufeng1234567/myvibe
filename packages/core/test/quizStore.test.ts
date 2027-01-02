import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  appendQuizQuestions,
  buildQuizRound,
  clearQuizSessionSnapshot,
  clearQuizWrongBook,
  deleteQuizBank,
  deleteQuizQuestion,
  ensureQuizInitialized,
  getQuizAssetPath,
  getQuizBankDetail,
  getQuizDir,
  getQuizProgressSummary,
  getQuizSessionSnapshot,
  getQuizSettings,
  gradeQuizResponse,
  importQuizBank,
  listQuizBanks,
  normalizeQuizQuestionDraft,
  normalizeQuizQuestionDrafts,
  resetQuizProgress,
  saveQuizSessionSnapshot,
  saveQuizSettings,
  selfAssessQuizShortAnswer,
  startQuizRound,
  submitQuizAnswer,
  submitQuizShortAnswer,
  toggleQuizFavorite,
  updateQuizQuestion,
  type QuizQuestion
} from "../src/index.js";
import { materializeQuizImages, type QuizImageBatchCache } from "../src/quiz/quizStore.js";

const tempDirs: string[] = [];

function makeRoot(prefix = "myvibe-quiz-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

function makeDraft(i: number): Record<string, unknown> {
  return {
    type: "单选题",
    stem: `${i}. 第 ${i} 题的题干是什么？`,
    options: ["A. 选项甲", "B. 选项乙", "C. 选项丙", "D. 选项丁"],
    answer: "C",
    explanation: "因为 C 对。"
  };
}

function importedQuestions(root: string, count = 4): QuizQuestion[] {
  const r = importQuizBank(root, {
    id: "demo-bank",
    name: "示例题库",
    questions: Array.from({ length: count }, (_, i) => makeDraft(i + 1))
  });
  assert.equal(r.imported, count);
  return getQuizBankDetail(root, "demo-bank")!.questions;
}

describe("quiz data cleaning (normalizeQuizQuestionDraft)", () => {
  it("cleans numbering / full-width / bracket answer / option prefixes", () => {
    const res = normalizeQuizQuestionDraft(
      {
        type: "单选题",
        stem: "１．下列说法正确的是（　Ｃ　）",
        options: "A．甲　　B．乙　　C．丙　　D．丁",
        explanation: " 略 "
      },
      0
    );
    assert.ok(res.question);
    assert.equal(res.question.type, "single");
    assert.equal(res.question.stem, "下列说法正确的是（ ）");
    assert.deepEqual(
      res.question.options.map((o) => [o.key, o.text]),
      [
        ["A", "甲"],
        ["B", "乙"],
        ["C", "丙"],
        ["D", "丁"]
      ]
    );
    assert.deepEqual(res.question.answer, ["C"]);
    assert.equal(res.question.explanation, "略");
  });

  it("normalizes multiple-choice answers and Chinese type labels", () => {
    const res = normalizeQuizQuestionDraft(
      { type: "多项选择题", stem: "选出全部正确项", options: ["A. 甲", "B. 乙", "C. 丙"], answer: "a,c" },
      0
    );
    assert.ok(res.question);
    assert.equal(res.question.type, "multiple");
    assert.deepEqual(res.question.answer, ["A", "C"]);
    assert.equal(gradeQuizResponse(res.question, "CA").correct, true);
  });

  it("supports judge questions with spoken answer words and default T/F options", () => {
    const res = normalizeQuizQuestionDraft({ type: "判断题", stem: "地球是圆的。", answer: "对" }, 0);
    assert.ok(res.question);
    assert.equal(res.question.type, "judge");
    assert.deepEqual(res.question.options, [
      { key: "T", text: "对" },
      { key: "F", text: "错" }
    ]);
    assert.deepEqual(res.question.answer, ["T"]);
    assert.equal(gradeQuizResponse(res.question, "对").correct, true);
    assert.equal(gradeQuizResponse(res.question, "T").correct, true);
    assert.equal(gradeQuizResponse(res.question, "错误").correct, false);
    assert.equal(gradeQuizResponse(res.question, "F").correct, false);
  });

  it("canonicalizes A/B and swapped judge options and preserves CSS brace options", () => {
    const ab = normalizeQuizQuestionDraft(
      { type: "判断题", stem: "2>1", options: ["A. 对", "B. 错"], answer: "A" },
      0
    );
    assert.ok(ab.question);
    assert.deepEqual(ab.question.options, [
      { key: "T", text: "对" },
      { key: "F", text: "错" }
    ]);
    assert.deepEqual(ab.question.answer, ["T"]);

    const swapped = normalizeQuizQuestionDraft(
      { type: "判断题", stem: "1>2", options: [{ key: "A", text: "错" }, { key: "B", text: "对" }], answer: "A" },
      0
    );
    assert.ok(swapped.question);
    assert.deepEqual(swapped.question.options, [
      { key: "T", text: "对" },
      { key: "F", text: "错" }
    ]);
    assert.deepEqual(swapped.question.answer, ["F"]);

    const css = normalizeQuizQuestionDraft(
      {
        type: "单选题",
        stem: "哪个CSS合法？",
        options: ["A. 选择器 { k: v; e: 1; f: 2; }", "B. body { color: red; }"],
        answer: "A"
      },
      0
    );
    assert.ok(css.question);
    assert.deepEqual(
      css.question.options.map((o) => [o.key, o.text]),
      [
        ["A", "选择器 { k: v; e: 1; f: 2; }"],
        ["B", "body { color: red; }"]
      ]
    );
  });

  it("does not letter-split English judge answers such as true/false", () => {
    const f = normalizeQuizQuestionDraft({ type: "判断题", stem: "太阳从西边升起。", answer: "false" }, 0);
    assert.ok(f.question);
    assert.deepEqual(f.question.answer, ["F"]);
    assert.equal(gradeQuizResponse(f.question, "false").correct, true);
    const t = normalizeQuizQuestionDraft({ type: "判断题", stem: "太阳从东边升起。", answer: "TRUE" }, 0);
    assert.ok(t.question);
    assert.deepEqual(t.question.answer, ["T"]);
    assert.equal(gradeQuizResponse(t.question, "对").correct, true);
  });

  it("accepts numeric multiple answers such as '1,2' / '1、2' / '1 2' and preserves text containing B.", () => {
    const com = normalizeQuizQuestionDraft(
      { type: "多选题", stem: "选偶数", options: ["A. 1", "B. 2", "C. 4"], answer: "1,2" },
      0
    );
    assert.ok(com.question);
    assert.deepEqual(com.question.answer, ["A", "B"]);
    assert.equal(normalizeQuizQuestionDraft({ type: "多选题", stem: "选偶数", options: ["A. 1", "B. 2", "C. 4"], answer: "1、2" }, 0).question?.answer.join(""), "AB");
    assert.equal(normalizeQuizQuestionDraft({ type: "多选题", stem: "选偶数", options: ["A. 1", "B. 2", "C. 4"], answer: "1 2" }, 0).question?.answer.join(""), "AB");
    const textOption = normalizeQuizQuestionDraft(
      { type: "单选题", stem: "哪项对？", options: ["A. 这说明 B 是错的", "B. 另一项"], answer: "A" },
      0
    );
    assert.ok(textOption.question);
    assert.equal(textOption.question.options[0].text, "这说明 B 是错的");
    const twoInline = normalizeQuizQuestionDraft(
      { type: "单选题", stem: "两选项单行", options: "A. 甲  B. 乙", answer: "A" },
      0
    );
    assert.ok(twoInline.question);
    assert.deepEqual(twoInline.question.options.map((o) => [o.key, o.text]), [["A", "甲"], ["B", "乙"]]);
  });

  it("supports short subjective questions (reference answer, no options)", () => {
    const res = normalizeQuizQuestionDraft(
      { type: "简答题", stem: "简述软件测试的基本原则。", answer: "① 测试显示缺陷存在；② 穷尽测试不可能。" },
      0
    );
    assert.ok(res.question);
    assert.equal(res.question.type, "short");
    assert.equal(res.question.options.length, 0);
    assert.equal(res.question.answer.length, 1);
    assert.equal(gradeQuizResponse(res.question, res.question.answer).correct, true);
    assert.equal(gradeQuizResponse(res.question, "未掌握").correct, false);
  });

  it("supports fill questions with multiple accepted answers", () => {
    const res = normalizeQuizQuestionDraft(
      { type: "填空题", stem: "中国的首都是____。", answer: "北京|北京市" },
      0
    );
    assert.ok(res.question);
    assert.equal(res.question.type, "fill");
    assert.deepEqual(res.question.answer, ["北京", "北京市"]);
    assert.equal(gradeQuizResponse(res.question, " 北京市 ").correct, true);
    assert.equal(gradeQuizResponse(res.question, "上海").correct, false);
  });

  it("drops invalid drafts with issues and deduplicates by stem/options/answer fingerprint", () => {
    const res = normalizeQuizQuestionDrafts([
      { type: "单选题", stem: "重复的题", options: ["A. 甲", "B. 乙"], answer: "A" },
      { type: "单选题", stem: "重复的题", options: ["A. 甲", "B. 乙"], answer: "A" },
      { type: "单选题", stem: "没有答案的题", options: ["A. 甲", "B. 乙"] },
      { type: "单选题", stem: "", options: ["A. 甲", "B. 乙"], answer: "A" },
      { type: "单选题", stem: "答案不在选项里", options: ["A. 甲", "B. 乙"], answer: "Z" }
    ]);
    assert.equal(res.questions.length, 1);
    assert.equal(res.duplicates, 1);
    assert.equal(res.dropped, 3);
    assert.ok(res.issues.length >= 3);
  });

  it("infers a missing type and accepts numeric answers as 1-based option index", () => {
    const res = normalizeQuizQuestionDraft(
      { stem: "无类型题", options: ["A. 甲", "B. 乙"], answer: 2 },
      0
    );
    assert.ok(res.question);
    assert.equal(res.question.type, "single");
    assert.deepEqual(res.question.answer, ["B"]);
  });

  it("leaves stem numbers alone when it is a decimal, not a question number", () => {
    const res = normalizeQuizQuestionDraft(
      { type: "填空题", stem: "1.5 等于几分之几？", answer: "3/2" },
      0
    );
    assert.ok(res.question);
    assert.equal(res.question.stem, "1.5 等于几分之几？");
  });
});

describe("quiz store: import / list / progress / settings", () => {
  it("imports a bank, lists it, persists to quiz dir, and deletes it", () => {
    const root = makeRoot();
    ensureQuizInitialized(root);
    const res = importQuizBank(root, {
      id: "demo-bank",
      name: " 示例题库 ",
      description: "来自 Word",
      questions: [makeDraft(1), makeDraft(2)]
    });
    assert.equal(res.imported, 2);
    assert.equal(res.dropped, 0);
    assert.equal(res.bank.id, "demo-bank");
    assert.equal(res.bank.questionCount, 2);
    assert.equal(res.bank.answered, 0);

    const banks = listQuizBanks(root);
    assert.equal(banks.length, 1);
    assert.equal(banks[0].name, "示例题库");
    assert.equal(banks[0].untouched, 2);

    const detail = getQuizBankDetail(root, "demo-bank");
    assert.ok(detail);
    assert.equal(detail.questions.length, 2);
    assert.equal(detail.questions[0].id, "q-001");
    assert.equal(detail.questions[1].order, 1);
    assert.ok(fs.existsSync(path.join(getQuizDir(root), "bank-demo-bank.json")));

    assert.deepEqual(deleteQuizBank(root, "demo-bank"), { deleted: true });
    assert.equal(listQuizBanks(root).length, 0);
    assert.equal(getQuizBankDetail(root, "demo-bank"), null);
  });

  it("clears stale progress when a bank is replaced (replace:true)", () => {
    const root = makeRoot();
    const qs = importedQuestions(root, 2);
    submitQuizAnswer(root, { bankId: "demo-bank", questionId: qs[0].id, response: "C" });
    assert.equal(getQuizProgressSummary(root, "demo-bank")!.answered, 1);
    saveQuizSessionSnapshot(root, {
      bankId: "demo-bank",
      questionIds: [qs[0].id],
      optionKeys: {},
      answers: {},
      fillAnswers: {},
      outcomes: {},
      cursor: 0,
      seed: 1,
      mode: "random",
      updatedAt: ""
    });
    const res = importQuizBank(root, { id: "demo-bank", name: "换一批", replace: true, questions: [makeDraft(1)] });
    assert.equal(res.imported, 1);
    assert.equal(res.bank.answered, 0);
    assert.equal(res.bank.accuracy, 0);
    assert.equal(getQuizProgressSummary(root, "demo-bank")!.answered, 0);
    assert.equal(getQuizSessionSnapshot(root, "demo-bank"), null);
  });

  it("rejects duplicate bank id without replace:true, but allows explicit overwrite", () => {
    const root = makeRoot();
    importQuizBank(root, { id: "dup-bank", name: "旧", questions: [makeDraft(1)] });
    assert.throws(() => importQuizBank(root, { id: "dup-bank", name: "新", questions: [makeDraft(2)] }), /已存在/);
    const replaced = importQuizBank(root, {
      id: "dup-bank",
      name: "新",
      replace: true,
      questions: [makeDraft(2), makeDraft(3)]
    });
    assert.equal(replaced.imported, 2);
    assert.equal(listQuizBanks(root).length, 1);
    assert.equal(listQuizBanks(root)[0].questionCount, 2);
  });

  it("records attempts and lastCorrect via submitQuizAnswer, and resetQuizProgress clears them", () => {
    const root = makeRoot();
    const qs = importedQuestions(root, 2);
    const q = qs[0];
    const right = submitQuizAnswer(root, { bankId: "demo-bank", questionId: q.id, response: "C" });
    assert.equal(right.correct, true);
    assert.equal(right.progress.attempts, 1);
    assert.equal(right.progress.correctCount, 1);
    assert.equal(right.progress.lastCorrect, true);

    const wrong = submitQuizAnswer(root, { bankId: "demo-bank", questionId: q.id, response: "A" });
    assert.equal(wrong.correct, false);
    assert.equal(wrong.progress.attempts, 2);
    assert.equal(wrong.progress.correctCount, 1);
    assert.equal(wrong.progress.lastCorrect, false);

    const summary = getQuizProgressSummary(root, "demo-bank")!;
    assert.equal(summary.answered, 1);
    assert.equal(summary.wrong, 1);
    assert.deepEqual(summary.wrongQuestionIds, [q.id]);
    assert.equal(summary.records[q.id]?.lastCorrect, false);
    assert.deepEqual(summary.records[q.id]?.lastResponse, ["A"]);
    assert.equal(summary.records[q.id]?.lastOutcome?.correct, false);

    const reset = resetQuizProgress(root, { bankId: "demo-bank", questionId: q.id });
    assert.equal(reset.reset, 1);
    assert.equal(getQuizProgressSummary(root, "demo-bank")!.answered, 0);
    assert.equal(resetQuizProgress(root, { bankId: "demo-bank" }).reset, 0);
  });

  it("persists quiz settings with defaults and merges patches", () => {
    const root = makeRoot();
    assert.deepEqual(getQuizSettings(root), {
      shuffleQuestions: true,
      shuffleOptions: true,
      answerMode: "practice",
      viewMode: "waterfall",
      roundLimit: 0,
      selectedTypes: [],
      lastBankId: ""
    });
    const saved = saveQuizSettings(root, { shuffleOptions: false, answerMode: "exam" });
    assert.equal(saved.shuffleOptions, false);
    assert.equal(saved.shuffleQuestions, true);
    assert.equal(saved.answerMode, "exam");
    assert.deepEqual(getQuizSettings(root), saved);
  });

  it("survives a corrupted banks.json silently", () => {
    const root = makeRoot();
    ensureQuizInitialized(root);
    fs.writeFileSync(path.join(getQuizDir(root), "banks.json"), "{broken-json", "utf8");
    assert.deepEqual(listQuizBanks(root), []);
  });
});

describe("quiz session snapshot persistence", () => {
  it("submitQuizShortAnswer records response without auto grading", () => {
    const root = makeRoot();
    const imported = importQuizBank(root, {
      id: "short-bank",
      name: "主观题",
      questions: [{ type: "short", stem: "简述测试原则。", answer: "参考答案文本", explanation: "参考答案文本" }]
    });
    assert.equal(imported.imported, 1);
    const res = submitQuizShortAnswer(root, { bankId: "short-bank", questionId: "q-001", response: "我的作答" });
    assert.equal(res.referenceAnswer, "参考答案文本");
    assert.equal(res.progress.lastCorrect, null);
    assert.equal(res.progress.attempts, 1);
    const summary = getQuizProgressSummary(root, "short-bank")!;
    assert.equal(summary.answered, 1);
    assert.equal(summary.correct, 0);
    assert.equal(summary.wrong, 0);
    assert.equal(summary.records["q-001"].lastCorrect, null);
    assert.deepEqual(summary.records["q-001"].lastResponse, ["我的作答"]);
    assert.throws(() => submitQuizShortAnswer(root, { bankId: "short-bank", questionId: "q-001", response: "   " }), /答案不能为空/);
  });

  it("persists and restores the exact in-progress round for a bank", () => {
    const root = makeRoot();
    const qs = importedQuestions(root, 2);
    const out = submitQuizAnswer(root, { bankId: "demo-bank", questionId: qs[0].id, response: "C" });
    assert.deepEqual(out.progress.lastResponse, ["C"]);
    assert.equal(out.progress.lastOutcome?.correct, true);
    assert.equal(out.progress.lastOutcome?.explanation, "因为 C 对。");
    assert.equal(getQuizSessionSnapshot(root, "demo-bank"), null);

    saveQuizSessionSnapshot(root, {
      bankId: "demo-bank",
      questionIds: [qs[1].id, qs[0].id],
      optionKeys: { [qs[1].id]: ["B", "A", "D", "C"] },
      answers: { [qs[1].id]: ["B"] },
      fillAnswers: {},
      outcomes: { [qs[0].id]: out },
      cursor: 1,
      seed: 77,
      mode: "random",
      updatedAt: ""
    });
    const back = getQuizSessionSnapshot(root, "demo-bank")!;
    assert.deepEqual(back.questionIds, [qs[1].id, qs[0].id]);
    assert.deepEqual(back.optionKeys[qs[1].id], ["B", "A", "D", "C"]);
    assert.deepEqual(back.answers[qs[1].id], ["B"]);
    assert.equal(back.outcomes[qs[0].id].correct, true);
    assert.equal(back.cursor, 1);
    assert.ok(back.updatedAt.length > 0);

    resetQuizProgress(root, { bankId: "demo-bank" });
    assert.equal(getQuizSessionSnapshot(root, "demo-bank"), null);
  });

  it("rejects snapshots pointing at missing questions and clearQuizSessionSnapshot reports cleared", () => {
    const root = makeRoot();
    importedQuestions(root, 1);
    saveQuizSessionSnapshot(root, {
      bankId: "demo-bank",
      questionIds: ["nope"],
      optionKeys: {},
      answers: {},
      fillAnswers: {},
      outcomes: {},
      cursor: 0,
      seed: 1,
      mode: "random",
      updatedAt: ""
    });
    assert.equal(getQuizSessionSnapshot(root, "demo-bank"), null);
    assert.deepEqual(clearQuizSessionSnapshot(root, "demo-bank"), { cleared: true });
  });
});

describe("quiz round randomness (buildQuizRound)", () => {
  function qsOf(root: string, n = 12): QuizQuestion[] {
    importQuizBank(root, {
      id: "round-bank",
      name: "随机测试",
      questions: Array.from({ length: n }, (_, i) => makeDraft(i + 1))
    });
    return getQuizBankDetail(root, "round-bank")!.questions;
  }

  it("random round covers every question exactly once and is reproducible with a seed", () => {
    const root = makeRoot();
    const qs = qsOf(root, 12);
    const a = buildQuizRound("round-bank", qs, { seed: 4242, shuffleOptions: true });
    const b = buildQuizRound("round-bank", qs, { seed: 4242, shuffleOptions: true });
    assert.deepEqual(a, b);
    assert.equal(a.questionIds.length, 12);
    assert.equal(new Set(a.questionIds).size, 12);
    assert.deepEqual([...a.questionIds].sort(), qs.map((q) => q.id).sort());
    assert.equal(a.seed, 4242);
  });

  it("different seeds generally produce different order; limit is honored", () => {
    const root = makeRoot();
    const qs = qsOf(root, 12);
    const a = buildQuizRound("round-bank", qs, { seed: 1 });
    const b = buildQuizRound("round-bank", qs, { seed: 2 });
    assert.notDeepEqual(a.questionIds, b.questionIds);
    const limited = buildQuizRound("round-bank", qs, { seed: 1, limit: 5 });
    assert.equal(limited.questionIds.length, 5);
    assert.ok(limited.questionIds.every((id) => qs.some((q) => q.id === id)));
    assert.deepEqual(buildQuizRound("round-bank", qs, { seed: 1, limit: 0 }).questionIds, []);
    assert.deepEqual(buildQuizRound("round-bank", qs, { seed: 1, limit: -3 }).questionIds, []);
  });

  it("ordered mode preserves the original order and wrongOnly only returns last-wrong questions", () => {
    const root = makeRoot();
    const qs = qsOf(root, 4);
    const ordered = buildQuizRound("round-bank", qs, { mode: "ordered", seed: 7 });
    assert.deepEqual(ordered.questionIds, qs.map((q) => q.id));

    submitQuizAnswer(root, { bankId: "round-bank", questionId: qs[0].id, response: "A" });
    submitQuizAnswer(root, { bankId: "round-bank", questionId: qs[1].id, response: "C" });
    const progress = getQuizProgressSummary(root, "round-bank")!;
    const wrongOnly = buildQuizRound("round-bank", qs, { wrongOnly: true, seed: 3, progress: { [qs[0].id]: { questionId: qs[0].id, attempts: 1, correctCount: 0, lastCorrect: false }, [qs[1].id]: { questionId: qs[1].id, attempts: 1, correctCount: 1, lastCorrect: true } } });
    assert.deepEqual(wrongOnly.questionIds, [qs[0].id]);
    assert.deepEqual(progress.wrongQuestionIds, [qs[0].id]);
  });

  it("shuffleOptions returns a full permutation of the original option keys", () => {
    const root = makeRoot();
    const qs = qsOf(root, 12);
    const round = buildQuizRound("round-bank", qs, { seed: 99, shuffleOptions: true });
    let changed = 0;
    for (const q of qs) {
      const keys = round.optionKeys[q.id];
      assert.deepEqual([...keys].sort(), q.options.map((o) => o.key).sort());
      if (keys.join("") !== q.options.map((o) => o.key).join("")) changed += 1;
    }
    assert.ok(changed > 0);
    const noShuffle = buildQuizRound("round-bank", qs, { seed: 99, shuffleOptions: false });
    for (const q of qs) assert.deepEqual(noShuffle.optionKeys[q.id], q.options.map((o) => o.key));
  });

  it("startQuizRound honors persisted shuffleOptions setting and throws on unknown bank", () => {
    const root = makeRoot();
    qsOf(root, 4);
    saveQuizSettings(root, { shuffleOptions: false });
    const round = startQuizRound(root, { bankId: "round-bank", seed: 5 });
    const qs = getQuizBankDetail(root, "round-bank")!.questions;
    for (const q of qs) assert.deepEqual(round.optionKeys[q.id], q.options.map((o) => o.key));

    saveQuizSettings(root, { shuffleQuestions: false });
    const orderedRound = startQuizRound(root, { bankId: "round-bank", seed: 5 });
    assert.equal(orderedRound.mode, "ordered");
    assert.deepEqual(orderedRound.questionIds, qs.map((q) => q.id));
    assert.throws(() => startQuizRound(root, { bankId: "not-exist" }), /未找到题库/);
  });
});

describe("quiz image handling", () => {
  it("materializes local file path and data URL images under quiz/assets with mime sniff", () => {
    const root = makeRoot();
    const imgFile = path.join(root, "stem.png");
    fs.writeFileSync(imgFile, TINY_PNG);
    const dataUrl = `data:image/png;base64,${TINY_PNG.toString("base64")}`;
    const res = importQuizBank(root, {
      id: "img-bank",
      name: "图片题",
      questions: [
        { type: "单选题", stem: "看图题", options: ["A. 甲", "B. 乙"], answer: "A", images: [imgFile] },
        { type: "单选题", stem: "dataURL 题", options: ["A. 甲", "B. 乙"], answer: "B", images: [dataUrl] }
      ]
    });
    assert.equal(res.imported, 2);
    const detail = getQuizBankDetail(root, "img-bank")!;
    assert.match(detail.questions[0].images[0], /^assets\/img-bank\/[a-f0-9]+\.png$/);
    assert.equal(detail.questions[1].images[0], detail.questions[0].images[0]);
    const lookup = getQuizAssetPath(root, detail.questions[0].images[0]);
    assert.equal(lookup.exists, true);
    assert.equal(lookup.mimeType, "image/png");
    assert.equal(getQuizAssetPath(root, "../../secret.txt").exists, false);
    assert.equal(getQuizAssetPath(root, "assets/img-bank/../../settings.json").exists, false);
    assert.equal(getQuizAssetPath(root, "settings.json").exists, false);
  });

  it("rejects non-image payloads with an issue instead of storing them", () => {
    const root = makeRoot();
    const bad = path.join(root, "fake.png");
    fs.writeFileSync(bad, "<svg onload=alert(1)>");
    const res = importQuizBank(root, {
      id: "bad-img-bank",
      name: "坏图",
      questions: [{ type: "单选题", stem: "题干", options: ["A. 甲", "B. 乙"], answer: "A", images: [bad] }]
    });
    assert.equal(res.imported, 1);
    assert.equal(getQuizBankDetail(root, "bad-img-bank")!.questions[0].images.length, 0);
    assert.ok(res.issues.some((i) => i.message.includes("图片格式不受支持")));
  });
});

describe("quiz upgrades: review mode / multi-blank fill", () => {
  it("persists review answerMode and selectedTypes", () => {
    const root = makeRoot();
    const saved = saveQuizSettings(root, { answerMode: "review", selectedTypes: ["single", "short"] });
    assert.equal(saved.answerMode, "review");
    assert.deepEqual(saved.selectedTypes, ["single", "short"]);
    assert.deepEqual(getQuizSettings(root).selectedTypes, ["single", "short"]);
    assert.equal(saveQuizSettings(root, { selectedTypes: [] }).answerMode, "review");
  });

  it("keeps single-blank fill compatible while grading multi-blank fill per blank", () => {
    const root = makeRoot();
    const single = normalizeQuizQuestionDraft({ type: "填空题", stem: "首都___。", answer: "北京|北京市" }, 0);
    assert.ok(single.question);
    assert.equal(single.question.fillBlanks, undefined);
    assert.deepEqual(single.question.answer, ["北京", "北京市"]);
    assert.equal(gradeQuizResponse(single.question, ["北京市"]).correct, true);
    assert.equal(gradeQuizResponse(single.question, "上海市").correct, false);

    const multi = normalizeQuizQuestionDraft(
      { type: "填空题", stem: "北京简称___，上海简称___。", answer: ["京|京城", "沪|申"], fillBlanks: 2 },
      0
    );
    assert.ok(multi.question);
    assert.equal(multi.question.fillBlanks, 2);
    assert.deepEqual(multi.question.answer, ["京|京城", "沪|申"]);
    assert.equal(gradeQuizResponse(multi.question, ["京城", "申"]).correct, true);
    assert.equal(gradeQuizResponse(multi.question, "京城\n申").correct, true);
    assert.equal(gradeQuizResponse(multi.question, ["京"]).correct, false);
    assert.equal(gradeQuizResponse(multi.question, ["京", "粤"]).correct, false);
    assert.equal(gradeQuizResponse(multi.question, ["京", "申", "多余"]).correct, true);

    const bad = normalizeQuizQuestionDraft(
      { type: "填空题", stem: "两空题___，___。", answer: "只有一空", fillBlanks: 2 },
      0
    );
    assert.equal(bad.question, null);
    assert.ok(bad.issues.some((m) => m.includes("多空填空")));

    importQuizBank(root, {
      bankId: "blank-bank",
      name: "多空",
      questions: [{ type: "填空题", stem: "___，___。", answer: ["甲|A", "乙|B"], fillBlanks: 2 }]
    });
    const out = submitQuizAnswer(root, { bankId: "blank-bank", questionId: "q-001", response: ["A", "乙"] });
    assert.equal(out.correct, true);
    assert.deepEqual(out.progress.lastResponse, ["A", "乙"]);
  });
});

describe("quiz upgrades: short self-assessment / favorite / edit / append / filters", () => {
  it("self-assesses short answers repeatedly without touching attempts or stored response", () => {
    const root = makeRoot();
    importQuizBank(root, {
      bankId: "short-bank",
      name: "主观题",
      questions: [{ type: "short", stem: "简述测试原则。", answer: "参考答案文本", explanation: "参考答案文本" }]
    });
    submitQuizShortAnswer(root, { bankId: "short-bank", questionId: "q-001", response: "我的作答" });

    const yes = selfAssessQuizShortAnswer(root, { bankId: "short-bank", questionId: "q-001", correct: true });
    assert.equal(yes.correct, true);
    assert.equal(yes.progress.attempts, 1);
    assert.equal(yes.progress.correctCount, 1);
    assert.equal(yes.progress.lastCorrect, true);
    assert.deepEqual(yes.progress.lastResponse, ["我的作答"]);
    assert.equal(yes.explanation, "参考答案文本");

    const flipWrong = selfAssessQuizShortAnswer(root, { bankId: "short-bank", questionId: "q-001", correct: false });
    assert.equal(flipWrong.progress.correctCount, 0);
    assert.equal(flipWrong.progress.attempts, 1);
    assert.equal(flipWrong.progress.lastCorrect, false);
    assert.deepEqual(flipWrong.progress.lastResponse, ["我的作答"]);

    const flipBack = selfAssessQuizShortAnswer(root, { bankId: "short-bank", questionId: "q-001", correct: true });
    assert.equal(flipBack.progress.correctCount, 1);
    assert.equal(
      selfAssessQuizShortAnswer(root, { bankId: "short-bank", questionId: "q-001", correct: true }).progress.correctCount,
      1
    );
    assert.equal(getQuizProgressSummary(root, "short-bank")!.correct, 1);

    // 重做后自评状态清空，可重新自评
    const redo = submitQuizShortAnswer(root, { bankId: "short-bank", questionId: "q-001", response: "重做后的作答" });
    assert.equal(redo.progress.attempts, 2);
    assert.equal(redo.progress.selfAssessedCorrect, undefined);
    assert.equal(redo.progress.lastCorrect, null);
    assert.equal(
      selfAssessQuizShortAnswer(root, { bankId: "short-bank", questionId: "q-001", correct: true }).progress.correctCount,
      2
    );

    assert.throws(
      () => selfAssessQuizShortAnswer(root, { bankId: "short-bank", questionId: "q-404", correct: true }),
      /未找到题目/
    );
  });

  it("keeps favorite stars when progress is reset and exposes favoriteQuestionIds", () => {
    const root = makeRoot();
    const qs = importedQuestions(root, 2);
    submitQuizAnswer(root, { bankId: "demo-bank", questionId: qs[0].id, response: "C" });
    assert.deepEqual(toggleQuizFavorite(root, { bankId: "demo-bank", questionId: qs[0].id }), {
      bankId: "demo-bank",
      questionId: qs[0].id,
      favorite: true
    });
    assert.equal(toggleQuizFavorite(root, { bankId: "demo-bank", questionId: qs[1].id }).favorite, true);
    assert.equal(toggleQuizFavorite(root, { bankId: "demo-bank", questionId: qs[1].id }).favorite, false);

    let summary = getQuizProgressSummary(root, "demo-bank")!;
    assert.equal(summary.answered, 1);
    assert.deepEqual(summary.favoriteQuestionIds, [qs[0].id]);

    // 单题重置：清作答但保留收藏
    assert.equal(resetQuizProgress(root, { bankId: "demo-bank", questionId: qs[0].id }).reset, 1);
    summary = getQuizProgressSummary(root, "demo-bank")!;
    assert.equal(summary.answered, 0);
    assert.deepEqual(summary.favoriteQuestionIds, [qs[0].id]);

    // 整库重置：收藏仍在，无收藏的记录被删除
    submitQuizAnswer(root, { bankId: "demo-bank", questionId: qs[1].id, response: "A" });
    assert.equal(resetQuizProgress(root, { bankId: "demo-bank" }).reset, 1);
    summary = getQuizProgressSummary(root, "demo-bank")!;
    assert.equal(summary.answered, 0);
    assert.deepEqual(summary.favoriteQuestionIds, [qs[0].id]);
    assert.equal(summary.records[qs[1].id], undefined);
    assert.equal(summary.records[qs[0].id].favorite, true);

    // 全局重置（不传 bankId）同样保留收藏
    submitQuizAnswer(root, { bankId: "demo-bank", questionId: qs[0].id, response: "C" });
    assert.equal(resetQuizProgress(root, {}).reset, 1);
    assert.deepEqual(getQuizProgressSummary(root, "demo-bank")!.favoriteQuestionIds, [qs[0].id]);
  });

  it("appends questions keeping progress and patches single question fields in place", () => {
    const root = makeRoot();
    const qs = importedQuestions(root, 2);
    submitQuizAnswer(root, { bankId: "demo-bank", questionId: qs[0].id, response: "C" });

    const appended = appendQuizQuestions(root, {
      bankId: "demo-bank",
      questions: [
        makeDraft(1),
        { type: "单选题", stem: "追加的题", options: ["A. 甲", "B. 乙"], answer: "B" }
      ]
    });
    assert.equal(appended.imported, 1);
    assert.equal(appended.duplicates, 1);
    assert.equal(appended.dropped, 0);
    assert.equal(appended.bank.questionCount, 3);
    assert.equal(appended.bank.answered, 1);
    assert.throws(() => appendQuizQuestions(root, { bankId: "nope-bank", questions: [makeDraft(9)] }), /未找到题库/);

    const detail = getQuizBankDetail(root, "demo-bank")!;
    assert.equal(detail.questions.length, 3);
    assert.equal(detail.questions[2].order, 2);
    assert.notEqual(detail.questions[2].id, "q-001");

    const updated = updateQuizQuestion(root, {
      bankId: "demo-bank",
      questionId: qs[0].id,
      patch: { stem: "修正后的题干", explanation: "修正后的解析", answer: "B", source: "真题" }
    });
    assert.equal(updated.stem, "修正后的题干");
    assert.equal(updated.explanation, "修正后的解析");
    assert.deepEqual(updated.answer, ["B"]);
    assert.equal(updated.source, "真题");
    assert.equal(updated.id, qs[0].id);
    assert.equal(getQuizProgressSummary(root, "demo-bank")!.records[qs[0].id].attempts, 1);

    assert.throws(
      () =>
        updateQuizQuestion(root, {
          bankId: "demo-bank",
          questionId: qs[0].id,
          patch: { options: ["A. 甲", "D. 丁"] }
        }),
      /不存在/
    );
    assert.throws(
      () => updateQuizQuestion(root, { bankId: "demo-bank", questionId: qs[0].id, patch: { stem: "   " } }),
      /题干不能为空/
    );
  });

  it("filters rounds by types / tags / favoriteOnly / untouchedOnly and startQuizRound passes them through", () => {
    const root = makeRoot();
    importQuizBank(root, {
      bankId: "filter-bank",
      name: "过滤",
      questions: [
        { type: "单选题", stem: "单选一", options: ["A. 甲", "B. 乙"], answer: "A", tags: ["基础"] },
        { type: "多选题", stem: "多选一", options: ["A. 甲", "B. 乙"], answer: "AB", tags: ["进阶"] },
        { type: "简答题", stem: "简答一", answer: "参考答案", tags: ["基础"] }
      ]
    });
    const qs = getQuizBankDetail(root, "filter-bank")!.questions;
    assert.deepEqual(buildQuizRound("filter-bank", qs, { mode: "ordered", types: ["single"] }).questionIds, [qs[0].id]);
    assert.deepEqual(buildQuizRound("filter-bank", qs, { mode: "ordered", types: ["multiple", "short"] }).questionIds, [
      qs[1].id,
      qs[2].id
    ]);
    assert.deepEqual(buildQuizRound("filter-bank", qs, { mode: "ordered", tags: ["基础"] }).questionIds, [
      qs[0].id,
      qs[2].id
    ]);
    assert.deepEqual(buildQuizRound("filter-bank", qs, { mode: "ordered", types: ["single"], tags: ["进阶"] }).questionIds, []);

    toggleQuizFavorite(root, { bankId: "filter-bank", questionId: qs[1].id, favorite: true });
    const favRound = startQuizRound(root, { bankId: "filter-bank", mode: "ordered", favoriteOnly: true });
    assert.deepEqual(favRound.questionIds, [qs[1].id]);

    submitQuizAnswer(root, { bankId: "filter-bank", questionId: qs[0].id, response: "A" });
    const untouched = startQuizRound(root, { bankId: "filter-bank", mode: "ordered", untouchedOnly: true });
    assert.deepEqual(untouched.questionIds, [qs[1].id, qs[2].id]);
  });
});

describe("quiz missing-answer (allowMissingAnswer) support", () => {
  it("drops missing answers by default, imports answer:[] with allowMissingAnswer, keeps pending out of wrong list, backfills via updateQuizQuestion", () => {
    const def = normalizeQuizQuestionDraft({ type: "单选题", stem: "缺答案题", options: ["A. 甲", "B. 乙"] }, 0);
    assert.equal(def.question, null);
    assert.ok(def.issues.some((m) => m.includes("缺少答案")));
    const pendingDraft = { type: "单选题", stem: "缺答案题", options: ["A. 甲", "B. 乙"] };
    const ok = normalizeQuizQuestionDraft(pendingDraft, 0, { allowMissingAnswer: true });
    assert.ok(ok.question);
    assert.deepEqual(ok.question.answer, []);
    assert.ok(ok.issues.includes("待补答案"));
    assert.equal(normalizeQuizQuestionDraft({ ...pendingDraft, stem: "坏答案", answer: "Z" }, 0, { allowMissingAnswer: true }).question, null);
    assert.equal(normalizeQuizQuestionDraft({ type: "单选题", stem: "缺选项", options: ["A. 甲"] }, 0, { allowMissingAnswer: true }).question, null);
    assert.equal(normalizeQuizQuestionDraft({ type: "判断题", stem: "乱写判断题", answer: "???" }, 0, { allowMissingAnswer: true }).question, null);
    const root = makeRoot();
    const res = importQuizBank(root, {
      id: "pending-bank", name: "无答案卷", allowMissingAnswer: true,
      questions: [pendingDraft, { type: "判断题", stem: "待补判断题" }]
    });
    assert.equal(res.imported, 2);
    assert.ok(res.issues.some((i) => i.message.includes("待补答案")));
    const q = getQuizBankDetail(root, "pending-bank")!.questions[0];
    assert.deepEqual(q.answer, []);
    assert.equal(gradeQuizResponse(q, "A").correct, false);
    const out = submitQuizAnswer(root, { bankId: "pending-bank", questionId: q.id, response: "A" });
    assert.equal(out.correct, false);
    assert.deepEqual(out.expected, []);
    assert.equal(out.progress.lastCorrect, null);
    const summary = getQuizProgressSummary(root, "pending-bank")!;
    assert.equal(summary.wrong, 0);
    assert.deepEqual(summary.wrongQuestionIds, []);
    assert.deepEqual(updateQuizQuestion(root, { bankId: "pending-bank", questionId: q.id, patch: { answer: "B" } }).answer, ["B"]);
    const right = submitQuizAnswer(root, { bankId: "pending-bank", questionId: q.id, response: "B" });
    assert.equal(right.correct, true);
    assert.equal(right.progress.lastCorrect, true);
  });

  it("enforces canonical T/F options and semantic answer resolution in updateQuizQuestion for judge", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "judge-update-bank",
      name: "判断题更新",
      allowMissingAnswer: true,
      questions: [{ type: "judge", stem: "待补判断题" }]
    });

    const stemOnly = updateQuizQuestion(root, {
      bankId: "judge-update-bank",
      questionId: "q-001",
      patch: { stem: "修改后的待补判断题" }
    });
    assert.deepEqual(stemOnly.options, [
      { key: "T", text: "对" },
      { key: "F", text: "错" }
    ]);
    assert.deepEqual(stemOnly.answer, []);

    assert.throws(
      () =>
        updateQuizQuestion(root, {
          bankId: "judge-update-bank",
          questionId: "q-001",
          patch: { options: [{ key: "A", text: "错" }, { key: "B", text: "对" }] }
        }),
      /T\/F/
    );

    const updated = updateQuizQuestion(root, {
      bankId: "judge-update-bank",
      questionId: "q-001",
      patch: {
        options: [{ key: "A", text: "错" }, { key: "B", text: "对" }],
        answer: "A"
      }
    });
    assert.deepEqual(updated.options, [
      { key: "T", text: "对" },
      { key: "F", text: "错" }
    ]);
    assert.deepEqual(updated.answer, ["F"]);

    assert.throws(
      () =>
        updateQuizQuestion(root, {
          bankId: "judge-update-bank",
          questionId: "q-001",
          patch: { answer: "A" }
        }),
      /判断题答案无效/
    );
  });

  it("preserves option.explain and option.image in normalizeQuizQuestionDraft (judge) and updateQuizQuestion", () => {
    const judgeDraft = normalizeQuizQuestionDraft(
      {
        type: "judge",
        stem: "1>2",
        options: [
          { key: "A", text: "错", image: "assets/j/f.png", explain: "1 小于 2" },
          { key: "B", text: "对", image: "assets/j/t.png", explain: "   " }
        ],
        answer: "A"
      },
      0
    );
    assert.ok(judgeDraft.question);
    assert.deepEqual(judgeDraft.question.options, [
      { key: "T", text: "对", image: "assets/j/t.png" },
      { key: "F", text: "错", image: "assets/j/f.png", explain: "1 小于 2" }
    ]);

    const root = makeRoot();
    importQuizBank(root, {
      id: "meta-preserve-bank",
      name: "选项元信息保留",
      questions: [
        {
          type: "single",
          stem: "单选题",
          options: [
            { key: "A", text: "甲", image: `data:image/png;base64,${TINY_PNG.toString("base64")}`, explain: "甲解析" },
            { key: "B", text: "乙", explain: "乙解析" }
          ],
          answer: "A"
        },
        {
          type: "multiple",
          stem: "多选题",
          options: [
            { key: "A", text: "一", image: `data:image/png;base64,${TINY_PNG.toString("base64")}`, explain: "一解析" },
            { key: "B", text: "二", explain: "二解析" }
          ],
          answer: "AB"
        },
        {
          type: "judge",
          stem: "判断题",
          options: [
            { key: "A", text: "错", image: `data:image/png;base64,${TINY_PNG.toString("base64")}`, explain: "错解析" },
            { key: "B", text: "对", explain: "对解析" }
          ],
          answer: "A"
        }
      ]
    });

    const initial = getQuizBankDetail(root, "meta-preserve-bank")!.questions;
    const singleImg = initial[0].options[0].image!;
    const multiImg = initial[1].options[0].image!;
    const judgeImg = initial[2].options[1].image!;

    const singleStemOnly = updateQuizQuestion(root, {
      bankId: "meta-preserve-bank",
      questionId: initial[0].id,
      patch: { stem: "单选题（改题干）" }
    });
    assert.equal(singleStemOnly.options[0].image, singleImg);
    assert.equal(singleStemOnly.options[0].explain, "甲解析");

    const singleStrOpts = updateQuizQuestion(root, {
      bankId: "meta-preserve-bank",
      questionId: initial[0].id,
      patch: { options: ["A. 甲新", "B. 乙新"] }
    });
    assert.equal(singleStrOpts.options[0].text, "甲新");
    assert.equal(singleStrOpts.options[0].image, singleImg);
    assert.equal(singleStrOpts.options[0].explain, "甲解析");
    assert.equal(singleStrOpts.options[1].explain, "乙解析");

    const singleObjOverride = updateQuizQuestion(root, {
      bankId: "meta-preserve-bank",
      questionId: initial[0].id,
      patch: {
        options: [
          { key: "A", text: "甲再改", explain: "" },
          { key: "B", text: "乙再改" }
        ]
      }
    });
    assert.equal(singleObjOverride.options[0].image, singleImg);
    assert.equal(singleObjOverride.options[0].explain, undefined);
    assert.equal(singleObjOverride.options[1].explain, "乙解析");

    const multiStrOpts = updateQuizQuestion(root, {
      bankId: "meta-preserve-bank",
      questionId: initial[1].id,
      patch: { options: ["A. 一新", "B. 二新"] }
    });
    assert.equal(multiStrOpts.options[0].image, multiImg);
    assert.equal(multiStrOpts.options[0].explain, "一解析");
    assert.equal(multiStrOpts.options[1].explain, "二解析");

    const judgeStemOnly = updateQuizQuestion(root, {
      bankId: "meta-preserve-bank",
      questionId: initial[2].id,
      patch: { stem: "判断题（改题干）" }
    });
    assert.deepEqual(judgeStemOnly.options, [
      { key: "T", text: "对", explain: "对解析" },
      { key: "F", text: "错", image: judgeImg, explain: "错解析" }
    ]);

    const judgeWithIncoming = updateQuizQuestion(root, {
      bankId: "meta-preserve-bank",
      questionId: initial[2].id,
      patch: {
        options: [
          { key: "A", text: "对", image: "assets/j/new-t.png" },
          { key: "B", text: "错", explain: "错新解析" }
        ],
        answer: "B"
      }
    });
    assert.deepEqual(judgeWithIncoming.options, [
      { key: "T", text: "对", image: "assets/j/new-t.png", explain: "对解析" },
      { key: "F", text: "错", image: judgeImg, explain: "错新解析" }
    ]);
    assert.deepEqual(judgeWithIncoming.answer, ["F"]);
  });
});

describe("quiz store Phase 3 high-scale optimizations", () => {
  it("invalidates readBankQuestionIds cache on bank mutation, external edit, and deletion", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "cache-bank",
      name: "缓存测试",
      questions: [makeDraft(1), makeDraft(2)]
    });
    submitQuizAnswer(root, { bankId: "cache-bank", questionId: "q-001", response: "A" });
    submitQuizAnswer(root, { bankId: "cache-bank", questionId: "q-002", response: "A" });
    assert.equal(listQuizBanks(root)[0].wrong, 2);

    // 删除题目会立即刷新缓存，活跃错题数同步降为 1
    deleteQuizQuestion(root, { bankId: "cache-bank", questionId: "q-002" });
    assert.equal(listQuizBanks(root)[0].wrong, 1);

    // 外部改写 bank 文件（文件大小/mtime 变化）触发 stat 失效重读
    const bankFile = path.join(getQuizDir(root), "bank-cache-bank.json");
    const parsed = JSON.parse(fs.readFileSync(bankFile, "utf8")) as { questions: QuizQuestion[] };
    parsed.questions = [];
    fs.writeFileSync(bankFile, JSON.stringify(parsed), "utf8");
    assert.equal(listQuizBanks(root)[0].wrong, 0);

    // 删除题库后清除缓存条目，同名重建不会命中旧缓存
    deleteQuizBank(root, "cache-bank");
    importQuizBank(root, {
      id: "cache-bank",
      name: "重建题库",
      questions: [makeDraft(1)]
    });
    submitQuizAnswer(root, { bankId: "cache-bank", questionId: "q-001", response: "A" });
    assert.equal(listQuizBanks(root)[0].wrong, 1);
  });

  it("serializes >50-question banks compactly and round-trips identically via fast-path reader", () => {
    const root = makeRoot();
    const drafts = Array.from({ length: 60 }, (_, i) => ({
      ...makeDraft(i + 1),
      tags: [`标签${i % 3}`],
      source: "2026 真题",
      explanation: `第 ${i + 1} 题详细解析内容`
    }));
    const res = importQuizBank(root, { id: "large-bank", name: "大题库", questions: drafts });
    assert.equal(res.imported, 60);

    const bankRaw = fs.readFileSync(path.join(getQuizDir(root), "bank-large-bank.json"), "utf8");
    // >50 题采用紧凑单行 JSON（无 2 空格缩进）
    assert.equal(bankRaw.trimEnd().includes("\n"), false);

    const detail = getQuizBankDetail(root, "large-bank")!;
    assert.equal(detail.questions.length, 60);
    assert.equal(detail.questions[0].id, "q-001");
    assert.equal(detail.questions[59].id, "q-060");
    assert.equal(detail.questions[59].explanation, "第 60 题详细解析内容");
    assert.deepEqual(detail.questions[59].tags, ["标签2"]);

    // 进度与会话快照落盘去掉冗余 explanation，但实时返回值仍含解析
    const out = submitQuizAnswer(root, { bankId: "large-bank", questionId: "q-001", response: "C" });
    assert.equal(out.explanation, "第 1 题详细解析内容");
    assert.equal(out.progress.lastOutcome?.explanation, "第 1 题详细解析内容");
    const progDisk = JSON.parse(fs.readFileSync(path.join(getQuizDir(root), "progress.json"), "utf8")) as {
      banks: Record<string, Record<string, { lastOutcome?: { explanation?: string } }>>;
    };
    assert.equal(progDisk.banks["large-bank"]["q-001"].lastOutcome?.explanation, "");

    saveQuizSessionSnapshot(root, {
      bankId: "large-bank",
      questionIds: ["q-001", "q-002"],
      optionKeys: {},
      answers: {},
      fillAnswers: {},
      outcomes: { "q-001": out },
      cursor: 0,
      seed: 1,
      mode: "ordered",
      updatedAt: ""
    });
    const snapRaw = fs.readFileSync(path.join(getQuizDir(root), "session-large-bank.json"), "utf8");
    assert.equal(snapRaw.trimEnd().includes("\n"), false);
    const snapDisk = JSON.parse(snapRaw) as { outcomes: Record<string, { explanation: string }> };
    assert.equal(snapDisk.outcomes["q-001"].explanation, "");
  });

  it("deduplicates repeated image specs via batchCache during import and append", () => {
    const root = makeRoot();
    const sharedFile = path.join(root, "shared.png");
    fs.writeFileSync(sharedFile, TINY_PNG);
    const dataUrl = `data:image/png;base64,${TINY_PNG.toString("base64")}`;

    const imported = importQuizBank(root, {
      id: "batch-img-bank",
      name: "批量图片去重",
      questions: Array.from({ length: 10 }, (_, i) => ({
        type: "单选题",
        stem: `图片题 ${i + 1}`,
        options: [
          { key: "A", text: "图甲", image: sharedFile },
          { key: "B", text: "图乙" }
        ],
        answer: "A",
        images: [sharedFile, dataUrl]
      }))
    });
    assert.equal(imported.imported, 10);
    assert.equal(imported.issues.length, 0);

    const detail = getQuizBankDetail(root, "batch-img-bank")!;
    const rel = detail.questions[0].images[0];
    assert.match(rel, /^assets\/batch-img-bank\/[a-f0-9]{24}\.png$/);
    for (const q of detail.questions) {
      assert.deepEqual(q.images, [rel]);
      assert.equal(q.options[0].image, rel);
    }

    // 直接验证 batchCache 命中：删除源文件后，命中 specToRel 缓存仍无需二次读盘
    const cache: QuizImageBatchCache = { specToRel: new Map(), existingFiles: new Set() };
    const issues: string[] = [];
    const first = materializeQuizImages(root, "batch-img-bank", [sharedFile], issues, cache);
    assert.deepEqual(first, [rel]);
    assert.equal(cache.dirCreated, true);
    fs.rmSync(sharedFile, { force: true });
    const second = materializeQuizImages(root, "batch-img-bank", [sharedFile], issues, cache);
    assert.deepEqual(second, [rel]);
    assert.equal(issues.length, 0);
  });

  it("isolates filters.selectedTypes per bank session snapshot", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "bank-a",
      name: "题库A",
      questions: [
        { type: "single", stem: "A1", options: [{ key: "A", text: "1" }, { key: "B", text: "2" }], answer: ["A"] },
        { type: "judge", stem: "A2", answer: ["T"] }
      ]
    });
    importQuizBank(root, {
      id: "bank-b",
      name: "题库B",
      questions: [
        { type: "single", stem: "B1", options: [{ key: "A", text: "1" }, { key: "B", text: "2" }], answer: ["A"] },
        { type: "judge", stem: "B2", answer: ["F"] }
      ]
    });
    saveQuizSessionSnapshot(root, {
      bankId: "bank-a",
      questionIds: ["q-001"],
      optionKeys: {},
      answers: {},
      fillAnswers: {},
      outcomes: {},
      filters: { selectedTypes: ["single"], tagFilter: "章节A", keyword: "关键词A", untouchedOnly: true },
      cursor: 0,
      seed: 1,
      mode: "ordered",
      updatedAt: ""
    });
    saveQuizSessionSnapshot(root, {
      bankId: "bank-b",
      questionIds: ["q-002"],
      optionKeys: {},
      answers: {},
      fillAnswers: {},
      outcomes: {},
      filters: { tagFilter: "章节B" },
      cursor: 0,
      seed: 2,
      mode: "ordered",
      updatedAt: ""
    });
    assert.deepEqual(getQuizSessionSnapshot(root, "bank-a")?.filters?.selectedTypes, ["single"]);
    assert.equal(getQuizSessionSnapshot(root, "bank-a")?.filters?.tagFilter, "章节A");
    assert.equal(getQuizSessionSnapshot(root, "bank-b")?.filters?.selectedTypes, undefined);
    assert.equal(getQuizSessionSnapshot(root, "bank-b")?.filters?.tagFilter, "章节B");
  });

  it("filters wrongStatus, sorts deterministically by wrong count or answered time, and clears recoveredOnly", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "wrong-sort-bank",
      name: "错题筛选排序",
      questions: [
        { type: "judge", stem: "T1", answer: ["T"] },
        { type: "judge", stem: "T2", answer: ["T"] },
        { type: "judge", stem: "T3", answer: ["T"] },
        { type: "judge", stem: "T4", answer: ["T"] }
      ]
    });
    // q-001: 错1次后改对(recovered)；q-002: 错2次仍错(still)；q-003: 错1次仍错(still)；q-004: 未作答
    submitQuizAnswer(root, { bankId: "wrong-sort-bank", questionId: "q-001", response: "F" });
    submitQuizAnswer(root, { bankId: "wrong-sort-bank", questionId: "q-001", response: "T" });
    submitQuizAnswer(root, { bankId: "wrong-sort-bank", questionId: "q-002", response: "F" });
    submitQuizAnswer(root, { bankId: "wrong-sort-bank", questionId: "q-002", response: "F" });
    submitQuizAnswer(root, { bankId: "wrong-sort-bank", questionId: "q-003", response: "F" });

    assert.deepEqual(
      startQuizRound(root, { bankId: "wrong-sort-bank", wrongStatus: "still", mode: "ordered" }).questionIds,
      ["q-002", "q-003"]
    );
    assert.deepEqual(
      startQuizRound(root, { bankId: "wrong-sort-bank", wrongStatus: "recovered", mode: "ordered" }).questionIds,
      ["q-001"]
    );
    const progress = getQuizProgressSummary(root, "wrong-sort-bank")!.records;
    progress["q-001"].lastAnsweredAt = "2027-01-01T10:00:00.000Z";
    progress["q-002"].lastAnsweredAt = "2027-01-01T12:00:00.000Z";
    progress["q-003"].lastAnsweredAt = "2027-01-01T11:00:00.000Z";
    const qs = getQuizBankDetail(root, "wrong-sort-bank")!.questions;
    assert.deepEqual(
      buildQuizRound("wrong-sort-bank", qs, { progress, wrongStatus: "all", sortBy: "wrong-desc", mode: "random" }).questionIds,
      ["q-002", "q-003", "q-001"]
    );
    assert.deepEqual(
      buildQuizRound("wrong-sort-bank", qs, { progress, sortBy: "recent-desc", mode: "random" }).questionIds,
      ["q-002", "q-003", "q-001", "q-004"]
    );
    assert.deepEqual(
      buildQuizRound("wrong-sort-bank", qs, { progress, sortBy: "recent-asc", mode: "random" }).questionIds,
      ["q-001", "q-003", "q-002", "q-004"]
    );

    const cleared = clearQuizWrongBook(root, { bankId: "wrong-sort-bank", recoveredOnly: true });
    assert.deepEqual(cleared, { cleared: 1, remaining: 2 });
    assert.deepEqual(getQuizProgressSummary(root, "wrong-sort-bank")!.wrongQuestionIds, ["q-002", "q-003"]);
  });
});
