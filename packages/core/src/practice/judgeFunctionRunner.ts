/**
 * 「古法编程」(`practice`) `function_cases` 与 `evalCode` 隔离子进程执行器：
 * - 以 `--disallow-code-generation-from-strings` 启动独立 `_fn_runner.mjs` 进程运行用户导出函数与 `evalCode` 断言
 * - 非 `evalCode` 用例输入/预期仅经 IPC `{ type: "run", cases }` 传递不落盘；`evalCode` 在用户模块导入前静态编译
 * - 在用户模块加载前固化核心全局原语引用，强制先跑可见用例再跑隐藏用例，阻断全局污染与隐藏输入泄露
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { pathToFileURL } from "node:url";
import type { PracticeCaseResult, PracticeTestCase } from "../schemas/practice.js";
import {
  MAX_CASE_STREAM_BYTES,
  MAX_TOTAL_STREAM_BYTES,
  MAX_VALUE_PREVIEW_LEN,
  PROCESS_BUILTIN_PROPS,
  appendUtf8Capped,
  formatErr,
  killScriptChildTree,
  redactHiddenErrorMessage,
  type CaseExecOutcome
} from "./judgeStream.js";

const MAX_RUNNER_STDERR_BYTES = 8 * 1024;

/** 隔离子进程函数判题调用参数 */
export interface RunFunctionCasesOptions {
  mjsPath: string;
  entryExport?: string;
  cases: readonly PracticeTestCase[];
  timeoutMs: number;
  runnerFileName?: string;
}

/** 隔离子进程函数判题汇总结果 */
export interface RunFunctionCasesResult {
  caseResults: PracticeCaseResult[];
  stdout: string;
  stderr: string;
  hasTimeout: boolean;
  hasRuntimeErr: boolean;
  firstFailMsg?: string;
}

interface RunnerCasePayload {
  origIdx: number;
  exportName: string;
  args: unknown[];
  expected: unknown;
  hasExpected: boolean;
  hidden: boolean;
  hasEvalCode: boolean;
}

type RunnerIpcMsg =
  | { type: "case_start"; origIdx: number }
  | { type: "case_done"; origIdx: number; durationMs: number; outcome: CaseExecOutcome }
  | { type: "budget_exhausted"; origIdx: number }
  | { type: "done" }
  | { type: "fatal"; origIdx: number | null; hidden: boolean; errorMessage: string };

function buildFunctionRunnerSource(mjsPath: string, cases: readonly PracticeTestCase[]): string {
  const importTarget = JSON.stringify(pathToFileURL(mjsPath).href);
  const propsJson = JSON.stringify([...PROCESS_BUILTIN_PROPS]);
  const evalBlocks: string[] = [];
  for (const [origIdx, tc] of cases.entries()) {
    if (!tc.evalCode) continue;
    evalBlocks.push(
      `async function __eval_case_${origIdx}(sol, assert) { ${tc.evalCode}\n}`,
      `__evalCases[${origIdx}] = __eval_case_${origIdx};`
    );
  }
  return [
    `import assert from "node:assert/strict";`,
    `import { unlinkSync as __fsUnlinkSync } from "node:fs";`,
    `import { StringDecoder } from "node:string_decoder";`,
    `import { fileURLToPath as __urlFileURLToPath } from "node:url";`,
    `import { inspect, isDeepStrictEqual } from "node:util";`,
    `const __unlinkSync = __fsUnlinkSync;`,
    `const __selfRunnerPath = __urlFileURLToPath(import.meta.url);`,
    `try { __unlinkSync(__selfRunnerPath); } catch {}`,
    `try { if (Array.isArray(process.argv) && process.argv.length > 1) process.argv[1] = "solution.mjs"; } catch {}`,
    `const __Promise = Promise; const __PromiseProto = __Promise.prototype; const __ObjectProto = Object.prototype;`,
    `const __FnCall = Function.prototype.call;`,
    `const __PromiseThen = __FnCall.bind(__PromiseProto.then);`,
    `const __FuncApply = __FnCall.bind(Function.prototype.apply);`,
    `const __GetProto = Object.getPrototypeOf; const __HasOwn = Object.hasOwn; const __Create = Object.create; const __DefineProp = Object.defineProperty;`,
    `const __IsProtoOf = __FnCall.bind(__ObjectProto.isPrototypeOf);`,
    `const __StrLower = __FnCall.bind(String.prototype.toLowerCase); const __StrSlice = __FnCall.bind(String.prototype.slice);`,
    `const __BufSubarray = __FnCall.bind(Buffer.prototype.subarray); const __BufToString = __FnCall.bind(Buffer.prototype.toString);`,
    `const __DecWrite = __FnCall.bind(StringDecoder.prototype.write); const __DecEnd = __FnCall.bind(StringDecoder.prototype.end);`,
    `const __TimeoutSet = new WeakSet(); const __wsAdd = WeakSet.prototype.add.bind(__TimeoutSet); const __wsHas = WeakSet.prototype.has.bind(__TimeoutSet);`,
    `const __setTimeout = setTimeout; const __clearTimeout = clearTimeout; const __DateNow = Date.now; const __MathMax = Math.max;`,
    `const __BufferFrom = Buffer.from.bind(Buffer); const __BufferByteLength = Buffer.byteLength.bind(Buffer); const __BufferIsEncoding = Buffer.isEncoding.bind(Buffer);`,
    `const __ObjectIs = Object.is; const __ObjectFreeze = Object.freeze; const __JSONStringify = JSON.stringify;`,
    `const __structuredClone = structuredClone; const __String = String; const __Error = Error;`,
    `const __AssertionError = assert.AssertionError; const __AssertionErrorProto = __AssertionError.prototype;`,
    `const __rawExit = process.exit.bind(process);`,
    `const __rawSend = typeof process.send === "function" ? process.send.bind(process) : null;`,
    `const __rawDisconnect = typeof process.disconnect === "function" ? process.disconnect.bind(process) : null;`,
    `try {`,
    `  __DefineProp(process, "send", { value: () => false, writable: false, configurable: false });`,
    `  __DefineProp(process, "disconnect", { value: () => undefined, writable: false, configurable: false });`,
    `  __DefineProp(process, "exit", { value: () => { throw new __Error("沙箱禁止在函数判题中调用 process.exit"); }, writable: false, configurable: false });`,
    `  __DefineProp(__PromiseProto, "constructor", { value: __Promise, writable: false, configurable: false });`,
    `} catch {}`,
    `for (const prop of ${propsJson}) {`,
    `  if (prop in process) { try { __DefineProp(process, prop, { value: undefined, writable: false, configurable: false }); } catch {} }`,
    `}`,
    `const MAX_CASE_BYTES = ${MAX_CASE_STREAM_BYTES}; const MAX_PREVIEW_LEN = ${MAX_VALUE_PREVIEW_LEN};`,
    `function sliceUtf8(buf, max) { if (max <= 0) return ""; if (buf.length <= max) return __BufToString(buf, "utf8"); let e = max; while (e > 0 && ((buf[e] ?? 0) & 0xc0) === 0x80) e -= 1; return e > 0 ? __BufToString(__BufSubarray(buf, 0, e), "utf8") : ""; }`,
    `function capUtf8(cur, chunk, max) { if (!chunk) return cur; const used = __BufferByteLength(cur, "utf8"); if (used >= max) return cur; const rem = max - used; const buf = __BufferFrom(chunk, "utf8"); return buf.length <= rem ? cur + chunk : cur + sliceUtf8(buf, rem) + "\\n...[truncated]"; }`,
    `function formatErr(err) {`,
    `  try {`,
    `    if (typeof err === "object" && err !== null) {`,
    `      const m = err.message; if (typeof m === "string" && m.length > 0) return m;`,
    `      const n = err.name; if (typeof n === "string" && n.length > 0) return n;`,
    `    }`,
    `    return __String(err);`,
    `  } catch { try { return inspect(err); } catch { return "UnknownError"; } }`,
    `}`,
    `function formatPreview(v) {`,
    `  try {`,
    `    const s = v === undefined ? "undefined" : typeof v === "string" ? __JSONStringify(v) : (typeof v === "number" || typeof v === "boolean" || v === null) ? (__ObjectIs(v, -0) ? "-0" : __String(v)) : inspect(v, { depth: 4, maxArrayLength: 20, maxStringLength: 160, breakLength: Infinity, compact: true });`,
    `    return s.length > MAX_PREVIEW_LEN ? __StrSlice(s, 0, MAX_PREVIEW_LEN - 3) + "..." : s;`,
    `  } catch { return "[unprintable]"; }`,
    `}`,
    `function createIsolatedAssert() {`,
    `  const __assertOk = assert.ok.bind(assert);`,
    `  const fn = (v, m) => { __assertOk(v, m); };`,
    `  for (const k of ["ok","equal","notEqual","strictEqual","notStrictEqual","deepEqual","notDeepEqual","deepStrictEqual","notDeepStrictEqual","throws","doesNotThrow","rejects","doesNotReject","match","doesNotMatch","ifError","fail"]) {`,
    `    if (typeof assert[k] === "function") fn[k] = assert[k].bind(assert);`,
    `  }`,
    `  fn.AssertionError = __AssertionError; return __ObjectFreeze(fn);`,
    `}`,
    `const __isolatedAssert = createIsolatedAssert();`,
    `class CaseTimeoutError extends __Error { constructor(ms) { super(\`用例执行超时（超过 \${ms}ms）。\`); this.name = "CaseTimeoutError"; } }`,
    `function raceDeadline(p, ms) {`,
    `  return new __Promise((resolve, reject) => {`,
    `    let settled = false;`,
    `    const t = __setTimeout(() => { if (settled) return; settled = true; const err = new CaseTimeoutError(ms); __wsAdd(err); reject(err); }, ms);`,
    `    const onOk = (val) => { if (settled) return; settled = true; __clearTimeout(t); resolve(val); };`,
    `    const onErr = (err) => { if (settled) return; settled = true; __clearTimeout(t); reject(err); };`,
    `    if (p !== null && (typeof p === "object" || typeof p === "function")) {`,
    `      try {`,
    `        if (__GetProto(p) === __PromiseProto && !__HasOwn(p, "then")) { __PromiseThen(p, onOk, onErr); return; }`,
    `        const thenFn = p.then;`,
    `        if (typeof thenFn === "function" && !(__HasOwn(__ObjectProto, "then") && thenFn === __ObjectProto.then)) { __FuncApply(thenFn, p, [onOk, onErr]); return; }`,
    `      } catch (err) { onErr(err); return; }`,
    `    }`,
    `    onOk(p);`,
    `  });`,
    `}`,
    `let curStdout = ""; let curStderr = ""; let outDec = new StringDecoder("utf8"); let errDec = new StringDecoder("utf8");`,
    `const hookWrite = (getDec, onText) => (chunk, encOrCb, cb) => {`,
    `  const enc = typeof encOrCb === "string" && __BufferIsEncoding(encOrCb) ? encOrCb : "utf8";`,
    `  let text;`,
    `  if (typeof chunk === "string") text = chunk;`,
    `  else { const lowEnc = __StrLower(enc); const buf = __BufferFrom(chunk); text = (lowEnc === "utf8" || lowEnc === "utf-8") ? __DecWrite(getDec(), buf) : __BufToString(buf, enc); }`,
    `  onText(text); const fn = typeof encOrCb === "function" ? encOrCb : cb; if (typeof fn === "function") fn(); return true;`,
    `};`,
    `process.stdout.write = hookWrite(() => outDec, (s) => { curStdout = capUtf8(curStdout, s, MAX_CASE_BYTES); });`,
    `process.stderr.write = hookWrite(() => errDec, (s) => { curStderr = capUtf8(curStderr, s, MAX_CASE_BYTES); });`,
    `const __evalCases = __Create(null);`,
    ...evalBlocks,
    `let runnerDone = false; let receivedMsg = false; let activeOrigIdx = null; let activeHidden = false;`,
    `const finishAndExit = (payload, code = 0) => {`,
    `  if (runnerDone) return; runnerDone = true;`,
    `  if (__rawSend) {`,
    `    const fb = __setTimeout(() => __rawExit(code), 200); fb.unref?.();`,
    `    try { __rawSend(payload, () => { __clearTimeout(fb); try { __rawDisconnect?.(); } catch {} __rawExit(code); }); } catch { __clearTimeout(fb); __rawExit(code); }`,
    `    return;`,
    `  }`,
    `  __rawExit(code);`,
    `};`,
    `process.on("uncaughtException", (err) => { finishAndExit({ type: "fatal", origIdx: activeOrigIdx, hidden: activeHidden, errorMessage: \`未捕获异常：\${formatErr(err)}\` }, 0); });`,
    `process.on("unhandledRejection", (reason) => { finishAndExit({ type: "fatal", origIdx: activeOrigIdx, hidden: activeHidden, errorMessage: \`未处理 Promise 拒绝：\${formatErr(reason)}\` }, 0); });`,
    `process.once("disconnect", () => { if (!receivedMsg && !runnerDone) __rawExit(0); });`,
    `process.once("message", (msg) => {`,
    `  receivedMsg = true;`,
    `  if (!msg || msg.type !== "run") { finishAndExit({ type: "fatal", origIdx: null, hidden: false, errorMessage: "无效函数判题载荷。" }, 1); return; }`,
    `  const deadlineAt = __DateNow() + msg.timeoutMs; const casesList = msg.cases; let loadedMod = null; let modPromise = null;`,
    `  const step = (idx) => {`,
    `    if (runnerDone) return;`,
    `    if (idx >= casesList.length) { finishAndExit({ type: "done" }, 0); return; }`,
    `    const c = casesList[idx]; const rem = deadlineAt - __DateNow();`,
    `    if (rem <= 0) { __rawSend?.({ type: "budget_exhausted", origIdx: c.origIdx }); finishAndExit({ type: "done" }, 0); return; }`,
    `    activeOrigIdx = c.origIdx; activeHidden = c.hidden === true;`,
    `    curStdout = ""; curStderr = ""; outDec = new StringDecoder("utf8"); errDec = new StringDecoder("utf8");`,
    `    __rawSend?.({ type: "case_start", origIdx: c.origIdx });`,
    `    const caseStart = __DateNow();`,
    `    const finalizeCase = (rawOut) => {`,
    `      activeHidden = false; if (runnerDone) return;`,
    `      try { curStdout = capUtf8(curStdout, __DecEnd(outDec), MAX_CASE_BYTES); } catch {}`,
    `      try { curStderr = capUtf8(curStderr, __DecEnd(errDec), MAX_CASE_BYTES); } catch {}`,
    `      const sendOut = __Create(null); sendOut.passed = Boolean(rawOut.passed);`,
    `      if (__HasOwn(rawOut, "failureKind") && rawOut.failureKind) sendOut.failureKind = rawOut.failureKind;`,
    `      if (__HasOwn(rawOut, "errorMessage") && rawOut.errorMessage !== undefined) sendOut.errorMessage = rawOut.errorMessage;`,
    `      if (!c.hidden) {`,
    `        if (__HasOwn(rawOut, "actualPreview")) sendOut.actualPreview = rawOut.actualPreview;`,
    `        if (__HasOwn(rawOut, "expectedPreview")) sendOut.expectedPreview = rawOut.expectedPreview;`,
    `        sendOut.stdout = curStdout; sendOut.stderr = curStderr;`,
    `      }`,
    `      __rawSend?.({ type: "case_done", origIdx: c.origIdx, durationMs: __MathMax(0, __DateNow() - caseStart), outcome: sendOut });`,
    `      if (sendOut.failureKind === "timeout") { finishAndExit({ type: "done" }, 0); return; }`,
    `      step(idx + 1);`,
    `    };`,
    `    const handleCaseError = (err) => {`,
    `      const out = __Create(null); out.passed = false;`,
    `      try {`,
    `        if (typeof err === "object" && err !== null && __wsHas(err)) { out.failureKind = "timeout"; out.errorMessage = formatErr(err); }`,
    `        else if (typeof err === "object" && err !== null && (__GetProto(err) === __AssertionErrorProto || __IsProtoOf(__AssertionErrorProto, err))) {`,
    `          out.failureKind = "wrong_answer"; out.errorMessage = formatErr(err);`,
    `          try { out.actualPreview = formatPreview(err.actual); } catch { out.actualPreview = "[unprintable]"; }`,
    `          try { out.expectedPreview = formatPreview(err.expected); } catch { out.expectedPreview = "[unprintable]"; }`,
    `        } else { out.failureKind = "runtime_error"; out.errorMessage = formatErr(err); }`,
    `      } catch { out.failureKind = "runtime_error"; out.errorMessage = "UnknownError"; }`,
    `      finalizeCase(out);`,
    `    };`,
    `    const runWithMod = (mod) => {`,
    `      loadedMod = mod; const execRem = __MathMax(1, deadlineAt - __DateNow()); let execPromise;`,
    `      try {`,
    `        if (c.hasEvalCode) {`,
    `          const evalFn = __evalCases[c.origIdx];`,
    `          if (typeof evalFn !== "function") throw new __Error("缺失已编译的 evalCode 评测函数。");`,
    `          execPromise = raceDeadline(evalFn(mod, __isolatedAssert), execRem);`,
    `        } else {`,
    `          const fn = c.exportName ? mod[c.exportName] : undefined;`,
    `          if (typeof fn !== "function") throw new __Error(\`未找到导出函数 "\${c.exportName}"（当前类型：\${typeof fn}）。\`);`,
    `          execPromise = raceDeadline(__FuncApply(fn, undefined, __structuredClone(c.args)), execRem);`,
    `        }`,
    `      } catch (err) { handleCaseError(err); return; }`,
    `      __PromiseThen(execPromise, (actualVal) => {`,
    `        const out = __Create(null);`,
    `        try {`,
    `          if (c.hasEvalCode && !c.hasExpected) out.passed = true;`,
    `          else {`,
    `            const passed = isDeepStrictEqual(actualVal, c.expected); out.passed = passed;`,
    `            if (!passed) out.failureKind = "wrong_answer";`,
    `            out.actualPreview = formatPreview(actualVal); out.expectedPreview = formatPreview(c.expected);`,
    `          }`,
    `        } catch (err) { handleCaseError(err); return; }`,
    `        finalizeCase(out);`,
    `      }, handleCaseError);`,
    `    };`,
    `    if (loadedMod) { runWithMod(loadedMod); return; }`,
    `    try { modPromise ??= import(${importTarget}); } catch (err) { handleCaseError(err); return; }`,
    `    __PromiseThen(raceDeadline(modPromise, rem), runWithMod, handleCaseError);`,
    `  };`,
    `  step(0);`,
    `});`,
    ""
  ].join("\n");
}

function sanitizeRunnerStderr(text: string, tempRunDir: string, runnerFile: string): string {
  const forwardDir = tempRunDir.replace(/\\/g, "/");
  const backDir = tempRunDir.replace(/\//g, "\\");
  const dirUrl = pathToFileURL(tempRunDir).href.replace(/\/$/, "");
  let cleaned = text.replaceAll(dirUrl, "<sandbox>");
  cleaned = cleaned.replaceAll(backDir, "<sandbox>");
  cleaned = cleaned.replaceAll(forwardDir, "<sandbox>");
  if (runnerFile) cleaned = cleaned.replaceAll(runnerFile, "<runner>");
  return cleaned.trim();
}

/** 在禁用动态代码生成（`--disallow-code-generation-from-strings`）的隔离子进程中运行 `function_cases` 与 `evalCode` 用例 */
export async function runFunctionCasesInChild(options: RunFunctionCasesOptions): Promise<RunFunctionCasesResult> {
  const { mjsPath, cases, timeoutMs } = options;
  if (cases.length === 0) return { caseResults: [], stdout: "", stderr: "", hasTimeout: false, hasRuntimeErr: false };
  const exportName = options.entryExport?.trim() ?? "";
  const tempRunDir = path.dirname(mjsPath);
  const runnerFile = options.runnerFileName ?? "_fn_runner.mjs";
  const fnRunnerPath = path.join(tempRunDir, runnerFile);
  fs.writeFileSync(fnRunnerPath, buildFunctionRunnerSource(mjsPath, cases), "utf8");

  // 强制先跑可见用例再跑隐藏用例，防止用户模块级全局变量将隐藏输入泄露到可见 stdout
  const indexed = cases.map((tc, origIdx) => ({ tc, origIdx }));
  const executionOrder = [...indexed.filter((x) => x.tc.hidden !== true), ...indexed.filter((x) => x.tc.hidden === true)];
  const ipcCases: RunnerCasePayload[] = executionOrder.map(({ tc, origIdx }) => ({
    origIdx, exportName, args: tc.args ?? [], expected: tc.expected,
    hasExpected: tc.expected !== undefined, hidden: tc.hidden === true, hasEvalCode: Boolean(tc.evalCode)
  }));

  const caseResultsBySlot: Array<PracticeCaseResult | undefined> = new Array(cases.length);
  let totalStdout = ""; let totalStderr = "";
  let hasTimeout = false; let hasRuntimeErr = false; let firstFailMsg: string | undefined; let childClosed = false;

  const child = spawn(process.execPath, ["--disallow-code-generation-from-strings", fnRunnerPath], {
    cwd: tempRunDir, env: process.env, stdio: ["ignore", "pipe", "pipe", "ipc"],
    serialization: "advanced", windowsHide: true, shell: false, detached: false
  });
  child.stdout?.resume();

  try {
    await new Promise<void>((resolve) => {
      let done = false; let timedOut = false; let receivedDone = false; let receivedFatal = false;
      let activeOrigIdx: number | null = null; let activeStartAt = Date.now(); let enteredHiddenPhase = false;
      let childStderr = ""; const errDecoder = new StringDecoder("utf8");
      let postDoneKillTimer: NodeJS.Timeout | undefined;
      let errorKillTimer: NodeJS.Timeout | undefined;

      const finish = (): void => {
        if (done) return;
        done = true; clearTimeout(timer);
        if (postDoneKillTimer) clearTimeout(postDoneKillTimer);
        if (errorKillTimer) clearTimeout(errorKillTimer);
        resolve();
      };
      const scheduleDoneKill = (): void => {
        clearTimeout(timer);
        if (postDoneKillTimer) return;
        postDoneKillTimer = setTimeout(() => { void killScriptChildTree(child); finish(); }, 300);
      };
      const recordAbortCase = (origIdx: number | null | undefined, kind: "timeout" | "runtime_error", visibleMsg: string): void => {
        if (origIdx !== null && origIdx !== undefined && !caseResultsBySlot[origIdx]) {
          const tc = cases[origIdx];
          if (tc) {
            const isHidden = tc.hidden === true;
            const safeErr = isHidden ? redactHiddenErrorMessage(kind) : visibleMsg;
            firstFailMsg ??= safeErr;
            caseResultsBySlot[origIdx] = {
              caseId: tc.id, name: tc.name, passed: false, hidden: isHidden,
              durationMs: Math.max(0, Date.now() - activeStartAt), errorMessage: safeErr
            };
            return;
          }
        }
        firstFailMsg ??= visibleMsg;
      };

      const timer = setTimeout(() => {
        if (done || receivedDone || receivedFatal) return;
        timedOut = true;
        void killScriptChildTree(child).finally(() => {
          hasTimeout = true;
          const fallbackIdx = activeOrigIdx ?? executionOrder.find((item) => !caseResultsBySlot[item.origIdx])?.origIdx;
          recordAbortCase(fallbackIdx, "timeout", `用例执行超时（超过 ${timeoutMs}ms）。`);
          finish();
        });
      }, timeoutMs);

      child.stderr?.on("data", (c: Buffer) => {
        childStderr = appendUtf8Capped(childStderr, errDecoder.write(c), MAX_RUNNER_STDERR_BYTES);
      });
      child.on("message", (raw: unknown) => {
        if (done || timedOut || !raw || typeof raw !== "object") return;
        const msg = raw as RunnerIpcMsg;
        if (msg.type === "case_start") {
          activeOrigIdx = msg.origIdx;
          activeStartAt = Date.now();
          if (cases[msg.origIdx]?.hidden === true) enteredHiddenPhase = true;
          return;
        }
        if (msg.type === "case_done") {
          const tc = cases[msg.origIdx]; if (!tc) return;
          const isHidden = tc.hidden === true; const out = msg.outcome;
          if (!isHidden) {
            totalStdout = appendUtf8Capped(totalStdout, out.stdout ?? "", MAX_TOTAL_STREAM_BYTES);
            totalStderr = appendUtf8Capped(totalStderr, out.stderr ?? "", MAX_TOTAL_STREAM_BYTES);
          }
          let safeErr: string | undefined;
          if (!out.passed) {
            if (out.failureKind === "timeout") hasTimeout = true;
            else if (out.failureKind === "runtime_error") hasRuntimeErr = true;
            safeErr = isHidden ? redactHiddenErrorMessage(out.failureKind) : out.errorMessage;
            firstFailMsg ??= safeErr;
          }
          caseResultsBySlot[msg.origIdx] = {
            caseId: tc.id, name: tc.name, passed: out.passed, hidden: isHidden, durationMs: msg.durationMs,
            ...(!isHidden && out.actualPreview !== undefined ? { actual: out.actualPreview } : {}),
            ...(!isHidden && out.expectedPreview !== undefined ? { expected: out.expectedPreview } : {}),
            ...(!isHidden && out.stdout ? { stdout: out.stdout } : {}),
            ...(!isHidden && out.stderr ? { stderr: out.stderr } : {}),
            ...(safeErr ? { errorMessage: safeErr } : {}),
            ...(!isHidden && tc.explanation ? { explanation: tc.explanation } : {})
          };
          if (activeOrigIdx === msg.origIdx) activeOrigIdx = null;
          return;
        }
        if (msg.type === "budget_exhausted") {
          hasTimeout = true;
          const remainingItems = executionOrder.filter((item) => !caseResultsBySlot[item.origIdx]);
          if (remainingItems.length === 0) {
            firstFailMsg ??= cases[msg.origIdx]?.hidden ? redactHiddenErrorMessage("timeout") : `判题总耗时超过限制（${timeoutMs}ms）。`;
            return;
          }
          for (const item of remainingItems) {
            const tc = cases[item.origIdx];
            if (!tc) continue;
            const isHidden = tc.hidden === true;
            const safeErr = isHidden ? redactHiddenErrorMessage("timeout") : `判题总耗时超过限制（${timeoutMs}ms）。`;
            firstFailMsg ??= safeErr;
            caseResultsBySlot[item.origIdx] = {
              caseId: tc.id,
              name: tc.name,
              passed: false,
              hidden: isHidden,
              durationMs: 0,
              errorMessage: safeErr
            };
          }
          return;
        }
        if (msg.type === "fatal") {
          receivedFatal = true; hasRuntimeErr = true;
          const targetIdx = msg.origIdx ?? activeOrigIdx ?? executionOrder.find((item) => !caseResultsBySlot[item.origIdx])?.origIdx;
          const isHidden = msg.hidden || enteredHiddenPhase || (targetIdx !== undefined && cases[targetIdx]?.hidden === true);
          const detail = isHidden ? redactHiddenErrorMessage("runtime_error") : msg.errorMessage;
          recordAbortCase(targetIdx, "runtime_error", detail);
          scheduleDoneKill();
          return;
        }
        if (msg.type === "done") { receivedDone = true; scheduleDoneKill(); }
      });
      child.on("error", (err) => {
        if (typeof child.pid !== "number") {
          childClosed = true;
          if (timedOut || receivedDone || receivedFatal) return;
          hasRuntimeErr = true; firstFailMsg ??= formatErr(err); finish();
          return;
        }
        // 已成功 spawn 的子进程若在退出竞态期间触发异步 IPC EPIPE，等待 close 收集真实退出状态；若仍滞留则兜底强杀
        if (timedOut || receivedDone || receivedFatal || errorKillTimer) return;
        errorKillTimer = setTimeout(() => { if (!childClosed && !done) void killScriptChildTree(child); }, 200);
      });
      child.on("close", (code, signal) => {
        childClosed = true; childStderr = appendUtf8Capped(childStderr, errDecoder.end(), MAX_RUNNER_STDERR_BYTES);
        if (timedOut) return;
        if (receivedDone || receivedFatal) { finish(); return; }
        hasRuntimeErr = true;
        const targetIdx = activeOrigIdx ?? executionOrder.find((item) => !caseResultsBySlot[item.origIdx])?.origIdx;
        const targetIsHidden = enteredHiddenPhase || (targetIdx !== undefined && cases[targetIdx]?.hidden === true);
        const stderrMayLeakRunner =
          cases.some((c) => c.hidden === true) &&
          activeOrigIdx === null &&
          (childStderr.includes(runnerFile) || childStderr.includes("__eval_case_"));
        const cleanStderr = sanitizeRunnerStderr(childStderr, tempRunDir, runnerFile);
        const detail =
          targetIsHidden || stderrMayLeakRunner
            ? redactHiddenErrorMessage("runtime_error")
            : (cleanStderr || `函数判题子进程异常退出（code=${String(code)}, signal=${String(signal)}）。`).slice(0, 400);
        recordAbortCase(targetIdx, "runtime_error", detail);
        finish();
      });

      try {
        child.send({ type: "run", cases: ipcCases, timeoutMs });
      } catch (err) {
        hasRuntimeErr = true; firstFailMsg ??= formatErr(err);
        void killScriptChildTree(child).finally(() => finish());
      }
    });
  } finally {
    if (!childClosed) await killScriptChildTree(child);
    try { fs.rmSync(fnRunnerPath, { force: true }); } catch { /* ignore */ }
  }

  const caseResults = caseResultsBySlot.filter((item): item is PracticeCaseResult => item !== undefined);
  return { caseResults, stdout: totalStdout, stderr: totalStderr, hasTimeout, hasRuntimeErr, ...(firstFailMsg ? { firstFailMsg } : {}) };
}
