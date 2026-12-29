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
  getQuizDir,
  getQuizProgressSummary,
  getQuizSessionSnapshot,
  importQuizBank,
  listQuizBanks,
  saveQuizSessionSnapshot,
  selfAssessQuizShortAnswer,
  submitQuizAnswer,
  submitQuizExam,
  submitQuizShortAnswer,
  toggleQuizFavorite,
  updateQuizBankMeta,
  updateQuizQuestion
} from "../src/index.js";
import { materializeQuizImages } from "../src/quiz/quizStore.js";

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

  it("preserves inWrongBook when a legacy wrong record is submitted as pendingAnswer", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "legacy-bank",
      name: "旧记录兼容测试",
      allowMissingAnswer: true,
      questions: [{ id: "m1", type: "single", stem: "无答案题", options: ["A. 1", "B. 2"] }]
    });
    // 模拟旧版本记录：lastCorrect=false 且无 inWrongBook 字段
    fs.writeFileSync(
      path.join(getQuizDir(root), "progress.json"),
      JSON.stringify({
        version: 1,
        banks: {
          "legacy-bank": {
            m1: { questionId: "m1", attempts: 1, correctCount: 0, lastCorrect: false }
          }
        }
      }),
      "utf8"
    );
    assert.deepEqual(getQuizProgressSummary(root, "legacy-bank")!.wrongQuestionIds, ["m1"]);

    const pending = submitQuizAnswer(root, { bankId: "legacy-bank", questionId: "m1", response: ["A"] });
    assert.equal(pending.pendingAnswer, true);
    assert.equal(pending.progress.lastCorrect, null);
    assert.equal(pending.progress.inWrongBook, true);
    const summary = getQuizProgressSummary(root, "legacy-bank")!;
    assert.equal(summary.wrong, 1);
    assert.deepEqual(summary.wrongQuestionIds, ["m1"]);

    const cleared = clearQuizWrongBook(root, { bankId: "legacy-bank", questionId: "m1" });
    assert.equal(cleared.cleared, 1);
    assert.equal(cleared.remaining, 0);
    assert.equal(getQuizProgressSummary(root, "legacy-bank")!.wrong, 0);
  });

  it("counts active wrong entries only and clears orphan deleted questionIds to wrong===0", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "orphan-bank",
      name: "孤儿进度测试",
      questions: [{ id: "q1", type: "single", stem: "题1", options: ["A. 1", "B. 2"], answer: "B" }]
    });
    submitQuizAnswer(root, { bankId: "orphan-bank", questionId: "q1", response: ["A"] });

    const progressFile = path.join(getQuizDir(root), "progress.json");
    const data = JSON.parse(fs.readFileSync(progressFile, "utf8")) as {
      version: number;
      banks: Record<string, Record<string, unknown>>;
    };
    data.banks["orphan-bank"]["q-deleted"] = {
      questionId: "q-deleted",
      attempts: 2,
      correctCount: 0,
      lastCorrect: false,
      favorite: true,
      inWrongBook: true
    };
    data.banks["orphan-bank"]["q-legacy"] = {
      questionId: "q-legacy",
      attempts: 1,
      correctCount: 0,
      lastCorrect: false
    };
    fs.writeFileSync(progressFile, JSON.stringify(data), "utf8");

    // summarize 只统计活跃题目的错题数，与 wrongQuestionIds / clearQuizWrongBook 对齐
    const before = getQuizProgressSummary(root, "orphan-bank")!;
    assert.equal(before.wrong, 1);
    assert.deepEqual(before.wrongQuestionIds, ["q1"]);
    assert.equal(listQuizBanks(root).find((b) => b.id === "orphan-bank")!.wrong, 1);

    const single = clearQuizWrongBook(root, { bankId: "orphan-bank", questionId: " q-deleted " });
    assert.equal(single.cleared, 1);
    assert.equal(single.remaining, 1);
    const afterSingle = getQuizProgressSummary(root, "orphan-bank")!;
    assert.equal(afterSingle.wrong, 1);
    assert.equal((afterSingle.records["q-deleted"] as { inWrongBook?: boolean }).inWrongBook, false);
    assert.equal(afterSingle.records["q-deleted"].favorite, true);

    const all = clearQuizWrongBook(root, { bankId: "orphan-bank" });
    assert.equal(all.cleared, 2);
    assert.equal(all.remaining, 0);
    const afterAll = getQuizProgressSummary(root, "orphan-bank")!;
    assert.equal(afterAll.wrong, 0);
    assert.deepEqual(afterAll.wrongQuestionIds, []);
    assert.equal(listQuizBanks(root).find((b) => b.id === "orphan-bank")!.wrong, 0);
    assert.equal(afterAll.records["q-deleted"].attempts, 2);
    assert.equal(afterAll.records["q-legacy"].inWrongBook, false);
    assert.equal(afterAll.records["q1"].attempts, 1);
  });

  it("validates questionId in clearQuizWrongBook and rejects empty/blank/non-string values", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "valid-bank",
      name: "参数校验测试",
      questions: [{ id: "v1", type: "single", stem: "题1", options: ["A. 1", "B. 2"], answer: "B" }]
    });
    submitQuizAnswer(root, { bankId: "valid-bank", questionId: "v1", response: ["A"] });

    assert.throws(() => clearQuizWrongBook(root, { bankId: "valid-bank", questionId: "" }), /questionId/);
    assert.throws(() => clearQuizWrongBook(root, { bankId: "valid-bank", questionId: "   " }), /questionId/);
    assert.throws(
      () => clearQuizWrongBook(root, { bankId: "valid-bank", questionId: 123 as unknown as string }),
      /questionId/
    );
    assert.throws(
      () => clearQuizWrongBook(root, { bankId: "valid-bank", questionId: null as unknown as string }),
      /questionId/
    );
    // 空字符串不得退化为“清空全部”
    assert.equal(getQuizProgressSummary(root, "valid-bank")!.wrong, 1);

    const ok = clearQuizWrongBook(root, { bankId: "valid-bank", questionId: " v1 " });
    assert.equal(ok.cleared, 1);
    assert.equal(ok.remaining, 0);
  });
});

describe("quiz ops: savedNormalRound purge & image guards", () => {
  it("purges deleted questionId from savedNormalRound and touchedIds", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "saved-round-bank",
      name: "错题专练暂存清理测试",
      questions: [
        { id: "n1", type: "single", stem: "题1", options: ["A. 1", "B. 2"], answer: "A" },
        { id: "n2", type: "single", stem: "题2", options: ["A. 1", "B. 2"], answer: "B" },
        { id: "n3", type: "short", stem: "主观题", answer: ["参考"] }
      ]
    });
    saveQuizSessionSnapshot(root, {
      bankId: "saved-round-bank",
      questionIds: ["n1", "n2"],
      optionKeys: { n1: ["A", "B"], n2: ["A", "B"] },
      answers: { n1: ["A"], n2: ["B"] },
      fillAnswers: { "n2#0": "x" },
      outcomes: {},
      shortSubmittedIds: ["n2"],
      cursor: 1,
      seed: 2,
      mode: "ordered",
      updatedAt: "",
      wrongOnly: true,
      touchedIds: ["n2", "n1"],
      savedNormalRound: {
        bankId: "saved-round-bank",
        queue: ["n1", "n2", "n3"],
        optionKeys: { n1: ["A", "B"], n2: ["A", "B"], n3: [] },
        cursor: 2,
        answers: { n1: ["A"], n2: ["B"], n3: [] },
        fillAnswers: { "n1#0": "a", "n2#0": "x", "n2#1": "y", "n3#0": "z" },
        outcomes: {},
        shortSubmittedIds: ["n2", "n3"],
        roundSeed: 7
      }
    });

    const del = deleteQuizQuestion(root, { bankId: "saved-round-bank", questionId: "n2" });
    assert.equal(del.deleted, true);
    assert.equal(del.questionCount, 2);

    const snap = getQuizSessionSnapshot(root, "saved-round-bank")!;
    assert.deepEqual(snap.questionIds, ["n1"]);
    assert.deepEqual(snap.touchedIds, ["n1"]);
    assert.ok(snap.savedNormalRound);
    const saved = snap.savedNormalRound!;
    assert.deepEqual(saved.queue, ["n1", "n3"]);
    assert.equal(saved.optionKeys.n2, undefined);
    assert.equal(saved.answers.n2, undefined);
    assert.equal(saved.outcomes.n2, undefined);
    assert.equal(saved.fillAnswers["n2#0"], undefined);
    assert.equal(saved.fillAnswers["n2#1"], undefined);
    assert.equal(saved.fillAnswers["n1#0"], "a");
    assert.equal(saved.fillAnswers["n3#0"], "z");
    assert.deepEqual(saved.shortSubmittedIds, ["n3"]);
    assert.equal(saved.cursor, 1);
    assert.equal(saved.roundSeed, 7);
  });

  it("sets savedNormalRound to null when its queue only contained the deleted question", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "saved-empty-bank",
      name: "暂存轮次清空测试",
      questions: [
        { id: "a1", type: "single", stem: "题1", options: ["A. 1", "B. 2"], answer: "A" },
        { id: "a2", type: "single", stem: "题2", options: ["A. 1", "B. 2"], answer: "B" }
      ]
    });
    saveQuizSessionSnapshot(root, {
      bankId: "saved-empty-bank",
      questionIds: ["a1", "a2"],
      optionKeys: { a1: ["A", "B"], a2: ["A", "B"] },
      answers: {},
      fillAnswers: {},
      outcomes: {},
      cursor: 1,
      seed: 1,
      mode: "ordered",
      updatedAt: "",
      wrongOnly: true,
      touchedIds: ["a2"],
      savedNormalRound: {
        bankId: "saved-empty-bank",
        queue: ["a2"],
        optionKeys: { a2: ["A", "B"] },
        cursor: 0,
        answers: { a2: ["B"] },
        fillAnswers: { "a2#0": "x" },
        outcomes: {},
        shortSubmittedIds: ["a2"],
        roundSeed: 3
      }
    });

    deleteQuizQuestion(root, { bankId: "saved-empty-bank", questionId: "a2" });
    const snap = getQuizSessionSnapshot(root, "saved-empty-bank")!;
    assert.deepEqual(snap.questionIds, ["a1"]);
    assert.deepEqual(snap.touchedIds, []);
    assert.equal(snap.savedNormalRound, null);
  });

  it("rejects missing asset paths and oversized base64 data URLs in materializeQuizImages", () => {
    const root = makeRoot();
    const missingRel = `assets/img-guard-bank/${"c".repeat(24)}.png`;
    const res = importQuizBank(root, {
      id: "img-guard-bank",
      name: "图片校验测试",
      questions: [
        { id: "g1", type: "single", stem: "缺图题", options: ["A. 1", "B. 2"], answer: "A", images: [missingRel] }
      ]
    });
    assert.equal(res.imported, 1);
    assert.deepEqual(getQuizBankDetail(root, "img-guard-bank")!.questions[0].images, []);
    assert.ok(res.issues.some((i) => i.message.includes(`图片文件缺失：${missingRel}`)));

    // 磁盘上真实存在的规范资源名照常保留
    const assetDir = path.join(getQuizDir(root), "assets", "img-guard-bank");
    const existingRel = `assets/img-guard-bank/${"b".repeat(24)}.png`;
    fs.mkdirSync(assetDir, { recursive: true });
    fs.writeFileSync(path.join(assetDir, `${"b".repeat(24)}.png`), TINY_PNG);
    const keepIssues: string[] = [];
    assert.deepEqual(materializeQuizImages(root, "img-guard-bank", [existingRel], keepIssues), [existingRel]);
    assert.equal(keepIssues.length, 0);

    // 超过 20 MB 的 base64 data URL 必须在解码前被拒绝，避免无谓的大内存分配
    const oversizedB64 = "A".repeat(Math.ceil((20 * 1024 * 1024 * 4) / 3) + 64);
    const bigIssues: string[] = [];
    const big = materializeQuizImages(root, "img-guard-bank", [`data:image/png;base64,${oversizedB64}`], bigIssues);
    assert.deepEqual(big, []);
    assert.equal(bigIssues.length, 1);
    assert.ok(bigIssues[0].includes("图片无法读取或被拒绝"));
  });
});

describe("quiz ops: submitQuizExam atomic batch submit", () => {
  it("grades a mixed batch in one call and persists progress, wrong book, favorites and pendingAnswer", () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "exam-bank",
      name: "模拟考试批量交卷测试",
      allowMissingAnswer: true,
      questions: [
        { id: "s1", type: "single", stem: "单选题", options: ["A. 甲", "B. 乙"], answer: "A" },
        { id: "m1", type: "multiple", stem: "多选题", options: ["A. 甲", "B. 乙", "C. 丙"], answer: ["A", "C"] },
        { id: "f1", type: "fill", fillBlanks: 2, stem: "填空题", answer: ["x", "y"] },
        { id: "j1", type: "judge", stem: "判断题", answer: "T" },
        { id: "p1", type: "single", stem: "待补答案题", options: ["A. 1", "B. 2"] }
      ]
    });
    // 预置收藏，并先把判断题做错进错题本
    toggleQuizFavorite(root, { bankId: "exam-bank", questionId: "s1", favorite: true });
    submitQuizAnswer(root, { bankId: "exam-bank", questionId: "j1", response: "F" });
    assert.deepEqual(getQuizProgressSummary(root, "exam-bank")!.wrongQuestionIds, ["j1"]);

    const res = submitQuizExam(root, {
      bankId: "exam-bank",
      items: [
        { questionId: "s1", response: ["A"] },
        { questionId: "m1", response: ["A", "B"] },
        { questionId: "f1", response: ["x", "y"] },
        { questionId: "j1", response: "T" },
        { questionId: "p1", response: ["A"] }
      ]
    });
    assert.equal(res.outcomes.s1.correct, true);
    assert.equal(res.outcomes.m1.correct, false);
    assert.equal(res.outcomes.f1.correct, true);
    assert.equal(res.outcomes.j1.correct, true);
    assert.equal(res.outcomes.p1.pendingAnswer, true);
    assert.equal(res.outcomes.p1.correct, false);
    assert.deepEqual(res.missing, []);

    const summary = getQuizProgressSummary(root, "exam-bank")!;
    assert.equal(summary.answered, 4);
    assert.equal(summary.correct, 3);
    assert.equal(summary.records.s1.favorite, true);
    assert.equal(summary.records.s1.attempts, 1);
    assert.equal(summary.records.s1.correctCount, 1);
    assert.equal(summary.records.m1.inWrongBook, true);
    assert.equal(summary.records.m1.correctCount, 0);
    assert.equal(summary.records.j1.attempts, 2);
    assert.equal(summary.records.j1.correctCount, 1);
    assert.equal(summary.records.j1.inWrongBook, true);
    assert.equal(summary.records.p1.lastCorrect, null);
    assert.equal(summary.records.p1.attempts, 0);
    assert.deepEqual(summary.wrongQuestionIds, ["m1", "j1"]);

    // 核对 progress.json 落盘字段
    const persisted = JSON.parse(
      fs.readFileSync(path.join(getQuizDir(root), "progress.json"), "utf8")
    ) as {
      banks: Record<
        string,
        Record<string, { inWrongBook?: boolean; correctCount?: number; favorite?: boolean; lastCorrect?: boolean | null }>
      >;
    };
    const p = persisted.banks["exam-bank"];
    assert.equal(p.s1.favorite, true);
    assert.equal(p.m1.inWrongBook, true);
    assert.equal(p.m1.correctCount, 0);
    assert.equal(p.j1.correctCount, 1);
    assert.equal(p.j1.inWrongBook, true);
    assert.equal(p.p1.inWrongBook, undefined);
    assert.equal(p.p1.lastCorrect, null);

    // 未知题目 ID 记入 missing 并跳过判分，不影响有效题目
    const withGhost = submitQuizExam(root, {
      bankId: "exam-bank",
      items: [
        { questionId: "ghost-q", response: ["A"] },
        { questionId: "s1", response: ["A"] }
      ]
    });
    assert.deepEqual(withGhost.missing, ["ghost-q"]);
    assert.deepEqual(Object.keys(withGhost.outcomes), ["s1"]);
    assert.equal(withGhost.outcomes.s1.correct, true);
  });
});
