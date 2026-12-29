import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  exportQuizDocument,
  importQuizBank,
  listArchiveEntries,
  prepareQuizPaper
} from "../src/index.js";

const tempDirs: string[] = [];

function makeRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-quiz-doc-"));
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

describe("quiz Word/PDF multi-version exporter", () => {
  it("preserves shuffled question order and remaps answer letters to shuffled display letters", () => {
    const root = makeRoot();
    const imgPath = path.join(root, "fig.png");
    fs.writeFileSync(imgPath, TINY_PNG);

    importQuizBank(root, {
      id: "doc-bank",
      name: "导出顺序测试",
      questions: [
        {
          id: "q1",
          type: "single",
          stem: "第一题",
          options: ["A. 错选项", "B. 正确选项"],
          answer: "B",
          explanation: "B 才是对的",
          images: [imgPath]
        },
        {
          id: "q2",
          type: "multiple",
          stem: "第二题",
          options: ["A. 甲", "B. 乙", "C. 丙"],
          answer: "AC",
          explanation: "选甲和丙"
        }
      ]
    });

    const paper = prepareQuizPaper(root, {
      bankId: "doc-bank",
      format: "docx",
      variant: "with-answers",
      questionIds: ["q2", "q1"],
      optionKeys: {
        q1: ["B", "A"],
        q2: ["C", "B", "A"]
      }
    });

    assert.deepEqual(paper.items.map((it) => it.id), ["q2", "q1"]);
    // q2: C→A, B→B, A→C；原答案 A,C 映射后按字母排序应为 AC（A=丙, C=甲）
    assert.deepEqual(paper.items[0].options.map((o) => `${o.letter}.${o.text}`), ["A.丙", "B.乙", "C.甲"]);
    assert.equal(paper.items[0].answerLabel, "AC");
    // q1: B→A, A→B；原答案 B 映射后必须变成 A！
    assert.deepEqual(paper.items[1].options.map((o) => `${o.letter}.${o.text}`), ["A.正确选项", "B.错选项"]);
    assert.equal(paper.items[1].answerLabel, "A");
    assert.equal(paper.imageCount, 1);
  });

  it("generates valid DOCX with embedded PNG and respects blank vs with-answers versions", async () => {
    const root = makeRoot();
    const imgPath = path.join(root, "fig.png");
    fs.writeFileSync(imgPath, TINY_PNG);

    importQuizBank(root, {
      id: "docx-bank",
      name: "电路导出",
      questions: [
        {
          id: "q1",
          type: "single",
          stem: "求电阻 R",
          options: ["A. 10Ω", "B. 20Ω"],
          answer: "B",
          explanation: "欧姆定律推导得出答案 20Ω",
          images: [imgPath]
        }
      ]
    });

    const blankOut = await exportQuizDocument(root, { bankId: "docx-bank", format: "docx", variant: "blank" });
    assert.ok(blankOut.filename.endsWith("-试卷版.docx"));
    const docxFile = path.join(root, blankOut.filename);
    fs.writeFileSync(docxFile, blankOut.buffer);
    const blankEntries = listArchiveEntries(docxFile).entries;
    assert.ok(blankEntries.some((e) => e.path === "word/document.xml"));
    assert.ok(blankEntries.some((e) => e.path === "word/media/img1.png"));
    assert.ok(!blankOut.buffer.toString("utf8").includes("欧姆定律推导"));

    const ansOut = await exportQuizDocument(root, { bankId: "docx-bank", format: "docx", variant: "with-answers" });
    assert.ok(ansOut.filename.endsWith("-答案解析版.docx"));
    assert.ok(ansOut.buffer.length > blankOut.buffer.length);
  });

  it("generates valid PDF with embedded PNG for all three versions", async () => {
    const root = makeRoot();
    const imgPath = path.join(root, "fig.png");
    fs.writeFileSync(imgPath, TINY_PNG);

    importQuizBank(root, {
      id: "pdf-bank",
      name: "软测导出",
      questions: [
        {
          id: "q1",
          type: "single",
          stem: "边界值测试取哪些点？",
          options: ["A. 0,1,100,101", "B. 2,99"],
          answer: "A",
          explanation: "标准边界值包含边界及内外邻点",
          images: [imgPath]
        },
        {
          id: "q2",
          type: "short",
          tags: ["简答题"],
          stem: "简述黑盒测试。",
          answer: ["不看内部代码，基于需求设计用例"]
        }
      ]
    });

    for (const variant of ["blank", "answer-only", "with-answers"] as const) {
      const out = await exportQuizDocument(root, { bankId: "pdf-bank", format: "pdf", variant });
      assert.equal(out.buffer.subarray(0, 5).toString("ascii"), "%PDF-");
      assert.ok(out.buffer.length > 1000);
      assert.equal(out.questionCount, 2);
      assert.equal(out.imageCount, 1);
    }
  });

  it("splits multi-line short answers into separate DOCX paragraphs", async () => {
    const root = makeRoot();
    importQuizBank(root, {
      id: "multiline-bank",
      name: "多行主观题导出",
      questions: [
        {
          id: "s1",
          type: "short",
          tags: ["简答题"],
          stem: "简述等价类划分步骤。",
          answer: ["先划分有效等价类", "再划分无效等价类", "最后挑选代表性用例"],
          explanation: "按点给分"
        }
      ]
    });

    const out = await exportQuizDocument(root, { bankId: "multiline-bank", format: "docx", variant: "with-answers" });
    const xml = out.buffer.toString("utf8");
    const paragraphs = [...xml.matchAll(/<w:p>[\s\S]*?<\/w:p>/g)].map((m) =>
      [...m[0].matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((t) => t[1]).join("")
    );

    // 题干内联答案区与文末主观题参考答案区都必须逐行拆段
    assert.equal(paragraphs.filter((t) => t === "答案：先划分有效等价类").length, 1);
    assert.equal(paragraphs.filter((t) => t === "1. [简答题] 先划分有效等价类").length, 1);
    assert.equal(paragraphs.filter((t) => t === "再划分无效等价类").length, 2);
    assert.equal(paragraphs.filter((t) => t === "最后挑选代表性用例").length, 2);
    assert.ok(!paragraphs.some((t) => t.includes("先划分有效等价类") && t.includes("再划分无效等价类")));
  });
});
