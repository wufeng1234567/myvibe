/**
 * 「古法编程」(`practice`) 隔离沙箱判题调度器：
 * - 创建临时沙箱工作目录并注入脱敏环境变量启动独立 `judgeWorker.js` 子进程
 * - 支持超时自动强杀进程树（Windows `taskkill /T /F` / POSIX `-pid` 进程组）、`closeAllDatabases` 自动清理与 Windows `EBUSY` 指数退避回收
 * - 区分 `dryRun`（仅运行可见用例且不写盘）与正式提交（运行全量用例并推进盲打进度状态机）
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { registerDbCloseCleanup } from "../db/database.js";
import {
  PracticeJudgeResultSchema,
  PracticeScratchpadResultSchema,
  PracticeScratchpadRunInputSchema,
  type PracticeJudgeResult,
  type PracticeProblem,
  type PracticeProgressRecord,
  type PracticeScratchpadResult,
  type PracticeScratchpadRunInput,
  type PracticeSubmission
} from "../schemas/index.js";
import { appendUtf8Capped } from "./judgeStream.js";
import type { JudgeWorkerMessage } from "./judgeWorker.js";
import { getPracticeProblem, getPracticeSettings, recordPracticeSubmission } from "./practiceStore.js";

const DEFAULT_TIMEOUT_MS = 5000;
const COMPILE_OVERHEAD_GRACE_MS = 3500;
const MAX_WORKER_STDIO_BYTES = 16 * 1024;
const TREE_TERMINATE_WAIT_MS = 1500;
const CLEANUP_RETRY_DELAYS_MS = [50, 100, 200, 400];
const ASAR_SEGMENT_RE = /\.asar([\\/])/i;

/** 沙箱判题调用参数（支持传入完整题目对象或按 ID 从题库读取） */
export interface JudgePracticeCodeInput {
  problem?: PracticeProblem;
  problemId?: string;
  code: string;
  strictTypeCheck?: boolean;
  dryRun?: boolean;
  timeoutMs?: number;
}

/** 判题并按需落盘提交记录的调用参数 */
export interface JudgeAndRecordPracticeInput {
  problemId: string;
  code: string;
  dryRun?: boolean;
  elapsedSeconds?: number;
  strictTypeCheck?: boolean;
  timeoutMs?: number;
}

/** 判题及落盘结果汇总 */
export interface JudgeAndRecordPracticeResult {
  judgeResult: PracticeJudgeResult;
  submission?: PracticeSubmission;
  progress?: PracticeProgressRecord;
}

interface ActiveJudgeJob {
  abortForShutdown: () => void;
}

const activeJudgeJobs = new Set<ActiveJudgeJob>();

function waitBounded(promise: Promise<void>, maxWaitMs: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve();
    }, maxWaitMs);
    void promise.finally(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    });
  });
}

function awaitChildTreeTermination(
  child: ChildProcess,
  closePromise: Promise<void>,
  isClosed: () => boolean,
  maxWaitMs = TREE_TERMINATE_WAIT_MS
): Promise<void> {
  child.stdout?.destroy();
  child.stderr?.destroy();
  try { child.disconnect?.(); } catch { /* ignore */ }

  const pid = child.pid;
  let taskkillPromise = Promise.resolve();
  if (process.platform === "win32" && typeof pid === "number" && pid > 0 && !isClosed()) {
    taskkillPromise = new Promise<void>((resolveKill) => {
      let done = false;
      const settle = (): void => {
        if (done) return;
        done = true;
        clearTimeout(safetyTimer);
        resolveKill();
      };
      // Windows 必须等待 taskkill 先枚举并强杀整棵进程树后再兜底 SIGKILL，防止主进程先死导致孙进程孤儿锁目录
      const safetyTimer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
        settle();
      }, 800);
      safetyTimer.unref?.();
      try {
        execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }, () => {
          try { child.kill("SIGKILL"); } catch { /* ignore */ }
          settle();
        }).unref?.();
      } catch {
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
        settle();
      }
    });
  } else {
    if (process.platform !== "win32" && typeof pid === "number" && pid > 0 && !isClosed()) {
      try { process.kill(-pid, "SIGKILL"); } catch { /* ignore */ }
    }
    try { child.kill("SIGKILL"); } catch { /* ignore */ }
  }
  return waitBounded(Promise.allSettled([taskkillPromise, closePromise]).then(() => undefined), maxWaitMs);
}

/** 强杀全部仍在运行中的古法编程判题子进程 */
export function shutdownPracticeJudgeJobs(): void {
  for (const job of [...activeJudgeJobs]) job.abortForShutdown();
  activeJudgeJobs.clear();
}

// 挂载到数据库统一关闭链路，保证桌面端 before-quit 与测试 teardown 不残留判题进程
registerDbCloseCleanup(shutdownPracticeJudgeJobs);

/** 解析编译后的 `judgeWorker.js` 绝对路径（兼容构建产物、测试产物与 Electron ASAR 解包目录） */
export function resolveJudgeWorkerPath(): string {
  const directPath = fileURLToPath(new URL("./judgeWorker.js", import.meta.url));
  const candidates: string[] = [];
  if (ASAR_SEGMENT_RE.test(directPath)) {
    candidates.push(directPath.replace(ASAR_SEGMENT_RE, ".asar.unpacked$1"));
  }
  candidates.push(directPath, path.resolve(path.dirname(directPath), "../../dist/practice/judgeWorker.js"));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Compiled judgeWorker.js not found (checked: ${candidates.join(", ")}).`);
}

function buildSanitizedJudgeEnv(tempDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir };
  const pathVal = process.env.PATH ?? process.env.Path;
  if (pathVal) env.PATH = pathVal;
  const sysRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
  if (sysRoot) env.SystemRoot = sysRoot;
  const comSpec = process.env.ComSpec ?? process.env.COMSPEC;
  if (comSpec) env.ComSpec = comSpec;
  if (process.env.HOME) env.HOME = process.env.HOME;
  if (process.env.LANG) env.LANG = process.env.LANG;
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = "1";
  return env;
}

async function cleanupTempDir(tempDir: string): Promise<void> {
  for (let attempt = 0; attempt <= CLEANUP_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      const delayMs = CLEANUP_RETRY_DELAYS_MS[attempt];
      if (delayMs !== undefined && (code === "EBUSY" || code === "EPERM" || code === "ENOTEMPTY")) {
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      // Windows 强杀进程后偶发短暂文件锁残留时不阻断判题结果返回
      return;
    }
  }
}

interface SandboxWorkerOptions<T> {
  payload: JudgeWorkerMessage;
  timeoutMs: number;
  parseResult: (raw: unknown) => T | null;
  timeoutMessage: string;
  abortMessage: string;
  makeFallback: (
    status: "timeout" | "runtime_error",
    errorMessage: string,
    stdout: string,
    stderr: string,
    durationMs: number
  ) => T;
}

async function runWorkerInSandbox<T>(opts: SandboxWorkerOptions<T>): Promise<T> {
  const workerPath = resolveJudgeWorkerPath();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "myvibe-practice-"));
  const startedAt = Date.now();

  let childClosed = false;
  let terminationPromise: Promise<void> | null = null;
  let terminateChildTree: () => Promise<void> = () => Promise.resolve();

  try {
    return await new Promise<T>((resolve) => {
      const child = spawn(process.execPath, [workerPath], {
        cwd: tempDir, env: buildSanitizedJudgeEnv(tempDir), stdio: ["ignore", "pipe", "pipe", "ipc"],
        windowsHide: true, shell: false, detached: process.platform !== "win32"
      });
      let settled = false;
      let timedOut = false;
      let aborted = false;
      let ipcResult: T | null = null;
      let workerStdout = "";
      let workerStderr = "";
      const stdoutDecoder = new StringDecoder("utf8");
      const stderrDecoder = new StringDecoder("utf8");
      let postMessageKillTimer: NodeJS.Timeout | undefined;
      let forceSettleTimer: NodeJS.Timeout | undefined;

      let resolveClose!: () => void;
      const closePromise = new Promise<void>((r) => { resolveClose = r; });
      const markClosed = (): void => {
        if (childClosed) return;
        childClosed = true;
        resolveClose();
      };
      terminateChildTree = () => {
        if (terminationPromise) return terminationPromise;
        terminationPromise = awaitChildTreeTermination(child, closePromise, () => childClosed);
        return terminationPromise;
      };

      const flushDecoders = (): void => {
        workerStdout = appendUtf8Capped(workerStdout, stdoutDecoder.end(), MAX_WORKER_STDIO_BYTES);
        workerStderr = appendUtf8Capped(workerStderr, stderrDecoder.end(), MAX_WORKER_STDIO_BYTES);
      };

      const buildFallback = (status: "timeout" | "runtime_error", errorMessage: string): T => {
        flushDecoders();
        return opts.makeFallback(status, errorMessage, workerStdout, workerStderr, Math.max(0, Date.now() - startedAt));
      };

      const finish = (res: T): void => {
        if (settled) return;
        settled = true;
        clearTimeout(deadlineTimer);
        if (postMessageKillTimer) clearTimeout(postMessageKillTimer);
        if (forceSettleTimer) clearTimeout(forceSettleTimer);
        activeJudgeJobs.delete(jobEntry);
        resolve(res);
      };

      const jobEntry: ActiveJudgeJob = {
        abortForShutdown: () => {
          aborted = true;
          void terminateChildTree();
          finish(buildFallback("runtime_error", opts.abortMessage));
        }
      };
      activeJudgeJobs.add(jobEntry);

      const deadlineTimer = setTimeout(() => {
        timedOut = true;
        void terminateChildTree();
        // 保持定时器引用存活，避免进程关闭钩子到达前事件循环提前耗尽导致 Promise 挂死
        forceSettleTimer = setTimeout(
          () => finish(buildFallback("timeout", opts.timeoutMessage)),
          TREE_TERMINATE_WAIT_MS
        );
      }, opts.timeoutMs + COMPILE_OVERHEAD_GRACE_MS);

      child.stdout?.on("data", (c: Buffer) => {
        workerStdout = appendUtf8Capped(workerStdout, stdoutDecoder.write(c), MAX_WORKER_STDIO_BYTES);
      });
      child.stderr?.on("data", (c: Buffer) => {
        workerStderr = appendUtf8Capped(workerStderr, stderrDecoder.write(c), MAX_WORKER_STDIO_BYTES);
      });
      child.on("message", (rawMsg: unknown) => {
        const parsed = opts.parseResult(rawMsg);
        if (parsed !== null && !ipcResult && !timedOut && !aborted) {
          // 收到合法 IPC 判题结果后立即取消超时定时器，避免在子进程收尾期间误触发 timeout
          clearTimeout(deadlineTimer);
          ipcResult = parsed;
          postMessageKillTimer = setTimeout(() => {
            void terminateChildTree();
            finish(parsed);
          }, 300);
        }
      });
      child.on("error", (err) => {
        if (child.pid === undefined) markClosed();
        if (ipcResult) { finish(ipcResult); return; }
        finish(buildFallback(timedOut ? "timeout" : "runtime_error", err.message || "判题子进程启动失败。"));
      });
      child.on("close", (code, signal) => {
        markClosed();
        flushDecoders();
        if (aborted) return;
        if (ipcResult) { finish(ipcResult); return; }
        if (timedOut) { finish(buildFallback("timeout", opts.timeoutMessage)); return; }
        const detail = workerStderr.trim() || `判题子进程异常退出（code=${String(code)}, signal=${String(signal)}）。`;
        finish(buildFallback("runtime_error", detail.slice(0, 400)));
      });

      try {
        child.send(opts.payload);
      } catch (err) {
        void terminateChildTree();
        finish(buildFallback("runtime_error", err instanceof Error ? err.message : String(err)));
      }
    });
  } finally {
    if (!childClosed || terminationPromise !== null) {
      await terminateChildTree();
    }
    await cleanupTempDir(tempDir);
  }
}

/** 在隔离子进程沙箱中执行 TypeScript 编译检查与测试用例判题 */
export async function judgePracticeCode(root: string, options: JudgePracticeCodeInput): Promise<PracticeJudgeResult> {
  const resolvedProblem = options.problem ?? (options.problemId ? getPracticeProblem(root, options.problemId) : null);
  if (!resolvedProblem) {
    throw new Error(options.problemId ? `Practice problem not found: "${options.problemId}".` : "Either problem or problemId is required.");
  }
  const problemId = options.problemId ?? resolvedProblem.id;
  const settings = getPracticeSettings(root);
  const strictTypeCheck = options.strictTypeCheck ?? settings.strictTypeCheck;
  const rawTimeoutMs = options.timeoutMs ?? resolvedProblem.timeoutMs ?? settings.defaultTimeoutMs;
  const timeoutMs = Number.isFinite(rawTimeoutMs)
    ? Math.max(100, Math.min(30_000, Math.round(rawTimeoutMs)))
    : DEFAULT_TIMEOUT_MS;
  const visibleOnly = options.dryRun === true;
  const visibleCount = resolvedProblem.testCases.filter((c) => !c.hidden).length;
  const totalCount = visibleOnly && visibleCount > 0 ? visibleCount : resolvedProblem.testCases.length;

  return runWorkerInSandbox({
    payload: { problem: { ...resolvedProblem, id: problemId }, code: options.code, strictTypeCheck, timeoutMs, visibleOnly },
    timeoutMs,
    timeoutMessage: `判题执行超时（超过 ${timeoutMs}ms）。`,
    abortMessage: "判题任务已中止。",
    parseResult: (raw) => {
      const parsed = PracticeJudgeResultSchema.safeParse(raw);
      return parsed.success ? { ...parsed.data, problemId } : null;
    },
    makeFallback: (status, errorMessage, stdout, stderr, durationMs) =>
      PracticeJudgeResultSchema.parse({
        problemId, status, passed: false, passedCount: 0, totalCount, durationMs,
        diagnostics: [], caseResults: [], stdout, stderr, errorMessage, judgedAt: new Date().toISOString()
      })
  });
}

/** 在隔离子进程沙箱中自由运行 JS / TS 练手代码并捕获 console 输出与语法/运行错误 */
export async function runPracticeScratchpad(
  root: string,
  rawOptions: PracticeScratchpadRunInput
): Promise<PracticeScratchpadResult> {
  const options = PracticeScratchpadRunInputSchema.parse(rawOptions);
  const fallbackLang = options.language === "ts" ? "ts" : "js";
  if (options.code.trim().length === 0) {
    return PracticeScratchpadResultSchema.parse({
      language: fallbackLang, status: "ok", ok: true, durationMs: 0,
      diagnostics: [], stdout: "", stderr: "", executedAt: new Date().toISOString()
    });
  }
  const settings = getPracticeSettings(root);
  const strictTypeCheck = options.strictTypeCheck ?? settings.strictTypeCheck;
  const rawTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutMs = Number.isFinite(rawTimeoutMs)
    ? Math.max(100, Math.min(15_000, Math.round(rawTimeoutMs)))
    : DEFAULT_TIMEOUT_MS;

  return runWorkerInSandbox({
    payload: { kind: "scratchpad", language: options.language, code: options.code, strictTypeCheck, timeoutMs },
    timeoutMs,
    timeoutMessage: `运行超时（超过 ${timeoutMs}ms）。`,
    abortMessage: "运行任务已中止。",
    parseResult: (raw) => {
      const parsed = PracticeScratchpadResultSchema.safeParse(raw);
      return parsed.success ? parsed.data : null;
    },
    makeFallback: (status, errorMessage, stdout, stderr, durationMs) =>
      PracticeScratchpadResultSchema.parse({
        language: fallbackLang, status, ok: false, durationMs,
        diagnostics: [], stdout, stderr, errorMessage, executedAt: new Date().toISOString()
      })
  });
}

/**
 * 执行判题并按模式持久化记录：
 * - `dryRun: true` 仅校验 TS 与可见用例，不写提交历史与进度
 * - `dryRun` 为假时跑全量用例并调用 `recordPracticeSubmission` 推进状态机
 */
export async function judgeAndRecordPractice(root: string, options: JudgeAndRecordPracticeInput): Promise<JudgeAndRecordPracticeResult> {
  const isDryRun = options.dryRun === true;
  const judgeResult = await judgePracticeCode(root, {
    problemId: options.problemId,
    code: options.code,
    dryRun: isDryRun,
    ...(options.strictTypeCheck !== undefined ? { strictTypeCheck: options.strictTypeCheck } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {})
  });
  if (isDryRun) return { judgeResult };
  const recorded = recordPracticeSubmission(root, {
    problemId: options.problemId,
    code: options.code,
    judgeResult,
    ...(options.elapsedSeconds !== undefined ? { elapsedSeconds: options.elapsedSeconds } : {})
  });
  return { judgeResult, submission: recorded.submission, progress: recorded.progress };
}
