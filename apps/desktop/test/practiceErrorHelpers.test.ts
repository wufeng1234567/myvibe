import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PracticeDiagnostic, PracticeJudgeResult, PracticeScratchpadResult } from "@myvibe/core";
import {
  clampJudgeDrawerHeight,
  clampScratchpadOutputWidth,
  formatAllJudgeErrors,
  formatAllScratchpadErrors,
  formatDiagnosticLine
} from "../src/renderer/src/components/practice/practiceErrorHelpers.js";

function sourceLabel(d: PracticeDiagnostic): string {
  if (d.source === "sandbox" || d.code === -9003) return "沙箱";
  if (d.source === "forbid_any") return "禁 any";
  return d.code > 0 ? `TS${d.code}` : "TS";
}

describe("practiceErrorHelpers", () => {
  it("formats single diagnostic lines consistently", () => {
    const line = formatDiagnosticLine(
      { line: 38, column: 11, code: 2322, severity: "error", message: "Type 'unknown' is not assignable to type 'number'.", source: "typescript" },
      "TS2322"
    );
    assert.equal(line, "[L38:11] [TS2322] Type 'unknown' is not assignable to type 'number'.");
  });

  it("aggregates all judge errors without leaking hidden case inputs", () => {
    const passed: PracticeJudgeResult = {
      problemId: "p1",
      status: "passed",
      passed: true,
      passedCount: 2,
      totalCount: 2,
      durationMs: 120,
      judgedAt: "2026-12-13T00:00:00.000Z",
      diagnostics: [],
      caseResults: [
        { caseId: "c1", name: "用例1", hidden: false, passed: true, durationMs: 10 },
        { caseId: "h1", name: "隐藏", hidden: true, passed: true, durationMs: 10 }
      ],
      stdout: "",
      stderr: ""
    };
    assert.equal(formatAllJudgeErrors(passed, sourceLabel), "");

    const failed: PracticeJudgeResult = {
      problemId: "p1",
      status: "compile_error",
      passed: false,
      passedCount: 0,
      totalCount: 2,
      durationMs: 250,
      judgedAt: "2026-12-13T00:00:00.000Z",
      diagnostics: [
        { line: 12, column: 5, code: 2322, severity: "error", message: "Type 'string' is not assignable to type 'number'.", source: "typescript" },
        { line: 15, column: 9, code: -9001, severity: "error", message: "禁止使用 any", source: "forbid_any" }
      ],
      caseResults: [
        { caseId: "c1", name: "基础用例", hidden: false, passed: false, durationMs: 5, expected: 42, actual: 0, errorMessage: "结果不符" },
        { caseId: "h1", name: "secret-case-name", hidden: true, passed: false, durationMs: 5, expected: "SECRET", actual: "X", errorMessage: "输出值不符" }
      ],
      errorMessage: "编译失败",
      stdout: "",
      stderr: "ReferenceError: boom"
    };

    const txt = formatAllJudgeErrors(failed, sourceLabel);
    assert.ok(txt.includes("[L12:5] [TS2322] Type 'string' is not assignable to type 'number'."));
    assert.ok(txt.includes("[L15:9] [禁 any] 禁止使用 any"));
    assert.ok(txt.includes("[基础用例] 期望: 42 | 实际: 0 | 错误: 结果不符"));
    assert.ok(txt.includes("[隐藏边界用例] 输出值不符"));
    assert.ok(!txt.includes("SECRET"));
    assert.ok(!txt.includes("secret-case-name"));
    assert.ok(txt.includes("[stderr]\nReferenceError: boom"));
  });

  it("aggregates scratchpad diagnostics and stderr cleanly", () => {
    const res: PracticeScratchpadResult = {
      ok: false,
      status: "compile_error",
      language: "ts",
      durationMs: 30,
      executedAt: "2026-12-13T00:00:00.000Z",
      diagnostics: [{ line: 2, column: 7, code: 2304, severity: "error", message: "Cannot find name 'foo'.", source: "typescript" }],
      stdout: "",
      stderr: "Syntax hint",
      errorMessage: "ignored when diagnostics present"
    };
    const txt = formatAllScratchpadErrors(res, sourceLabel);
    assert.equal(txt, "[L2:7] [TS2304] Cannot find name 'foo'.\nSyntax hint");
  });

  it("clamps judge drawer height and scratchpad output width within safe editor bounds", () => {
    // 向上拖拽 deltaY = -120 增大高度
    assert.equal(clampJudgeDrawerHeight(200, -120, 600), 320);
    // 极限向上拖拽受 minEditorHeight=140 限制，最大 600 - 140 = 460
    assert.equal(clampJudgeDrawerHeight(200, -500, 600), 460);
    // 极限向下拖拽受 minHeight=110 限制
    assert.equal(clampJudgeDrawerHeight(200, 300, 600), 110);

    // 向左拖拽 deltaX = -100 增大输出栏宽度
    assert.equal(clampScratchpadOutputWidth(320, -100, 1000), 420);
    // 极限向左拖拽受 minEditorWidth=260 限制，最大 1000 - 260 = 740
    assert.equal(clampScratchpadOutputWidth(320, -900, 1000), 740);
    // 极限向右拖拽受 minWidth=220 限制
    assert.equal(clampScratchpadOutputWidth(320, 400, 1000), 220);
  });
});
