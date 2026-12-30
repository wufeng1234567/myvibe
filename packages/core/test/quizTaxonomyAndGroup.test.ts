import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  buildQuizDocxBuffer,
  buildQuizRound,
  computeFilterableQuizTags,
  exportQuizBankJson,
  importQuizBank,
  isTypeOrSubtypeTag,
  normalizeQuizQuestionDraft,
  normalizeQuizQuestionType,
  prepareQuizPaper,
  resolveQuestionSubType,
  resolveQuestionTypeKind,
  resolveQuestionTypeLabel,
  type QuizQuestion
} from "../src/index.js";

const tempDirs: string[] = [];
function makeTempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-quiz-tax-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("quiz taxonomy closed set & filterable tags", () => {
  it("matches exact type/subtype tags without swallowing high-value exam tags", () => {
    for (const tag of ["单选题", "多选题", "判断题", "填空题", "选择题", "客观题", "主观题", "简答题", "编程题", "计算题", "设计题", "论述题", "案例分析"]) {
      assert.equal(isTypeOrSubtypeTag(tag), true, `expected ${tag} to be treated as type/subtype`);
    }
    for (const tag of ["高频题", "易错题", "真题", "母题", "练习题", "例题", "老师资料", "P0", "Spring MVC"]) {
      assert.equal(isTypeOrSubtypeTag(tag), false, `expected ${tag} to remain a valid topic tag`);
    }
  });

  it("resolves short subtypes consistently and ignores subtype tags on objective questions", () => {
    assert.equal(resolveQuestionSubType({ type: "short", tags: ["老师资料", "编程题"] }), "编程题");
    assert.equal(resolveQuestionTypeLabel({ type: "short", tags: ["老师资料", "编程题"] }), "编程题");
    assert.equal(resolveQuestionTypeKind({ type: "short", tags: ["编程题"] }), "code");
    assert.equal(resolveQuestionTypeLabel({ type: "short", tags: ["案例分析"] }), "案例分析");
    assert.equal(resolveQuestionTypeLabel({ type: "short", tags: ["老师资料"] }), "主观题");
    assert.equal(resolveQuestionSubType({ type: "single", tags: ["编程题"] }), null);
    assert.equal(resolveQuestionTypeLabel({ type: "single", tags: ["编程题"] }), "单选题");
  });

  it("strips redundant type/subtype tags and 100%-coverage bank tags from filter dropdown", () => {
    const bankA: Array<Pick<QuizQuestion, "tags">> = [
      { tags: ["老师资料", "单选题"] },
      { tags: ["老师资料", "多选题"] },
      { tags: ["老师资料", "简答题"] },
      { tags: ["老师资料", "编程题"] }
    ];
    assert.deepEqual(computeFilterableQuizTags(bankA), []);

    const bankB: Array<Pick<QuizQuestion, "tags">> = [
      { tags: ["单选题", "P0", "Spring MVC"] },
      { tags: ["判断题", "P1", "高频题"] },
      { tags: ["简答题", "P0", "练习"] }
    ];
    assert.deepEqual(computeFilterableQuizTags(bankB), ["P0", "P1", "Spring MVC", "高频题", "练习"].sort((a, b) => a.localeCompare(b, "zh-CN")));
  });
});

describe("quiz normalization & composite grouped questions", () => {
  it("normalizes programming, essay, and case-analysis Chinese types to short (never fill)", () => {
    assert.equal(normalizeQuizQuestionType("编程题"), "short");
    assert.equal(normalizeQuizQuestionType("代码题"), "short");
    assert.equal(normalizeQuizQuestionType("论述题"), "short");
    assert.equal(normalizeQuizQuestionType("案例分析"), "short");
    assert.equal(normalizeQuizQuestionType("翻译题"), "short");

    const draft = normalizeQuizQuestionDraft(
      {
        type: "编程题",
        stem: "编写一个 Servlet 过滤器。",
        answer: "实现 Filter 接口并重写 doFilter。",
        tags: ["编程题"],
        groupId: "case 01",
        groupTitle: "案例分析：过滤器链",
        groupContext: "给定一个 JavaWeb 登录拦截场景。"
      },
      0
    );
    assert.ok(draft.question);
    assert.equal(draft.question.type, "short");
    assert.equal(draft.question.groupId, "case-01");
    assert.equal(draft.question.groupTitle, "案例分析：过滤器链");
    assert.equal(draft.question.groupContext, "给定一个 JavaWeb 登录拦截场景。");

    const cnA = normalizeQuizQuestionDraft({ type: "short", stem: "材料 A1", answer: "a", groupId: "案例一" }, 1);
    const cnB = normalizeQuizQuestionDraft({ type: "short", stem: "材料 B1", answer: "b", groupId: "案例二" }, 2);
    assert.equal(cnA.question?.groupId, "案例一");
    assert.equal(cnB.question?.groupId, "案例二");
    assert.notEqual(cnA.question?.groupId, cnB.question?.groupId);
  });

  it("keeps grouped sub-questions adjacent and ordered during random shuffle", () => {
    const questions: QuizQuestion[] = [
      { id: "g1", type: "single", stem: "材料题 1", options: [{ key: "A", text: "a" }, { key: "B", text: "b" }], answer: ["A"], explanation: "", images: [], source: "", tags: [], groupId: "grp-1", groupTitle: "阅读材料", groupContext: "共享正文", order: 0 },
      { id: "u1", type: "judge", stem: "独立题 1", options: [{ key: "T", text: "对" }, { key: "F", text: "错" }], answer: ["T"], explanation: "", images: [], source: "", tags: [], order: 1 },
      { id: "g2", type: "short", stem: "材料题 2", options: [], answer: ["参考"], explanation: "", images: [], source: "", tags: ["编程题"], groupId: "grp-1", groupTitle: "阅读材料", groupContext: "共享正文", order: 2 },
      { id: "u2", type: "judge", stem: "独立题 2", options: [{ key: "T", text: "对" }, { key: "F", text: "错" }], answer: ["F"], explanation: "", images: [], source: "", tags: [], order: 3 }
    ];
    for (let seed = 1; seed <= 20; seed += 1) {
      const round = buildQuizRound("demo", questions, { mode: "random", seed });
      const idx1 = round.questionIds.indexOf("g1");
      const idx2 = round.questionIds.indexOf("g2");
      assert.equal(idx2, idx1 + 1, `seed=${seed} split group or reversed order: ${round.questionIds.join(",")}`);
    }
  });

  it("round-trips group fields through import, shareable JSON export, paper prep, and DOCX output", () => {
    const root = makeTempRoot();
    importQuizBank(root, {
      id: "group-demo",
      name: "组合题测试库",
      questions: [
        {
          id: "q-1",
          type: "single",
          stem: "（1）过滤器的核心方法是什么？",
          options: ["A. doFilter", "B. doGet"],
          answer: "A",
          groupId: "case-1",
          groupTitle: "综合题一",
          groupContext: "阅读下列 JavaWeb 请求链路材料后作答。",
          order: 0
        },
        {
          id: "q-2",
          type: "short",
          stem: "（2）请写出放行语句。",
          answer: "chain.doFilter(request, response);",
          tags: ["编程题"],
          groupId: "case-1",
          groupTitle: "综合题一",
          groupContext: "阅读下列 JavaWeb 请求链路材料后作答。",
          order: 1
        }
      ]
    });

    const exported = exportQuizBankJson(root, "group-demo");
    assert.equal(exported.data.questions[0].groupId, "case-1");
    assert.equal(exported.data.questions[1].groupTitle, "综合题一");
    assert.equal(exported.data.questions[1].groupContext, "阅读下列 JavaWeb 请求链路材料后作答。");

    const paper = prepareQuizPaper(root, {
      bankId: "group-demo",
      format: "docx",
      variant: "with-answers",
      questionIds: ["q-1", "q-2"]
    });
    assert.equal(paper.items[1].typeLabel, "编程题");
    assert.equal(paper.items[0].groupId, "case-1");
    assert.equal(paper.items[1].groupId, "case-1");

    const docx = buildQuizDocxBuffer(paper);
    assert.ok(docx.length > 500);
  });
});
