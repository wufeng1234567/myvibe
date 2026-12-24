import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  appendQuizQuestions,
  buildQuizRound,
  clearQuizWrongBook,
  deleteQuizQuestion,
  exportQuizBankJson,
  getQuizBankDetail,
  getQuizProgressSummary,
  getQuizSessionSnapshot,
  importQuizBank,
  listQuizBanks,
  saveQuizSessionSnapshot,
  selfAssessQuizShortAnswer,
  submitQuizAnswer,
  submitQuizShortAnswer,
  toggleQuizFavorite,
  updateQuizBankMeta,
  updateQuizQuestion
} from "../src/index.js";

const tempDirs: string[] = [];

function makeRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-quiz-ops-"));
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

describe("quiz ops: deleteQuizQuestion / exportQuizBankJson / allowMissingAnswer", () => {
  it("deletes a single question and cleans progress & session snapshot without wiping others", () => {
    const root = makeRoot();
    const res = importQuizBank(root, {
      id: "ops-bank",
      name: "操作测试题库",
      questions: [
        { id: "q1", type: "single", stem: "题1", options: ["A. 1", "B. 2"], answer: "A" },
        { id: "q2", type: "single", stem: "题2", options: ["A. 1", "B. 2"], answer: "B" },
        { id: "q3", type: "fill", fillBlanks: 2, stem: "题3", answer: ["x", "y"] }
      ]
    });
    assert.equal(res.imported, 3);

    submitQuizAnswer(root, { bankId: "ops-bank", questionId: "q1", response: ["A"] });
    submitQuizAnswer(root, { bankId: "ops-bank", questionId: "q3", response: ["x", "y"] });
    saveQuizSessionSnapshot(root, {
      bankId: "ops-bank",
      questionIds: ["q1", "q2", "q3"],
      optionKeys: { q1: ["A", "B"], q2: ["A", "B"], q3: [] },
      answers: { q1: ["A"], q3: [] },
      fillAnswers: { "q3#0": "x", "q3#1": "y" },
      outcomes: {},
      cursor: 2,
      seed: 1,
      mode: "ordered",
      updatedAt: ""
    });

    const del = deleteQuizQuestion(root, { bankId: "ops-bank", questionId: "q3" });
    assert.equal(del.deleted, true);
    assert.equal(del.questionCount, 2);

    const detail = getQuizBankDetail(root, "ops-bank")!;
    assert.deepEqual(detail.questions.map((q) => q.id), ["q1", "q2"]);
    assert.equal(detail.meta.questionCount, 2);

    const progress = getQuizProgressSummary(root, "ops-bank")!;
    assert.equal(progress.answered, 1);
    assert.equal(progress.records.q3, undefined);

    const snap = getQuizSessionSnapshot(root, "ops-bank")!;
    assert.deepEqual(snap.questionIds, ["q1", "q2"]);
    assert.equal(snap.cursor, 1);
    assert.equal(snap.fillAnswers["q3#0"], undefined);
    assert.equal(snap.fillAnswers["q3#1"], undefined);
  });

  it("exports bank JSON with embedded image data URLs and round-trips cleanly", () => {
    const root = makeRoot();
    const imgPath = path.join(root, "fig1.png");
    fs.writeFileSync(imgPath, TINY_PNG);

    importQuizBank(root, {
      id: "export-bank",
      name: "电路导出测试",
      description: "含图题库",
      tags: ["电路"],
      questions: [
        {
          id: "fig-q1",
          type: "single",
          stem: "如图求电流",
          options: ["A. 1A", "B. 2A"],
          answer: "A",
          images: [imgPath]
        }
      ]
    });

    const exported = exportQuizBankJson(root, "export-bank", { embedImages: true });
    assert.equal(exported.imageCount, 1);
    assert.equal(exported.warnings.length, 0);
    assert.ok(exported.data.questions[0].images[0].startsWith("data:image/png;base64,"));

    const reimported = importQuizBank(root, {
      id: "export-bank-copy",
      ...exported.data
    });
    assert.equal(reimported.imported, 1);
    const copyDetail = getQuizBankDetail(root, "export-bank-copy")!;
    assert.equal(copyDetail.questions[0].images.length, 1);
    assert.ok(copyDetail.questions[0].images[0].startsWith("assets/export-bank-copy/"));
  });

  it("supports allowMissingAnswer on import and append, then backfills via updateQuizQuestion", () => {
    const root = makeRoot();
    const imported = importQuizBank(root, {
      id: "missing-ans-bank",
      name: "无答案导入",
      allowMissingAnswer: true,
      questions: [
        { id: "m1", type: "single", stem: "没有答案的题", options: ["A. 甲", "B. 乙"] }
      ]
    });
    assert.equal(imported.imported, 1);
    assert.equal(imported.dropped, 0);
    assert.deepEqual(getQuizBankDetail(root, "missing-ans-bank")!.questions[0].answer, []);

    const pendingOut = submitQuizAnswer(root, { bankId: "missing-ans-bank", questionId: "m1", response: ["A"] });
    assert.equal(pendingOut.pendingAnswer, true);
    assert.equal(getQuizProgressSummary(root, "missing-ans-bank")!.wrongQuestionIds.length, 0);

    const appended = appendQuizQuestions(root, {
      bankId: "missing-ans-bank",
      allowMissingAnswer: true,
      questions: [
        { id: "m2", type: "single", stem: "第二道无答案题", options: ["A. 1", "B. 2"] }
      ]
    });
    assert.equal(appended.imported, 1);

    const updated = updateQuizQuestion(root, {
      bankId: "missing-ans-bank",
      questionId: "m1",
      patch: { answer: "B" }
    });
    assert.deepEqual(updated.answer, ["B"]);
    const graded = submitQuizAnswer(root, { bankId: "missing-ans-bank", questionId: "m1", response: ["B"] });
    assert.equal(graded.correct, true);
    assert.equal(graded.pendingAnswer, undefined);
  });

  it("renames bank metadata without touching questions or progress and filters missingAnswerOnly rounds", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "meta-bank",
      name: "原题库名",
      allowMissingAnswer: true,
      questions: [
        { id: "k1", type: "single", stem: "有答案题", options: ["A. 1", "B. 2"], answer: "A" },
        { id: "k2", type: "single", stem: "无答案题", options: ["A. 1", "B. 2"] }
      ]
    });
    submitQuizAnswer(root, { bankId: "meta-bank", questionId: "k1", response: ["A"] });

    const renamed = updateQuizBankMeta(root, { bankId: "meta-bank", name: "新电路复习题库", description: "重命名后" });
    assert.equal(renamed.name, "新电路复习题库");
    assert.equal(listQuizBanks(root).find((b) => b.id === "meta-bank")?.name, "新电路复习题库");
    assert.equal(getQuizProgressSummary(root, "meta-bank")?.answered, 1);

    const detail = getQuizBankDetail(root, "meta-bank")!;
    const missingRound = buildQuizRound("meta-bank", detail.questions, { missingAnswerOnly: true, mode: "ordered" });
    assert.deepEqual(missingRound.questionIds, ["k2"]);
  });

  it("keeps answered-right mistakes in wrong book until explicitly cleared (single or all)", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "wb-bank",
      name: "错题本持久化测试",
      questions: [
        { id: "w1", type: "single", stem: "题1", options: ["A. 1", "B. 2"], answer: "B" },
        { id: "w2", type: "single", stem: "题2", options: ["A. 1", "B. 2"], answer: "A" },
        { id: "w3", type: "short", tags: ["简答题"], stem: "主观题", answer: ["参考"] }
      ]
    });

    submitQuizAnswer(root, { bankId: "wb-bank", questionId: "w1", response: ["A"] });
    submitQuizAnswer(root, { bankId: "wb-bank", questionId: "w2", response: ["B"] });
    toggleQuizFavorite(root, { bankId: "wb-bank", questionId: "w1", favorite: true });
    submitQuizShortAnswer(root, { bankId: "wb-bank", questionId: "w3", response: "作答" });
    selfAssessQuizShortAnswer(root, { bankId: "wb-bank", questionId: "w3", correct: false });
    assert.deepEqual(getQuizProgressSummary(root, "wb-bank")!.wrongQuestionIds, ["w1", "w2", "w3"]);

    // 重答对一次后，错题本仍须保留，绝不自动清空
    submitQuizAnswer(root, { bankId: "wb-bank", questionId: "w1", response: ["B"] });
    selfAssessQuizShortAnswer(root, { bankId: "wb-bank", questionId: "w3", correct: true });
    const afterRetry = getQuizProgressSummary(root, "wb-bank")!;
    assert.equal(afterRetry.records.w1.lastCorrect, true);
    assert.equal(afterRetry.records.w3.lastCorrect, true);
    assert.deepEqual(afterRetry.wrongQuestionIds, ["w1", "w2", "w3"]);
    assert.equal(afterRetry.wrong, 3);

    // 单个移出错题本：保留作答统计与收藏
    const single = clearQuizWrongBook(root, { bankId: "wb-bank", questionId: "w1" });
    assert.equal(single.cleared, 1);
    assert.equal(single.remaining, 2);
    const afterSingle = getQuizProgressSummary(root, "wb-bank")!;
    assert.deepEqual(afterSingle.wrongQuestionIds, ["w2", "w3"]);
    assert.equal(afterSingle.records.w1.attempts, 2);
    assert.equal(afterSingle.records.w1.favorite, true);

    // 全部清空错题本：保留所有作答记录与正确率
    const all = clearQuizWrongBook(root, { bankId: "wb-bank" });
    assert.equal(all.cleared, 2);
    assert.equal(all.remaining, 0);
    const afterAll = getQuizProgressSummary(root, "wb-bank")!;
    assert.deepEqual(afterAll.wrongQuestionIds, []);
    assert.equal(afterAll.wrong, 0);
    assert.equal(afterAll.answered, 3);
    assert.equal(afterAll.correct, 2);
  });
});
