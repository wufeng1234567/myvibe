// 夹具能力验证器：用项目真实解析管线逐条跑夹具，产出机器可读 JSON + 人读 Markdown 报告。
// 运行：node verify.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractFileText,
  buildVaultRichPreview,
  scanSensitivePatterns
} from "file:///D:/myvibe/packages/core/dist/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = path.dirname(HERE);
const manifest = JSON.parse(fs.readFileSync(path.join(BASE, "manifest.json"), "utf8"));

function kb(n) { return +(n / 1024).toFixed(1); }

function previewInfo(pv, exText) {
  if (!pv) return "";
  if (pv.kind === "word_html") {
    const h = pv.html || "";
    return "html=" + h.length + (/\<script|onerror\s*=|javascript:/i.test(h) ? " ⚠含脚本" : "");
  }
  if (pv.kind === "html") {
    const h = pv.html || "";
    return "html=" + h.length + (/\<script|onerror\s*=|javascript:/i.test(h) ? " ⚠原样含脚本" : "");
  }
  if (pv.kind === "markdown" || pv.kind === "code") return "text=" + (pv.text || "").length;
  if (pv.kind === "spreadsheet") {
    const s = pv.sheets || [];
    const rows = s.length ? s[0].rows.length : 0;
    return "sheets=" + s.length + " firstRows=" + rows + (pv.text ? " text=" + pv.text.length : "");
  }
  if (pv.kind === "archive") return "entries=" + (pv.archiveEntries ? pv.archiveEntries.length : 0) + " total=" + (pv.totalArchiveEntries ?? "");
  if (pv.kind === "pdf") return "pdf(需前端渲染)";
  if (pv.kind === "image") return "image";
  return "";
}

const results = [];
for (const item of manifest.items) {
  const abs = path.join(BASE, item.relPath);
  const row = {
    id: item.id, group: item.group, ext: item.ext,
    relPath: item.relPath, priority: item.priority,
    expectKind: item.expectKind, expectStatus: item.expectStatus,
    purpose: item.purpose
  };
  try {
    const st = fs.statSync(abs);
    row.sizeKB = kb(st.size);
  } catch (e) {
    row.sizeKB = null; row.missing = true;
  }
  const t0 = Date.now();
  try {
    const ex = await extractFileText(abs);
    const pv = await buildVaultRichPreview(abs);
    row.previewKind = pv ? pv.kind : null;
    row.indexStatus = ex.indexStatus;
    row.chunkCount = ex.chunks.length;
    row.textLen = ex.fullText.length;
    row.previewInfo = previewInfo(pv, ex.fullText);
    row.kindOK = item.expectKind ? (pv && pv.kind === item.expectKind) : null;
    row.statusOK = item.expectStatus ? (ex.indexStatus === item.expectStatus) : null;
    // 安全夹具：检查抽取文本是否残留脚本/密钥
    if (item.group === "security") {
      row.textHasScript = /<script|onerror\s*=|javascript:/i.test(ex.fullText);
      if (/fake-secret/.test(item.id)) {
        try {
          const hits = scanSensitivePatterns(ex.fullText);
          row.secretHits = Array.isArray(hits) ? hits.length : (hits && hits.length) || 0;
        } catch (e) { row.secretHits = "ERR:" + String(e.message || e); }
      }
    }
    row.ms = Date.now() - t0;
  } catch (e) {
    row.error = String((e && e.message) || e);
    row.ms = Date.now() - t0;
  }
  results.push(row);
}

// 缺失源文件合成用例（不占夹具，验证 missing_source 分支）
let missingCase = null;
try {
  const r = await extractFileText(path.join(BASE, "samples", "naming", "_不存在的文件_.txt"));
  missingCase = { status: r.indexStatus, expect: "missing_source", ok: r.indexStatus === "missing_source" };
} catch (e) { missingCase = { error: String(e.message || e) }; }

// 汇总
const total = results.length;
const byGroup = {};
for (const r of results) {
  byGroup[r.group] = byGroup[r.group] || { n: 0, kindOK: 0, kindChecked: 0, statusOK: 0, statusChecked: 0, errors: 0 };
  const g = byGroup[r.group]; g.n++;
  if (r.error) g.errors++;
  if (r.kindOK !== null && r.kindOK !== undefined) { g.kindChecked++; if (r.kindOK) g.kindOK++; }
  if (r.statusOK !== null && r.statusOK !== undefined) { g.statusChecked++; if (r.statusOK) g.statusOK++; }
}
const kindDiffs = results.filter(r => r.kindOK === false);
const statusDiffs = results.filter(r => r.statusOK === false);
const errors = results.filter(r => r.error);
const warnings = results.filter(r => r.previewInfo && r.previewInfo.indexOf("⚠") >= 0);

const outJson = {
  generatedAt: new Date().toISOString(),
  pipeline: "@myvibe/core extractFileText + buildVaultRichPreview",
  total,
  byGroup, kindDiffs, statusDiffs, errors, securityWarnings: warnings, missingCase,
  results
};
fs.writeFileSync(path.join(BASE, "test-report.json"), JSON.stringify(outJson, null, 2), "utf8");

// Markdown 报告
const L = [];
L.push("# MyVibe 夹具能力验证报告\n");
L.push("> 生成时间：" + outJson.generatedAt);
L.push("> 管线：`@myvibe/core` 的 `extractFileText` + `buildVaultRichPreview`（项目真实代码）\n");
L.push("## 一、总览\n");
L.push("| 指标 | 值 |");
L.push("|---|---|");
L.push("| 夹具总数 | " + total + " |");
L.push("| 分组数 | " + Object.keys(byGroup).length + " |");
L.push("| 预览 kind 符合预期 | " + results.filter(r => r.kindOK === true).length + " / " + results.filter(r => r.kindOK !== null && r.kindOK !== undefined).length + " |");
L.push("| 文本状态符合预期 | " + results.filter(r => r.statusOK === true).length + " / " + results.filter(r => r.statusOK !== null && r.statusOK !== undefined).length + " |");
L.push("| 解析异常 error | " + errors.length + " |");
L.push("| 预览安全告警 | " + warnings.length + " |");
L.push("| missing_source 分支 | " + (missingCase ? (missingCase.ok ? "✅ 正确" : JSON.stringify(missingCase)) : "未测") + " |\n");

L.push("## 二、分组统计\n");
L.push("| 分组 | 数量 | kind 符合 | 状态符合 | error |");
L.push("|---|---|---|---|---|");
for (const g of Object.keys(byGroup)) {
  const v = byGroup[g];
  L.push("| " + g + " | " + v.n + " | " + v.kindOK + "/" + v.kindChecked + " | " + v.statusOK + "/" + v.statusChecked + " | " + v.errors + " |");
}
L.push("");

L.push("## 三、逐条明细\n");
L.push("| # | 夹具 | 组 | 大小KB | kind(实际) | 期望kind | kind✓ | 状态(实际) | 期望状态 | 状态✓ | chunks | textLen | 预览信息 |");
L.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|");
results.forEach((r, i) => {
  const kk = r.kindOK === null || r.kindOK === undefined ? "-" : (r.kindOK ? "✅" : "❌");
  const sk = r.statusOK === null || r.statusOK === undefined ? "-" : (r.statusOK ? "✅" : "❌");
  L.push("| " + (i + 1) + " | " + r.id + " | " + r.group + " | " + (r.sizeKB ?? "缺失") + " | " + (r.previewKind ?? (r.error ? "ERR" : "-")) + " | " + (r.expectKind || "-") + " | " + kk + " | " + (r.indexStatus || "-") + " | " + (r.expectStatus || "-") + " | " + sk + " | " + (r.chunkCount ?? "-") + " | " + (r.textLen ?? "-") + " | " + (r.previewInfo || r.error || "") + " |");
});
L.push("");

L.push("## 四、能力发现（需要关注）\n");
L.push("### 4.1 预览 kind 与预期不一致\n");
if (kindDiffs.length === 0) L.push("无。\n");
else { kindDiffs.forEach(r => L.push("- `" + r.id + "`：" + r.purpose + " → 实际 `" + r.previewKind + "`，期望 `" + r.expectKind + "`")); L.push(""); }

L.push("### 4.2 文本状态与预期不一致\n");
if (statusDiffs.length === 0) L.push("无。\n");
else { statusDiffs.forEach(r => L.push("- `" + r.id + "`：实际 `" + r.indexStatus + "`，期望 `" + r.expectStatus + "`（" + r.purpose + "）")); L.push(""); }

L.push("### 4.3 解析异常（error）\n");
if (errors.length === 0) L.push("无。\n");
else { errors.forEach(r => L.push("- `" + r.id + "`：`" + r.error + "`")); L.push(""); }

L.push("### 4.4 预览安全告警\n");
if (warnings.length === 0) L.push("无。\n");
else { warnings.forEach(r => L.push("- `" + r.id + "`：" + r.previewInfo)); L.push(""); }

L.push("### 4.5 安全扫描（密钥/脚本）\n");
const secRows = results.filter(r => r.group === "security");
secRows.forEach(r => {
  L.push("- `" + r.id + "`：抽取文本残留脚本=" + (r.textHasScript ? "⚠是" : "否") +
    (r.secretHits !== undefined ? "，密钥命中=" + r.secretHits : "") + "；预览=" + (r.previewInfo || "-"));
});
L.push("");

fs.writeFileSync(path.join(BASE, "test-report.md"), L.join("\n"), "utf8");

console.log("===== SUMMARY =====");
console.log("total", total, "| kindOK", results.filter(r => r.kindOK === true).length + "/" + results.filter(r => r.kindOK !== null && r.kindOK !== undefined).length,
  "| statusOK", results.filter(r => r.statusOK === true).length + "/" + results.filter(r => r.statusOK !== null && r.statusOK !== undefined).length,
  "| errors", errors.length, "| secWarn", warnings.length);
console.log("missing_case", JSON.stringify(missingCase));
console.log("report ->", path.join(BASE, "test-report.md"));
