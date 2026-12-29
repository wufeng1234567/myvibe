/**
 * 「古法编程」(`practice`) 隔离子进程判题 Worker：
 * - 零 `@myvibe/core` 运行时与数据库依赖，仅经 Node IPC 接收单次判题载荷并保证单次结构化回包后安全退出
 * - 启动即劫持绑定原始 IPC/退出句柄并冻结 `process.send`/`process.disconnect`，防止用户代码伪造判题回包
 * - Gate 1 委托 `judgeCompile.ts`，Gate 2 将 `function_cases`/`evalCode` 与 `node_script` 均隔离于 `--disallow-code-generation-from-strings` 子进程执行
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  type PracticeCaseResult,
  type PracticeDiagnostic,
  type PracticeJudgeResult,
  type PracticeJudgeStatus,
  type PracticeProblem,
  type PracticeScratchpadLanguage,
  type PracticeScratchpadResolvedLanguage,
  type PracticeScratchpadResult,
  type PracticeScratchpadStatus,
  type PracticeTestCase
} from "../schemas/practice.js";
import { runGate1 } from "./judgeCompile.js";
import { runFunctionCasesInChild } from "./judgeFunctionRunner.js";
import { runScratchpadGate1 } from "./judgeScratchpad.js";
import {
  MAX_CASE_STREAM_BYTES,
  MAX_TOTAL_STREAM_BYTES,
  PROCESS_BUILTIN_PROPS,
  appendUtf8Capped,
  formatErr,
  formatValuePreview,
  killScriptChildTree,
  redactHiddenErrorMessage,
  type CaseExecOutcome
} from "./judgeStream.js";

/** Worker IPC 单次判题请求载荷 */
export interface JudgeWorkerRequest {
  problem: PracticeProblem;
  code: string;
  strictTypeCheck: boolean;
  timeoutMs: number;
  visibleOnly?: boolean;
}

/** Worker IPC 自由练手台运行载荷 */
export interface JudgeWorkerScratchpadRequest {
  kind: "scratchpad";
  language: PracticeScratchpadLanguage;
  code: string;
  strictTypeCheck: boolean;
  timeoutMs: number;
}

export type JudgeWorkerMessage =
  | (JudgeWorkerRequest & { kind?: "judge" })
  | JudgeWorkerScratchpadRequest;

const DEFAULT_TIMEOUT_MS = 5000;
const MAX_SCRIPT_CAPTURE_BYTES = 64 * 1024;

// 启动即捕获原始 IPC 与退出句柄，随后立即锁定公开属性防止用户代码伪造成功消息
const rawProcessExit = process.exit.bind(process);
const rawProcessSend = typeof process.send === "function" ? process.send.bind(process) : null;
const rawProcessDisconnect = typeof process.disconnect === "function" ? process.disconnect.bind(process) : null;

function neutralizeProcessIpc(): void {
  try {
    Object.defineProperty(process, "send", { value: () => false, writable: false, configurable: false });
    Object.defineProperty(process, "disconnect", { value: () => {}, writable: false, configurable: false });
  } catch { /* ignore */ }
}
neutralizeProcessIpc();

/** 剥离底层原生模块加载入口，阻止 Worker 进程内残留底层模块句柄 */
function neutralizeProcessBuiltins(): void {
  for (const prop of PROCESS_BUILTIN_PROPS) {
    if (prop in process) {
      try {
        Object.defineProperty(process, prop, { value: undefined, writable: false, configurable: false });
      } catch { /* ignore */ }
    }
  }
}

const normalizeNewlines = (text: string): string => text.replace(/\r\n/g, "\n");

function resolveTimeoutMs(...candidates: Array<number | undefined>): number {
  for (const raw of candidates) {
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return Math.max(100, Math.min(30_000, Math.round(raw)));
    }
  }
  return DEFAULT_TIMEOUT_MS;
}

function buildScriptRunnerSource(mjsPath: string, caseIdx: number): string {
  const propsJson = JSON.stringify([...PROCESS_BUILTIN_PROPS]);
  const importTarget = JSON.stringify(`./${path.basename(mjsPath)}?c=${caseIdx}`);
  return [
    `for (const prop of ${propsJson}) {`,
    `  if (prop in process) {`,
    `    try { Object.defineProperty(process, prop, { value: undefined, writable: false, configurable: false }); } catch {}`,
    `  }`,
    `}`,
    `await import(${importTarget});`,
    ""
  ].join("\n");
}

interface ScriptExecRawOutcome {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  spawnError?: string;
  stdout: string;
  stderr: string;
}

async function execNodeScriptInChild(
  mjsPath: string, caseIdx: number, stdin: string, remainingMs: number
): Promise<ScriptExecRawOutcome> {
  const tempRunDir = path.dirname(mjsPath);
  const wrapperPath = path.join(tempRunDir, `_runner_${caseIdx}.mjs`);
  fs.writeFileSync(wrapperPath, buildScriptRunnerSource(mjsPath, caseIdx), "utf8");

  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--disallow-code-generation-from-strings", wrapperPath], {
      cwd: tempRunDir, env: process.env, stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true, shell: false, detached: false
    });
    const outDecoder = new StringDecoder("utf8");
    const errDecoder = new StringDecoder("utf8");
    let out = "";
    let errBuf = "";
    let timedOut = false;
    let done = false;

    const finish = (extra: { exitCode: number | null; signal: NodeJS.Signals | null; spawnError?: string }): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { fs.rmSync(wrapperPath, { force: true }); } catch { /* ignore */ }
      out = appendUtf8Capped(out, outDecoder.end(), MAX_SCRIPT_CAPTURE_BYTES);
      errBuf = appendUtf8Capped(errBuf, errDecoder.end(), MAX_SCRIPT_CAPTURE_BYTES);
      resolve({ ...extra, timedOut, stdout: out, stderr: errBuf });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      void killScriptChildTree(child).finally(() => {
        finish({ exitCode: null, signal: null });
      });
    }, remainingMs);

    child.stdout?.on("data", (c: Buffer) => { out = appendUtf8Capped(out, outDecoder.write(c), MAX_SCRIPT_CAPTURE_BYTES); });
    child.stderr?.on("data", (c: Buffer) => { errBuf = appendUtf8Capped(errBuf, errDecoder.write(c), MAX_SCRIPT_CAPTURE_BYTES); });
    child.on("error", (err) => {
      if (timedOut) return;
      finish({ exitCode: null, signal: null, spawnError: formatErr(err) });
    });
    child.on("close", (code, signal) => {
      if (timedOut) return;
      finish({ exitCode: code, signal });
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(stdin);
  });
}

async function runNodeScriptCase(
  mjsPath: string, caseIdx: number, tc: PracticeTestCase, remainingMs: number
): Promise<CaseExecOutcome> {
  const execRes = await execNodeScriptInChild(mjsPath, caseIdx, tc.stdin ?? "", remainingMs);
  const cappedOut = appendUtf8Capped("", execRes.stdout, MAX_CASE_STREAM_BYTES);
  const cappedErr = appendUtf8Capped("", execRes.stderr, MAX_CASE_STREAM_BYTES);
  const withStreams = (res: CaseExecOutcome): CaseExecOutcome => ({ ...res, stdout: cappedOut, stderr: cappedErr });

  if (execRes.timedOut) {
    return withStreams({ passed: false, failureKind: "timeout", errorMessage: `脚本执行超时（超过 ${remainingMs}ms）。` });
  }
  if (execRes.spawnError) {
    return withStreams({ passed: false, failureKind: "runtime_error", errorMessage: execRes.spawnError });
  }
  if (execRes.exitCode !== 0 || execRes.signal !== null) {
    return withStreams({
      passed: false,
      failureKind: "runtime_error",
      errorMessage: (execRes.stderr.trim() || `脚本异常退出（code=${String(execRes.exitCode)}, signal=${String(execRes.signal)}）`).slice(0, 400)
    });
  }
  if (tc.expected !== undefined) {
    try {
      const actualVal: unknown = JSON.parse(execRes.stdout);
      const passed = isDeepStrictEqual(actualVal, tc.expected);
      return withStreams({
        passed,
        ...(!passed ? { failureKind: "wrong_answer" as const } : {}),
        actualPreview: formatValuePreview(actualVal),
        expectedPreview: formatValuePreview(tc.expected)
      });
    } catch (err) {
      return withStreams({
        passed: false,
        failureKind: "wrong_answer",
        actualPreview: formatValuePreview(execRes.stdout.trim()),
        expectedPreview: formatValuePreview(tc.expected),
        errorMessage: `标准输出 JSON 解析失败：${formatErr(err)}`
      });
    }
  }
  const actualTrim = normalizeNewlines(execRes.stdout).trim();
  const expectedTrim = normalizeNewlines(tc.expectedStdout ?? "").trim();
  const passed = actualTrim === expectedTrim;
  return withStreams({
    passed,
    ...(!passed ? { failureKind: "wrong_answer" as const } : {}),
    actualPreview: formatValuePreview(actualTrim),
    expectedPreview: formatValuePreview(expectedTrim)
  });
}

let activeAbortSink: ((msg: string) => void) | null = null;
let settled = false;

function sendResultAndExit(result: PracticeJudgeResult | PracticeScratchpadResult): void {
  if (settled) return;
  settled = true;
  if (rawProcessSend) {
    const fallback = setTimeout(() => rawProcessExit(0), 200);
    fallback.unref?.();
    try {
      rawProcessSend(result, () => {
        clearTimeout(fallback);
        try { rawProcessDisconnect?.(); } catch { /* ignore */ }
        rawProcessExit(0);
      });
    } catch {
      clearTimeout(fallback);
      rawProcessExit(0);
    }
    return;
  }
  rawProcessExit(0);
}

const makeFatalErrorResult = (msg: string): PracticeJudgeResult => ({
  problemId: "unknown", status: "runtime_error", passed: false, passedCount: 0, totalCount: 0,
  durationMs: 0, diagnostics: [], caseResults: [], stdout: "", stderr: "", errorMessage: msg, judgedAt: new Date().toISOString()
});

process.on("uncaughtException", (err) => {
  const m = `未捕获异常：${formatErr(err)}`;
  if (activeAbortSink) activeAbortSink(m);
  else sendResultAndExit(makeFatalErrorResult(m));
});
process.on("unhandledRejection", (reason) => {
  const m = `未处理 Promise 拒绝：${formatErr(reason)}`;
  if (activeAbortSink) activeAbortSink(m);
  else sendResultAndExit(makeFatalErrorResult(m));
});

async function handleJudgeMessage(msg: JudgeWorkerRequest): Promise<void> {
  const startedAt = Date.now();
  const { problem, code, strictTypeCheck, visibleOnly } = msg;
  const timeoutMs = resolveTimeoutMs(msg.timeoutMs, problem.timeoutMs, DEFAULT_TIMEOUT_MS);
  const visibleCases = problem.testCases.filter((c) => !c.hidden);
  const cases = visibleOnly && visibleCases.length > 0 ? visibleCases : problem.testCases;
  let caseResults: PracticeCaseResult[] = [];
  let totalStdout = "";
  let totalStderr = "";

  const buildResult = (
    status: PracticeJudgeStatus, diagnostics: PracticeDiagnostic[], forbidAnyViolations: PracticeDiagnostic[], errorMessage?: string
  ): PracticeJudgeResult => ({
    problemId: problem.id, status, passed: status === "passed", passedCount: caseResults.filter((c) => c.passed).length, totalCount: cases.length,
    durationMs: Math.max(0, Date.now() - startedAt), diagnostics, ...(forbidAnyViolations.length > 0 ? { forbidAnyViolations } : {}),
    caseResults, stdout: totalStdout, stderr: totalStderr, ...(errorMessage ? { errorMessage } : {}), judgedAt: new Date().toISOString()
  });

  const gate1 = runGate1(problem, code, strictTypeCheck);
  const firstCompileErr = gate1.diagnostics.find((d) => d.severity === "error");
  if (firstCompileErr) { sendResultAndExit(buildResult("compile_error", gate1.diagnostics, gate1.forbidAnyViolations, firstCompileErr.message)); return; }

  const mjsPath = path.join(process.cwd(), "solution.mjs");
  if (!gate1.emitToDisk(mjsPath) || !fs.existsSync(mjsPath)) {
    sendResultAndExit(buildResult("compile_error", gate1.diagnostics, gate1.forbidAnyViolations, "TypeScript 编译产物生成失败。"));
    return;
  }

  // Gate 1 完成后封锁 Worker 底层能力，并将全部用户代码委托到受限子进程执行
  neutralizeProcessBuiltins();
  activeAbortSink = (reason) => {
    activeAbortSink = null;
    sendResultAndExit(buildResult("runtime_error", gate1.diagnostics, gate1.forbidAnyViolations, reason));
  };

  try {
    let hasTimeout = false;
    let hasRuntimeErr = false;
    let firstFailMsg: string | undefined;

    if (problem.judgeMode === "function_cases") {
      const fnRes = await runFunctionCasesInChild({ mjsPath, entryExport: problem.entryExport, cases, timeoutMs });
      caseResults = fnRes.caseResults;
      totalStdout = fnRes.stdout;
      totalStderr = fnRes.stderr;
      hasTimeout = fnRes.hasTimeout;
      hasRuntimeErr = fnRes.hasRuntimeErr;
      firstFailMsg = fnRes.firstFailMsg;
    } else {
      const deadlineAt = Date.now() + timeoutMs;
      const indexed = cases.map((tc, origIdx) => ({ tc, origIdx }));
      const executionOrder = [...indexed.filter((x) => x.tc.hidden !== true), ...indexed.filter((x) => x.tc.hidden === true)];
      const slots: Array<PracticeCaseResult | undefined> = new Array(cases.length);

      for (const { tc, origIdx } of executionOrder) {
        const rem = deadlineAt - Date.now();
        const isHidden = tc.hidden === true;
        if (rem <= 0) {
          hasTimeout = true;
          firstFailMsg ??= isHidden ? redactHiddenErrorMessage("timeout") : `判题总耗时超过限制（${timeoutMs}ms）。`;
          break;
        }
        if (tc.evalCode) {
          const singleRes = await runFunctionCasesInChild({
            mjsPath, entryExport: problem.entryExport, cases: [tc], timeoutMs: rem, runnerFileName: `_fn_runner_${origIdx}.mjs`
          });
          if (singleRes.caseResults[0]) slots[origIdx] = singleRes.caseResults[0];
          if (!isHidden) {
            totalStdout = appendUtf8Capped(totalStdout, singleRes.stdout, MAX_TOTAL_STREAM_BYTES);
            totalStderr = appendUtf8Capped(totalStderr, singleRes.stderr, MAX_TOTAL_STREAM_BYTES);
          }
          if (singleRes.hasTimeout) hasTimeout = true;
          if (singleRes.hasRuntimeErr) hasRuntimeErr = true;
          firstFailMsg ??= singleRes.firstFailMsg;
          if (hasTimeout) break;
          continue;
        }

        const caseStart = Date.now();
        const outcome = await runNodeScriptCase(mjsPath, origIdx, tc, rem);
        if (settled) return;
        const curStdout = outcome.stdout ?? "";
        const curStderr = outcome.stderr ?? "";
        if (!isHidden) {
          totalStdout = appendUtf8Capped(totalStdout, curStdout, MAX_TOTAL_STREAM_BYTES);
          totalStderr = appendUtf8Capped(totalStderr, curStderr, MAX_TOTAL_STREAM_BYTES);
        }
        let safeErr: string | undefined;
        if (!outcome.passed) {
          if (outcome.failureKind === "timeout") hasTimeout = true;
          else if (outcome.failureKind === "runtime_error") hasRuntimeErr = true;
          safeErr = isHidden ? redactHiddenErrorMessage(outcome.failureKind) : outcome.errorMessage;
          firstFailMsg ??= safeErr;
        }
        slots[origIdx] = {
          caseId: tc.id, name: tc.name, passed: outcome.passed, hidden: isHidden,
          durationMs: Math.max(0, Date.now() - caseStart),
          ...(!isHidden && outcome.actualPreview !== undefined ? { actual: outcome.actualPreview } : {}),
          ...(!isHidden && outcome.expectedPreview !== undefined ? { expected: outcome.expectedPreview } : {}),
          ...(!isHidden && curStdout ? { stdout: curStdout } : {}),
          ...(!isHidden && curStderr ? { stderr: curStderr } : {}),
          ...(safeErr ? { errorMessage: safeErr } : {}),
          ...(!isHidden && tc.explanation ? { explanation: tc.explanation } : {})
        };
        if (hasTimeout) break;
      }
      // 前序用例超时提前退出时补齐未执行槽位，保证 caseResults.length 恒等于用例总数
      for (const { tc, origIdx } of indexed) {
        if (slots[origIdx]) continue;
        const isHidden = tc.hidden === true;
        slots[origIdx] = {
          caseId: tc.id,
          name: tc.name,
          passed: false,
          hidden: isHidden,
          durationMs: 0,
          errorMessage: isHidden ? redactHiddenErrorMessage("timeout") : "因前序用例超时未执行"
        };
      }
      caseResults = slots.filter((c): c is PracticeCaseResult => c !== undefined);
    }

    if (settled) return;
    const allPassed = !hasTimeout && !hasRuntimeErr && caseResults.length === cases.length && caseResults.every((c) => c.passed);
    const status: PracticeJudgeStatus = allPassed ? "passed" : hasTimeout ? "timeout" : hasRuntimeErr ? "runtime_error" : "wrong_answer";
    sendResultAndExit(buildResult(status, gate1.diagnostics, gate1.forbidAnyViolations, allPassed ? undefined : firstFailMsg));
  } catch (err) {
    if (!settled) sendResultAndExit(buildResult("runtime_error", gate1.diagnostics, gate1.forbidAnyViolations, formatErr(err)));
  } finally {
    activeAbortSink = null;
  }
}

function sanitizeScratchpadStderr(
  stderr: string, mjsPath: string, language: PracticeScratchpadResolvedLanguage
): string {
  if (!stderr) return "";
  const label = `scratchpad.${language}`;
  const tempDir = path.dirname(mjsPath);
  const fileHref = pathToFileURL(mjsPath).href;
  const dirHref = pathToFileURL(tempDir).href;
  const cleaned = stderr
    .split(`${fileHref}?c=0`).join(label)
    .split(fileHref).join(label)
    .split(mjsPath).join(label)
    .split(mjsPath.replace(/\\/g, "/")).join(label)
    .split(dirHref).join("<sandbox>")
    .split(tempDir).join("<sandbox>")
    .split(tempDir.replace(/\\/g, "/")).join("<sandbox>");
  return cleaned.replace(/^.*_runner_\d+\.mjs.*(?:\r?\n)?/gm, "").trimEnd();
}

async function handleScratchpadMessage(msg: JudgeWorkerScratchpadRequest): Promise<void> {
  const startedAt = Date.now();
  const timeoutMs = resolveTimeoutMs(msg.timeoutMs, DEFAULT_TIMEOUT_MS);
  const gate1 = runScratchpadGate1(msg.code, msg.language, msg.strictTypeCheck);
  const resolvedLang = gate1.resolvedLanguage;

  const buildResult = (
    status: PracticeScratchpadStatus,
    diagnostics: PracticeDiagnostic[],
    stdout: string,
    stderr: string,
    errorMessage?: string
  ): PracticeScratchpadResult => ({
    language: resolvedLang,
    status,
    ok: status === "ok",
    durationMs: Math.max(0, Date.now() - startedAt),
    diagnostics,
    stdout,
    stderr,
    ...(errorMessage ? { errorMessage } : {}),
    executedAt: new Date().toISOString()
  });

  const firstCompileErr = gate1.diagnostics.find((d) => d.severity === "error");
  if (firstCompileErr) {
    sendResultAndExit(buildResult("compile_error", gate1.diagnostics, "", "", firstCompileErr.message));
    return;
  }

  const mjsPath = path.join(process.cwd(), "solution.mjs");
  if (!gate1.emitToDisk(mjsPath) || !fs.existsSync(mjsPath)) {
    sendResultAndExit(buildResult("compile_error", gate1.diagnostics, "", "", "代码编译产物生成失败。"));
    return;
  }

  neutralizeProcessBuiltins();
  activeAbortSink = (reason) => {
    activeAbortSink = null;
    sendResultAndExit(buildResult("runtime_error", gate1.diagnostics, "", "", reason));
  };

  try {
    const execRes = await execNodeScriptInChild(mjsPath, 0, "", timeoutMs);
    if (settled) return;
    const stdout = appendUtf8Capped("", execRes.stdout, MAX_TOTAL_STREAM_BYTES);
    const stderr = appendUtf8Capped("", sanitizeScratchpadStderr(execRes.stderr, mjsPath, resolvedLang), MAX_TOTAL_STREAM_BYTES);
    if (execRes.timedOut) {
      sendResultAndExit(buildResult("timeout", gate1.diagnostics, stdout, stderr, `运行超时（超过 ${timeoutMs}ms）。`));
      return;
    }
    if (execRes.spawnError || execRes.exitCode !== 0 || execRes.signal !== null) {
      const errMsg = execRes.spawnError
        || (stderr.trim() || `脚本异常退出（code=${String(execRes.exitCode)}, signal=${String(execRes.signal)}）`).slice(0, 400);
      sendResultAndExit(buildResult("runtime_error", gate1.diagnostics, stdout, stderr, errMsg));
      return;
    }
    sendResultAndExit(buildResult("ok", gate1.diagnostics, stdout, stderr));
  } catch (err) {
    if (!settled) sendResultAndExit(buildResult("runtime_error", gate1.diagnostics, "", "", formatErr(err)));
  } finally {
    activeAbortSink = null;
  }
}

let receivedMessage = false;
process.once("message", (msg: JudgeWorkerMessage) => {
  receivedMessage = true;
  if (msg && msg.kind === "scratchpad") {
    void handleScratchpadMessage(msg);
    return;
  }
  void handleJudgeMessage(msg);
});
process.once("disconnect", () => {
  if (!receivedMessage && !settled) rawProcessExit(0);
});
