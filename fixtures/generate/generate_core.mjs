// 用项目自带生成器 @myvibe/core 生成「中文文本 PDF / 多页 PDF / .xls / .rar」
// 目的：dogfooding 项目自身多格式生成能力，并得到体积很小的中文文本层 PDF。
import { generateFormattedFile } from "file:///D:/myvibe/packages/core/dist/index.js";

const OUT = "D:/myvibe/fixtures/samples";

async function run(payload) {
  const r = await generateFormattedFile(payload);
  console.log("OK", r.format, (r.sizeBytes / 1024).toFixed(1) + "KB", r.outputPath);
}

// 1) 中文普通文本 PDF（3 段）
await run({
  outputPath: OUT + "/documents/doc-normal-text.pdf",
  format: "pdf",
  title: "普通文本 PDF 样本（中文）",
  subtitle: "验证 unpdf 中文按页抽取与 pdf 预览分支",
  sections: [
    { heading: "第一节 背景", body: "拾叶是纯本地双核工作台，支持文件台与代码轮子。本段用于验证中文文本能否被完整抽取。" },
    { heading: "第二节 内容", body: "这一页包含多段可检索的中文正文，用于验证分页切片 locator=Page N 与 FTS5 关键词命中。" },
    { heading: "第三节 结尾", body: "全文应能被检索到关键词：拾叶、文件台、检索、本地。" }
  ]
});

// 2) 50 段多页 PDF（中文）
const sections = [];
for (let i = 0; i < 50; i++) {
  sections.push({ heading: "第 " + (i + 1) + " 节", body: "这是性能测试 PDF 的第 " + (i + 1) + " 段正文，用于验证多页渲染与按页切片数量。填充文字用于撑开页面。" });
}
await run({
  outputPath: OUT + "/perf/perf-multipage.pdf",
  format: "pdf",
  title: "50 段多页性能 PDF",
  subtitle: "验证多页抽取与渲染性能",
  sections
});

// 3) 旧版 .xls（BIFF8）
await run({
  outputPath: OUT + "/documents/doc-sheet-legacy.xls",
  format: "xls",
  title: "旧版 Excel 表",
  sheets: [
    { name: "旧版表", headers: ["项目", "数值", "备注"], rows: [["甲", 10, "xls 测试"], ["乙", 20, "BIFF8"], ["丙", 30, "旧格式"]] }
  ]
});

// 4) RAR 压缩包（RAR5 store）
await run({
  outputPath: OUT + "/archives/archive-sample.rar",
  format: "rar",
  title: "RAR 测试包",
  entries: [
    { path: "inside/readme.txt", content: "RAR 内部文本" },
    { path: "inside/data.md", content: "# RAR 内 Markdown" }
  ]
});

console.log("DONE");
