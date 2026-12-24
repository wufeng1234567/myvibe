/**
 * DeepSeek Harness (`dsh` CLI) 状态探针、渠道模型自动推断与任务委派执行调度器子模块：
 * - 支持同步等待、`background: true` 真后台并行及 `sessionId` 续跑复核
 * - 内置递归防护（`MYVIBE_DSH_DELEGATE_DEPTH`）与子进程内 `myvibe` MCP 自动摘除，防止套娃调用
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redactCredentialPhrases } from "../persona/personaConfig.js";
import type {
  DelegateToDshRequest,
  DshDelegateConfig,
  DshJobSnapshot,
  DshJobStatus,
  DshJobSummary,
  DshPermissionMode,
  DshProviderCatalog,
  DshStatusResult
} from "../schemas/index.js";
import { normalizePathKey } from "../utils/fsAtomic.js";
import {
  SAFE_PROFILE_RE,
  VALID_PERMISSION_MODES,
  buildDelegatedTaskPrompt,
  buildDshPatchYaml,
  clampInt,
  getDshDelegateConfig,
  resolveDshRuntime,
  saveDshDelegateConfig,
  truncateText
} from "./dshConfigAndYaml.js";
import {
  type CachedDumpState,
  type LiveDshJob,
  MAX_STDERR_TAIL_BYTES,
  cloneJobSnapshot,
  collectOrderedJobs,
  consumeNdjsonEvent,
  countRunningJobs,
  killChildProcessTree,
  liveJobs,
  loadDshConfigSnapshot,
  persistJobSnapshot,
  raceWithTimeout,
  readPersistedJobSnapshot,
  toJobSummary
} from "./dshJobStore.js";

/**
 * 查询本机 `dsh` CLI 可用性、可用渠道模型清单、当前生效默认配置及当前数据仓的任务队列状态。
 */
export async function inspectDshStatus(
  root: string,
  opts: {
    forceRefresh?: boolean;
    provider?: string;
    profile?: string;
    setDefault?: {
      provider?: string;
      model?: string;
      reasoningEffort?: string;
    };
  } = {}
): Promise<DshStatusResult> {
  if (opts.setDefault) {
    saveDshDelegateConfig(root, {
      ...(opts.setDefault.provider !== undefined ? { defaultProvider: opts.setDefault.provider } : {}),
      ...(opts.setDefault.model !== undefined ? { defaultModel: opts.setDefault.model } : {}),
      ...(opts.setDefault.reasoningEffort !== undefined
        ? { defaultReasoningEffort: opts.setDefault.reasoningEffort }
        : {})
    });
  }

  const cfg = getDshDelegateConfig(root);
  const profile =
    opts.profile && SAFE_PROFILE_RE.test(opts.profile.trim()) ? opts.profile.trim() : cfg.defaultProfile;
  const runtime = resolveDshRuntime();
  const allJobs = collectOrderedJobs(root, false);
  const activeJobs = allJobs.filter((j) => j.status === "running").map(toJobSummary);
  const recentJobs = allJobs.slice(0, 10).map(toJobSummary);
  const runningJobsCount = countRunningJobs(root);

  const effectiveDefault = {
    provider: cfg.defaultProvider,
    model: cfg.defaultModel,
    ...(cfg.defaultReasoningEffort ? { reasoningEffort: cfg.defaultReasoningEffort } : {})
  };

  if (!runtime) {
    return {
      installed: false,
      profile,
      effectiveDefault,
      maxConcurrency: cfg.maxConcurrency,
      runningJobsCount,
      providers: [],
      activeJobs,
      recentJobs,
      errorMessage: "DeepSeek Harness (`dsh`) CLI was not found on PATH or MYVIBE_DSH_BIN."
    };
  }

  try {
    const dumpState = await loadDshConfigSnapshot(runtime, profile, opts.forceRefresh === true);
    const providerFilter = opts.provider?.trim().toLowerCase();
    const providers = providerFilter
      ? dumpState.parsed.providers.filter((p) => p.id.toLowerCase() === providerFilter)
      : dumpState.parsed.providers;

    return {
      installed: true,
      ...(dumpState.version ? { version: dumpState.version } : {}),
      runtimeCommand: runtime.command,
      runtimeArgsPrefix: runtime.argsPrefix,
      profile,
      ...(dumpState.parsed.configuredDefault ? { configuredDefault: dumpState.parsed.configuredDefault } : {}),
      effectiveDefault,
      maxConcurrency: cfg.maxConcurrency,
      runningJobsCount,
      providers,
      activeJobs,
      recentJobs
    };
  } catch (err) {
    return {
      installed: true,
      runtimeCommand: runtime.command,
      runtimeArgsPrefix: runtime.argsPrefix,
      profile,
      effectiveDefault,
      maxConcurrency: cfg.maxConcurrency,
      runningJobsCount,
      providers: [],
      activeJobs,
      recentJobs,
      errorMessage: err instanceof Error ? err.message : String(err)
    };
  }
}

function resolveModelSelection(
  cfg: DshDelegateConfig,
  providers: DshProviderCatalog[],
  req: DelegateToDshRequest
): { provider: string; model: string; reasoningEffort?: string } {
  const reqProvider = req.provider?.trim() || "";
  const reqModel = req.model?.trim() || "";
  const reqEffort = req.reasoningEffort?.trim() || "";

  let provider = reqProvider || cfg.defaultProvider;
  const model = reqModel || cfg.defaultModel;

  // 仅传 `model` 未传 `provider` 时，自动按模型所属渠道唯一匹配，防止跨渠道错配
  if (!reqProvider && reqModel && providers.length > 0) {
    const defaultProv = providers.find((p) => p.id === cfg.defaultProvider);
    const inDefault = defaultProv?.models.some((m) => m.id === model);
    if (!inDefault) {
      const owners = providers.filter((p) => p.models.some((m) => m.id === model));
      if (owners.length === 1) {
        provider = owners[0].id;
      }
    }
  }

  const isUsingDefaultModelPair = provider === cfg.defaultProvider && model === cfg.defaultModel;
  const reasoningEffort = reqEffort || (isUsingDefaultModelPair ? cfg.defaultReasoningEffort : "") || undefined;

  if (providers.length > 0) {
    const matchedProvider = providers.find((p) => p.id === provider);
    if (!matchedProvider) {
      const validIds = providers.map((p) => p.id).join(", ");
      throw new Error(`Unknown dsh provider "${provider}". Available providers: ${validIds}`);
    }
    const matchedModel = matchedProvider.models.find((m) => m.id === model);
    if (!matchedModel && matchedProvider.models.length > 0) {
      const sample = matchedProvider.models
        .slice(0, 12)
        .map((m) => m.id)
        .join(", ");
      throw new Error(
        `Model "${model}" is not configured under provider "${provider}". Call dsh_status to list available models (examples: ${sample}).`
      );
    }
    if (
      reasoningEffort &&
      matchedModel &&
      matchedModel.reasoningEfforts.length > 0 &&
      !matchedModel.reasoningEfforts.includes(reasoningEffort)
    ) {
      throw new Error(
        `Model "${model}" does not support reasoningEffort "${reasoningEffort}". Supported values: ${matchedModel.reasoningEfforts.join(", ")}`
      );
    }
  }

  return { provider, model, reasoningEffort };
}

const pendingSlotsByRoot = new Map<string, number>();

/**
 * 将独立或可并行子任务委派给空闲 `dsh`（默认 `magpie` / `workbuddy/deepseek-v4.1-flash`）：
 * 支持同步等结果、`background: true` 立即返回供主智能体并行干活，以及 `sessionId` 续跑返工。
 */
export async function delegateToDsh(root: string, req: DelegateToDshRequest): Promise<DshJobSnapshot> {
  const depth = Number(process.env.MYVIBE_DSH_DELEGATE_DEPTH || "0");
  if (Number.isFinite(depth) && depth >= 1) {
    throw new Error(
      "Nested DSH delegation is blocked (MYVIBE_DSH_DELEGATE_DEPTH >= 1) to prevent recursive agent loops."
    );
  }

  const task = String(req.task || "").trim();
  if (!task) {
    throw new Error("Task description cannot be empty.");
  }

  const rawCwd = String(req.cwd || "").trim();
  if (!rawCwd) {
    throw new Error("Working directory `cwd` is required.");
  }
  const absCwd = path.resolve(rawCwd);
  if (!fs.existsSync(absCwd) || !fs.statSync(absCwd).isDirectory()) {
    throw new Error(`Working directory does not exist or is not a directory: ${absCwd}`);
  }

  const permissionMode: DshPermissionMode = req.permissionMode ?? "workspace-write";
  if (!VALID_PERMISSION_MODES.has(permissionMode)) {
    throw new Error(`Invalid permissionMode "${String(req.permissionMode)}".`);
  }

  const cfg = getDshDelegateConfig(root);
  const profile = (req.profile || cfg.defaultProfile).trim();
  if (!SAFE_PROFILE_RE.test(profile)) {
    throw new Error(`Invalid dsh profile name "${profile}".`);
  }

  const rootKey = normalizePathKey(root);
  const reserved = pendingSlotsByRoot.get(rootKey) || 0;
  if (countRunningJobs(root) + reserved >= cfg.maxConcurrency) {
    throw new Error(
      `DSH concurrency limit reached (${cfg.maxConcurrency} running jobs). Inspect or wait for active tasks via get_dsh_task.`
    );
  }
  pendingSlotsByRoot.set(rootKey, reserved + 1);
  let slotReleased = false;
  const releaseSlot = () => {
    if (slotReleased) return;
    slotReleased = true;
    const cur = pendingSlotsByRoot.get(rootKey) || 0;
    if (cur <= 1) pendingSlotsByRoot.delete(rootKey);
    else pendingSlotsByRoot.set(rootKey, cur - 1);
  };

  let runtime: ReturnType<typeof resolveDshRuntime> = null;
  let dumpState: CachedDumpState | null = null;
  try {
    runtime = resolveDshRuntime();
    if (!runtime) {
      throw new Error("DeepSeek Harness (`dsh`) CLI was not found on PATH or MYVIBE_DSH_BIN.");
    }
    try {
      dumpState = await loadDshConfigSnapshot(runtime, profile, false);
    } catch {
      // 配置预检异常不阻断显式参数执行（继续按已有参数直呼 dsh）
    }
  } catch (err) {
    releaseSlot();
    throw err;
  }

  let selection: ReturnType<typeof resolveModelSelection>;
  let timeoutMs: number;
  let jobId: string;
  let label: string;
  let sessionIdArg: string;
  let includeTrace: boolean;
  let patchPath: string;
  try {
    selection = resolveModelSelection(cfg, dumpState?.parsed.providers || [], req);
    timeoutMs = clampInt(req.timeoutMs, cfg.defaultTimeoutMs, 500, 600_000);
    jobId = `dsh_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
    label = truncateText(String(req.label || task.replace(/\s+/g, " ")).trim(), 72) || jobId;
    sessionIdArg = req.sessionId?.trim() || "";
    includeTrace = req.includeTrace !== false;

    const winSandboxDisableIds =
      process.platform === "win32" && permissionMode !== "danger-full-access"
        ? dumpState
          ? dumpState.parsed.winSandboxEntryIds
          : ["tool-pwsh", "pwsh-sandbox"]
        : [];
    const disableEntryIds = [
      ...new Set([...(dumpState?.parsed.myvibeMcpEntryIds || []), ...winSandboxDisableIds])
    ];

    patchPath = path.join(os.tmpdir(), `myvibe-dsh-patch-${jobId}.yml`);
    const patchYaml = buildDshPatchYaml({
      provider: selection.provider,
      model: selection.model,
      reasoningEffort: selection.reasoningEffort,
      disableEntryIds
    });
    fs.writeFileSync(patchPath, patchYaml, "utf8");
  } catch (err) {
    releaseSlot();
    throw err;
  }

  const args = [
    ...runtime.argsPrefix,
    "--profile",
    profile,
    "--patch",
    patchPath,
    "--json",
    ...(sessionIdArg ? ["--session-id", sessionIdArg] : []),
    "-"
  ];

  const startedAtMs = Date.now();
  const snapshot: DshJobSnapshot = {
    jobId,
    label,
    status: "running",
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
    permissionMode,
    cwd: absCwd,
    profile,
    ...(sessionIdArg ? { resumedFromSessionId: sessionIdArg, sessionId: sessionIdArg } : {}),
    startedAt: new Date(startedAtMs).toISOString(),
    elapsedMs: 0,
    stepCount: 0,
    toolCallsCount: 0,
    toolCalls: [],
    thinkingBlocks: []
  };

  let resolveDone!: (snap: DshJobSnapshot) => void;
  const donePromise = new Promise<DshJobSnapshot>((resolve) => {
    resolveDone = resolve;
  });

  const job: LiveDshJob = {
    root,
    rootKey,
    snapshot,
    child: null,
    patchPath,
    timeoutTimer: null,
    cancelRequested: false,
    timedOut: false,
    stdoutBuffer: "",
    donePromise,
    resolveDone
  };
  liveJobs.set(jobId, job);
  try {
    persistJobSnapshot(root, snapshot);
  } catch {
    // 初始运行态落盘失败不阻断子进程启动
  }
  releaseSlot();

  let settled = false;
  const finalizeJob = (status: DshJobStatus, exitCode: number | null, errMsg?: string) => {
    if (settled) return;
    settled = true;
    if (job.timeoutTimer) {
      clearTimeout(job.timeoutTimer);
      job.timeoutTimer = null;
    }
    try {
      fs.rmSync(job.patchPath, { force: true });
    } catch {
      // 忽略临时 patch 文件清理异常
    }
    if (job.stdoutBuffer.trim()) {
      consumeNdjsonEvent(job, job.stdoutBuffer);
      job.stdoutBuffer = "";
    }
    const snap = job.snapshot;
    snap.status = status;
    snap.exitCode = exitCode;
    snap.finishedAt = new Date().toISOString();
    snap.elapsedMs = Math.max(1, Date.now() - startedAtMs);
    if (errMsg && !snap.error) {
      snap.error = errMsg;
    }
    persistJobSnapshot(root, snap);
    liveJobs.delete(jobId);
    job.resolveDone(snap);
  };

  try {
    const child = spawn(runtime.command, args, {
      cwd: absCwd,
      windowsHide: true,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        DSH_PERMISSION_MODE: permissionMode,
        MYVIBE_DSH_DELEGATE_DEPTH: String((Number.isFinite(depth) ? depth : 0) + 1)
      }
    });
    job.child = child;

    job.timeoutTimer = setTimeout(() => {
      if (settled) return;
      job.timedOut = true;
      killChildProcessTree(child);
      finalizeJob("timeout", child.exitCode, `DSH task timed out after ${timeoutMs}ms.`);
    }, timeoutMs);
    job.timeoutTimer.unref?.();

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      job.stdoutBuffer += chunk;
      const lines = job.stdoutBuffer.split(/\r?\n/);
      job.stdoutBuffer = lines.pop() || "";
      for (const line of lines) {
        consumeNdjsonEvent(job, line);
      }
    });

    let stderrAcc = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderrAcc += chunk;
      if (stderrAcc.length > MAX_STDERR_TAIL_BYTES * 2) {
        stderrAcc = stderrAcc.slice(-MAX_STDERR_TAIL_BYTES);
      }
      job.snapshot.stderrTail = redactCredentialPhrases(stderrAcc.slice(-MAX_STDERR_TAIL_BYTES).trim());
    });

    child.on("error", (err) => {
      finalizeJob("failed", null, err.message);
    });

    child.on("close", (code) => {
      if (settled) return;
      if (job.cancelRequested) {
        finalizeJob("cancelled", code, "DSH task cancelled by caller.");
      } else if (job.timedOut) {
        finalizeJob("timeout", code, `DSH task timed out after ${timeoutMs}ms.`);
      } else if (code === 0) {
        finalizeJob("completed", code);
      } else {
        const msg =
          job.snapshot.error ||
          (job.snapshot.stderrTail
            ? truncateText(job.snapshot.stderrTail, 400)
            : `dsh exited with code ${code}`);
        finalizeJob("failed", code, msg);
      }
    });

    const promptText = buildDelegatedTaskPrompt(task, { permissionMode, cwd: absCwd });
    child.stdin?.on("error", () => {});
    child.stdin?.end(promptText, "utf8");
  } catch (err) {
    finalizeJob("failed", null, err instanceof Error ? err.message : String(err));
  }

  if (req.background) {
    await raceWithTimeout(donePromise, 40);
    return cloneJobSnapshot(job.snapshot, includeTrace);
  }

  const waitMs =
    req.waitSeconds !== undefined
      ? clampInt(req.waitSeconds * 1000, timeoutMs, 0, timeoutMs + 5_000)
      : timeoutMs;
  if (waitMs > 0) {
    await raceWithTimeout(donePromise, waitMs);
  }
  return cloneJobSnapshot(job.snapshot, includeTrace);
}

/**
 * 查询单个（支持长轮询等待与强制取消）或列出当前数据仓最近的 `dsh` 委派任务状态。
 */
export async function getDshTask(
  root: string,
  opts: {
    jobId?: string;
    waitSeconds?: number;
    cancel?: boolean;
    includeTrace?: boolean;
    limit?: number;
  } = {}
): Promise<
  | DshJobSnapshot
  | {
      runningCount: number;
      maxConcurrency: number;
      jobs: DshJobSummary[];
    }
> {
  const includeTrace = opts.includeTrace !== false;
  const targetId = opts.jobId?.trim();

  if (!targetId) {
    const cfg = getDshDelegateConfig(root);
    const limit = clampInt(opts.limit, 15, 1, 50);
    const all = collectOrderedJobs(root, false);
    return {
      runningCount: all.filter((j) => j.status === "running").length,
      maxConcurrency: cfg.maxConcurrency,
      jobs: all.slice(0, limit).map(toJobSummary)
    };
  }

  const rootKey = normalizePathKey(root);
  const rawLive = liveJobs.get(targetId);
  const live = rawLive && rawLive.rootKey === rootKey ? rawLive : undefined;
  if (!live) {
    const fromDisk = readPersistedJobSnapshot(root, targetId);
    if (!fromDisk) {
      throw new Error(`Unknown DSH jobId "${targetId}".`);
    }
    return cloneJobSnapshot(fromDisk, includeTrace);
  }

  if (opts.cancel && live.snapshot.status === "running") {
    live.cancelRequested = true;
    killChildProcessTree(live.child);
    await raceWithTimeout(live.donePromise, 2_000);
    return cloneJobSnapshot(live.snapshot, includeTrace);
  }

  if (opts.waitSeconds !== undefined && opts.waitSeconds > 0 && live.snapshot.status === "running") {
    const waitMs = clampInt(opts.waitSeconds * 1000, 10_000, 100, 120_000);
    await raceWithTimeout(live.donePromise, waitMs);
  }

  return cloneJobSnapshot(live.snapshot, includeTrace);
}
