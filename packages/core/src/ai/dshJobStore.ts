/**
 * DeepSeek Harness (`dsh` CLI) 运行中任务表、NDJSON 事件流归集与磁盘快照持久化子模块：
 * - `liveJobs` 记录 `rootKey`，确保多数据仓或并发单测按各自 `root` 严格隔离运行队列
 * - 使用 `writeFileAtomicSync` 原子持久化任务快照并淘汰超出上限的历史记录
 */
import { execFile, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ensureDataRepoGitignore } from "../bricks/repoCommon.js";
import { redactCredentialPhrases } from "../persona/personaConfig.js";
import type { DshJobSnapshot, DshJobSummary, DshUsageSummary } from "../schemas/index.js";
import { normalizePathKey, writeFileAtomicSync } from "../utils/fsAtomic.js";
import {
  type ParsedDshDumpConfig,
  type ResolvedDshRuntime,
  SAFE_JOB_ID_RE,
  parseDshDumpConfigYaml,
  truncateText
} from "./dshConfigAndYaml.js";

const DSH_JOBS_DIRNAME = "dsh-jobs";
const STATUS_CACHE_TTL_MS = 60_000;
const MAX_PERSISTED_JOB_FILES = 40;
const MAX_TOOL_TRACE_ITEMS = 60;
const MAX_THINKING_BLOCKS = 12;
export const MAX_STDERR_TAIL_BYTES = 4096;

export interface LiveDshJob {
  root?: string;
  rootKey: string;
  snapshot: DshJobSnapshot;
  child: ChildProcess | null;
  patchPath: string;
  timeoutTimer: NodeJS.Timeout | null;
  cancelRequested: boolean;
  timedOut: boolean;
  stdoutBuffer: string;
  donePromise: Promise<DshJobSnapshot>;
  resolveDone: (snap: DshJobSnapshot) => void;
}

export interface CachedDumpState {
  ts: number;
  runtimeKey: string;
  profile: string;
  version?: string;
  parsed: ParsedDshDumpConfig;
}

interface DshStreamEvent {
  type?: string;
  sessionId?: string;
  phase?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    cacheReadTokens?: number;
    reasoningTokens?: number;
  };
  reason?: {
    kind?: string;
    error?: { code?: string; message?: string };
  };
  text?: string;
  callId?: string;
  tool?: string;
  input?: unknown;
  status?: string;
  result?: unknown;
  message?: string;
}

export const liveJobs = new Map<string, LiveDshJob>();
const dumpCache = new Map<string, CachedDumpState>();

export function clearDshStatusCache(): void {
  dumpCache.clear();
}

export function getDshJobsDir(root: string): string {
  return path.join(path.resolve(root), DSH_JOBS_DIRNAME);
}

export function execRuntimeText(
  runtime: ResolvedDshRuntime,
  args: string[],
  timeoutMs = 15_000
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      runtime.command,
      [...runtime.argsPrefix, ...args],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024
      },
      (error, stdout, stderr) => {
        if (error && (error as NodeJS.ErrnoException).code === "ENOENT") {
          reject(error);
          return;
        }
        const exitCode =
          error && typeof (error as { code?: unknown }).code === "number"
            ? Number((error as { code: number }).code)
            : error
              ? 1
              : 0;
        resolve({
          code: exitCode,
          stdout: String(stdout || ""),
          stderr: String(stderr || "")
        });
      }
    );
  });
}

export async function loadDshConfigSnapshot(
  runtime: ResolvedDshRuntime,
  profile: string,
  forceRefresh = false
): Promise<CachedDumpState> {
  const cacheKey = `${runtime.resolvedBinPath}::${profile}`;
  if (!forceRefresh) {
    const hit = dumpCache.get(cacheKey);
    if (hit && Date.now() - hit.ts < STATUS_CACHE_TTL_MS) {
      return hit;
    }
  }

  const [verRes, dumpRes] = await Promise.all([
    execRuntimeText(runtime, ["--version"], 10_000).catch(() => ({ code: 1, stdout: "", stderr: "" })),
    execRuntimeText(runtime, ["--profile", profile, "--dump-config"], 15_000)
  ]);

  if (dumpRes.code !== 0 && !dumpRes.stdout.trim()) {
    throw new Error(
      `Failed to inspect dsh profile "${profile}": ${truncateText(dumpRes.stderr.trim() || "unknown error", 300)}`
    );
  }

  const version = verRes.code === 0 ? verRes.stdout.trim().split(/\r?\n/)[0]?.trim() : undefined;
  const parsed = parseDshDumpConfigYaml(dumpRes.stdout);
  const entry: CachedDumpState = {
    ts: Date.now(),
    runtimeKey: runtime.resolvedBinPath,
    profile,
    ...(version ? { version } : {}),
    parsed
  };
  if (dumpCache.size >= 8) dumpCache.clear();
  dumpCache.set(cacheKey, entry);
  return entry;
}

export function persistJobSnapshot(root: string, snap: DshJobSnapshot): void {
  try {
    const absRoot = path.resolve(root);
    ensureDataRepoGitignore(absRoot);
    const dir = getDshJobsDir(absRoot);
    const filePath = path.join(dir, `${snap.jobId}.json`);
    writeFileAtomicSync(filePath, JSON.stringify(snap, null, 2));

    const files = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => {
        const full = path.join(dir, name);
        try {
          return { name, full, mtimeMs: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { name: string; full: string; mtimeMs: number } => Boolean(x))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const stale of files.slice(MAX_PERSISTED_JOB_FILES)) {
      fs.rmSync(stale.full, { force: true });
    }
  } catch {
    // 持久化单次日志失败不阻断任务状态返回
  }
}

export function readPersistedJobSnapshot(root: string, jobId: string): DshJobSnapshot | null {
  if (!SAFE_JOB_ID_RE.test(jobId)) return null;
  const fp = path.join(getDshJobsDir(root), `${jobId}.json`);
  if (!fs.existsSync(fp)) return null;
  try {
    return JSON.parse(fs.readFileSync(fp, "utf8")) as DshJobSnapshot;
  } catch {
    return null;
  }
}

export function listAllPersistedJobs(root: string): DshJobSnapshot[] {
  const dir = getDshJobsDir(root);
  if (!fs.existsSync(dir)) return [];
  const out: DshJobSnapshot[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as DshJobSnapshot;
      if (parsed && typeof parsed.jobId === "string") out.push(parsed);
    } catch {
      // 忽略损坏的任务记录文件
    }
  }
  return out;
}

export function toJobSummary(snap: DshJobSnapshot): DshJobSummary {
  const elapsedMs =
    snap.status === "running"
      ? Math.max(1, Date.now() - Date.parse(snap.startedAt))
      : snap.elapsedMs;
  return {
    jobId: snap.jobId,
    label: snap.label,
    status: snap.status,
    provider: snap.provider,
    model: snap.model,
    ...(snap.reasoningEffort ? { reasoningEffort: snap.reasoningEffort } : {}),
    permissionMode: snap.permissionMode,
    cwd: snap.cwd,
    ...(snap.sessionId ? { sessionId: snap.sessionId } : {}),
    startedAt: snap.startedAt,
    ...(snap.finishedAt ? { finishedAt: snap.finishedAt } : {}),
    elapsedMs,
    stepCount: snap.stepCount,
    toolCallsCount: snap.toolCallsCount,
    ...(snap.error ? { error: snap.error } : {})
  };
}

export function cloneJobSnapshot(snap: DshJobSnapshot, includeTrace = true): DshJobSnapshot {
  const elapsedMs =
    snap.status === "running"
      ? Math.max(1, Date.now() - Date.parse(snap.startedAt))
      : snap.elapsedMs;
  const base: DshJobSnapshot = {
    jobId: snap.jobId,
    label: snap.label,
    status: snap.status,
    provider: snap.provider,
    model: snap.model,
    ...(snap.reasoningEffort ? { reasoningEffort: snap.reasoningEffort } : {}),
    permissionMode: snap.permissionMode,
    cwd: snap.cwd,
    profile: snap.profile,
    ...(snap.resumedFromSessionId ? { resumedFromSessionId: snap.resumedFromSessionId } : {}),
    ...(snap.sessionId ? { sessionId: snap.sessionId } : {}),
    startedAt: snap.startedAt,
    ...(snap.finishedAt ? { finishedAt: snap.finishedAt } : {}),
    elapsedMs,
    exitCode: snap.exitCode,
    stepCount: snap.stepCount,
    toolCallsCount: snap.toolCallsCount,
    ...(snap.usage ? { usage: { ...snap.usage } } : {}),
    ...(snap.latestThinking ? { latestThinking: snap.latestThinking } : {}),
    ...(snap.latestText ? { latestText: snap.latestText } : {}),
    ...(snap.finalText !== undefined ? { finalText: snap.finalText } : {}),
    ...(snap.stderrTail ? { stderrTail: snap.stderrTail } : {}),
    ...(snap.error ? { error: snap.error } : {})
  };
  if (includeTrace) {
    base.toolCalls = (snap.toolCalls || []).map((tc) => ({ ...tc }));
    base.thinkingBlocks = [...(snap.thinkingBlocks || [])];
  }
  return base;
}

export function killChildProcessTree(child: ChildProcess | null): void {
  if (!child || child.exitCode !== null || child.killed) return;
  const pid = child.pid;
  if (process.platform === "win32" && typeof pid === "number" && pid > 0) {
    try {
      const killer = execFile(
        "taskkill",
        ["/PID", String(pid), "/T", "/F"],
        { windowsHide: true, timeout: 5_000 },
        () => {}
      );
      killer.unref?.();
    } catch {
      // 忽略 taskkill 异常并继续调用 kill
    }
  }
  try {
    child.kill("SIGTERM");
  } catch {
    // 进程已退出时静默忽略
  }
  child.stdin?.destroy();
  child.stdout?.destroy();
  child.stderr?.destroy();
}

function accumulateUsage(
  prev: DshUsageSummary | undefined,
  raw: DshStreamEvent["usage"]
): DshUsageSummary | undefined {
  if (!raw || typeof raw !== "object") return prev;
  const inTok = Number(raw.inputTokens || 0);
  const outTok = Number(raw.outputTokens || 0);
  const totTok = Number(raw.totalTokens || 0);
  const cacheTok = raw.cacheReadTokens !== undefined ? Number(raw.cacheReadTokens) : undefined;
  const reasonTok = raw.reasoningTokens !== undefined ? Number(raw.reasoningTokens) : undefined;

  const base: DshUsageSummary = prev || { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  const next: DshUsageSummary = {
    inputTokens: base.inputTokens + (Number.isFinite(inTok) ? inTok : 0),
    outputTokens: base.outputTokens + (Number.isFinite(outTok) ? outTok : 0),
    totalTokens: base.totalTokens + (Number.isFinite(totTok) ? totTok : 0)
  };
  if (base.cacheReadTokens !== undefined || (cacheTok !== undefined && Number.isFinite(cacheTok))) {
    next.cacheReadTokens = (base.cacheReadTokens || 0) + (Number.isFinite(cacheTok || 0) ? cacheTok || 0 : 0);
  }
  if (base.reasoningTokens !== undefined || (reasonTok !== undefined && Number.isFinite(reasonTok))) {
    next.reasoningTokens = (base.reasoningTokens || 0) + (Number.isFinite(reasonTok || 0) ? reasonTok || 0 : 0);
  }
  return next;
}

export function formatToolResultPreview(result: unknown): string {
  if (result === null || result === undefined) return "";
  if (typeof result === "string") return result;
  try {
    return JSON.stringify(result);
  } catch {
    return String(result);
  }
}

export function consumeNdjsonEvent(job: LiveDshJob, line: string): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  let ev: DshStreamEvent;
  try {
    ev = JSON.parse(trimmed) as DshStreamEvent;
  } catch {
    return;
  }

  const snap = job.snapshot;
  const type = String(ev.type || "");

  if (type === "session") {
    if (typeof ev.sessionId === "string" && ev.sessionId.trim()) {
      snap.sessionId = ev.sessionId.trim();
    }
    return;
  }

  if (type === "status") {
    const phase = String(ev.phase || "");
    if (phase === "step_start") {
      snap.stepCount += 1;
    } else if (phase === "step_end" && ev.usage) {
      snap.usage = accumulateUsage(snap.usage, ev.usage);
    } else if (phase === "turn_end" && ev.reason && typeof ev.reason === "object") {
      if (ev.reason.kind === "error") {
        const msg = ev.reason.error?.message
          ? String(ev.reason.error.message)
          : "DSH turn ended with error";
        snap.error = snap.error || msg;
      }
    }
    return;
  }

  if (type === "thinking" && typeof ev.text === "string" && ev.text.trim()) {
    const clean = truncateText(ev.text.trim(), 1200);
    snap.latestThinking = clean;
    if (!snap.thinkingBlocks) snap.thinkingBlocks = [];
    if (snap.thinkingBlocks.length < MAX_THINKING_BLOCKS) {
      snap.thinkingBlocks.push(truncateText(ev.text.trim(), 600));
    }
    return;
  }

  if (type === "text" && typeof ev.text === "string") {
    snap.latestText = ev.text;
    return;
  }

  if (type === "tool_call") {
    snap.toolCallsCount += 1;
    if (!snap.toolCalls) snap.toolCalls = [];
    if (snap.toolCalls.length < MAX_TOOL_TRACE_ITEMS) {
      const rawInput = typeof ev.input === "string" ? ev.input : JSON.stringify(ev.input ?? {});
      snap.toolCalls.push({
        callId: String(ev.callId || ""),
        tool: String(ev.tool || "unknown"),
        inputPreview: redactCredentialPhrases(truncateText(rawInput, 220))
      });
    }
    return;
  }

  if (type === "tool_result") {
    const callId = String(ev.callId || "");
    const target = snap.toolCalls?.find((item) => item.callId === callId);
    if (target) {
      target.status = String(ev.status || "completed");
      target.resultPreview = redactCredentialPhrases(truncateText(formatToolResultPreview(ev.result), 280));
    }
    return;
  }

  if (type === "final" && typeof ev.text === "string") {
    snap.finalText = ev.text;
    return;
  }

  if (type === "error" && typeof ev.message === "string") {
    snap.error = ev.message;
  }
}

export function collectOrderedJobs(root: string, includeTrace = false): DshJobSnapshot[] {
  const rootKey = normalizePathKey(root);
  const merged = new Map<string, DshJobSnapshot>();
  for (const diskSnap of listAllPersistedJobs(root)) {
    merged.set(diskSnap.jobId, diskSnap);
  }
  for (const [id, live] of liveJobs.entries()) {
    if (live.rootKey !== rootKey) continue;
    merged.set(id, cloneJobSnapshot(live.snapshot, includeTrace));
  }
  return [...merged.values()].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function countRunningJobs(root?: string): number {
  const rootKey = root ? normalizePathKey(root) : null;
  let count = 0;
  for (const job of liveJobs.values()) {
    if (rootKey && job.rootKey !== rootKey) continue;
    if (job.snapshot.status === "running") count += 1;
  }
  return count;
}

export async function raceWithTimeout<T>(promise: Promise<T>, ms: number): Promise<void> {
  if (ms <= 0) return;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      promise.then(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
        timer.unref?.();
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * MCP 进程退出前清理全部仍在运行的 `dsh` 子进程及其临时 `--patch` 文件。
 */
export function shutdownAllDshJobs(): void {
  for (const job of liveJobs.values()) {
    job.cancelRequested = true;
    if (job.timeoutTimer) {
      clearTimeout(job.timeoutTimer);
      job.timeoutTimer = null;
    }
    killChildProcessTree(job.child);
    try {
      fs.rmSync(job.patchPath, { force: true });
    } catch {
      // 忽略清理异常
    }
    if (job.snapshot.status === "running") {
      job.snapshot.status = "cancelled";
      job.snapshot.finishedAt = new Date().toISOString();
      if (job.root) {
        try {
          persistJobSnapshot(job.root, job.snapshot);
        } catch {
          // 忽略进程退出时的持久化异常
        }
      }
      job.resolveDone(job.snapshot);
    }
  }
  liveJobs.clear();
}
