/**
 * 前台零阻塞行为切片采集器（`logPersonaObservation`）、改稿 `A -> B` 差异捕手
 * 以及本地 Git 仓库开发习惯离线冷启动挖掘器（`scanGitRepoHabits`）。
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { detectWorkspaceStack } from "../bricks/recall.js";
import type {
  DiscoveredGitRepo,
  PersonaDimension,
  PersonaObservationItem,
  PersonaSignalKind
} from "../schemas/index.js";
import { listWatchedFolders } from "../vault/vaultFolders.js";
import {
  getPersonaConfig,
  getPersonaRuntimeState,
  isWorkspaceExcluded,
  redactObservationText,
  savePersonaRuntimeState
} from "./personaConfig.js";
import { appendPersonaInbox, readPersonaInbox } from "./personaFiles.js";

const VALID_SIGNALS = new Set<PersonaSignalKind>([
  "correction",
  "choice",
  "workflow",
  "ui_taste",
  "edit_diff",
  "git_scan"
]);

const VALID_DIMENSIONS = new Set<PersonaDimension>([
  "communication",
  "stack",
  "workflow",
  "anti_patterns"
]);

export interface LogObservationInput {
  signalType: PersonaSignalKind;
  dimension: PersonaDimension;
  scene: string;
  userQuote: string;
  contextSummary: string;
  sessionKey?: string;
  cwd?: string;
}

export interface LogObservationResult {
  recorded: boolean;
  reason?: string;
  item?: PersonaObservationItem;
  pendingCount: number;
  gatewayWarning?: string;
}

export type ReflectionTriggerCallback = (root: string) => void;

let backgroundTriggerHandler: ReflectionTriggerCallback | null = null;
const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function registerBackgroundReflectionTrigger(cb: ReflectionTriggerCallback): void {
  backgroundTriggerHandler = cb;
}

function scheduleBackgroundReflection(root: string): void {
  if (!backgroundTriggerHandler) return;
  const key = path.resolve(root);
  const prev = pendingTimers.get(key);
  if (prev) clearTimeout(prev);

  const timer = setTimeout(() => {
    pendingTimers.delete(key);
    backgroundTriggerHandler?.(key);
  }, 3500);
  if (typeof timer.unref === "function") timer.unref();
  pendingTimers.set(key, timer);
}

/**
 * 以极低延迟（< 5ms）脱敏写入本地收件箱队列，绝不在前线对话阻塞等待模型网关响应。
 */
export function logPersonaObservation(
  root: string,
  input: LogObservationInput,
  opts: { triggerBackgroundReflect?: boolean } = {}
): LogObservationResult {
  const cfg = getPersonaConfig(root);
  const existing = readPersonaInbox(root);

  if (!cfg.enabled || cfg.mode === "off") {
    return { recorded: false, reason: "persona_capture_disabled", pendingCount: existing.length };
  }
  if (isWorkspaceExcluded(cfg, input.cwd)) {
    return { recorded: false, reason: "workspace_excluded", pendingCount: existing.length };
  }

  const signalType = VALID_SIGNALS.has(input.signalType) ? input.signalType : "workflow";
  const dimension = VALID_DIMENSIONS.has(input.dimension) ? input.dimension : "workflow";
  const scene = redactObservationText(input.scene, 100) || "日常开发";
  const userQuote = redactObservationText(input.userQuote, 200);
  const contextSummary = redactObservationText(input.contextSummary, 220);

  if (!userQuote && !contextSummary) {
    return { recorded: false, reason: "empty_observation", pendingCount: existing.length };
  }

  // 防短时间内同质微切片重复入队
  const isRecentDup = existing
    .slice(-6)
    .some((x) => x.signalType === signalType && x.userQuote === userQuote && x.scene === scene);
  if (isRecentDup) {
    return { recorded: false, reason: "duplicate_recent_slice", pendingCount: existing.length };
  }

  const item: PersonaObservationItem = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    sessionKey: String(input.sessionKey || "").trim() || `sess-${new Date().toISOString().slice(0, 10)}`,
    signalType,
    dimension,
    scene,
    userQuote,
    contextSummary,
    workspaceStack: detectWorkspaceStack(input.cwd),
    workspaceLabel: input.cwd ? path.basename(path.resolve(input.cwd)) : undefined
  };

  const nextList = appendPersonaInbox(root, item);
  const runtime = getPersonaRuntimeState(root);

  let gatewayWarning: string | undefined;
  if (runtime.lastErrorCode !== "NONE" && runtime.lastErrorMessage) {
    const lastWarnMs = Date.parse(runtime.lastWarnedAt || "");
    const shouldWarn = !Number.isFinite(lastWarnMs) || Date.now() - lastWarnMs > 30 * 60_000;
    if (shouldWarn) {
      gatewayWarning = `${runtime.lastErrorMessage}（当前已有 ${nextList.length} 条记录暂存队列）`;
      savePersonaRuntimeState(root, { lastWarnedAt: new Date().toISOString() });
    }
  }

  if (
    opts.triggerBackgroundReflect !== false &&
    cfg.autoReflectThreshold > 0 &&
    nextList.length >= cfg.autoReflectThreshold &&
    !runtime.circuitOpen
  ) {
    scheduleBackgroundReflection(root);
  }

  return {
    recorded: true,
    item,
    pendingCount: nextList.length,
    ...(gatewayWarning ? { gatewayWarning } : {})
  };
}

/**
 * 捕获 AI 初稿 A 与用户手改终稿 B 的表达与结构差异，避免抽取具体业务数值，只记可迁移习惯线索。
 */
export function logPersonaEditDiff(
  root: string,
  payload: { scene: string; beforeText: string; afterText: string; cwd?: string }
): LogObservationResult {
  const before = String(payload.beforeText || "").trim();
  const after = String(payload.afterText || "").trim();
  if (!before || !after || before === after) {
    return {
      recorded: false,
      reason: "no_meaningful_diff",
      pendingCount: readPersonaInbox(root).length
    };
  }

  const deltaLen = after.length - before.length;
  if (Math.abs(deltaLen) < 6 && before.replace(/\s+/g, "") === after.replace(/\s+/g, "")) {
    return {
      recorded: false,
      reason: "whitespace_only_diff",
      pendingCount: readPersonaInbox(root).length
    };
  }

  const beforeLines = before.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const afterLines = after.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const afterSet = new Set(afterLines);
  const beforeSet = new Set(beforeLines);
  const removedSample = beforeLines.filter((l) => !afterSet.has(l)).slice(0, 2).join(" | ");
  const addedSample = afterLines.filter((l) => !beforeSet.has(l)).slice(0, 2).join(" | ");

  const ratioPct = Math.round(((after.length - before.length) / Math.max(1, before.length)) * 100);
  const trendLabel =
    ratioPct <= -20
      ? `用户精简删改了约 ${Math.abs(ratioPct)}% 篇幅`
      : ratioPct >= 25
        ? `用户补充细化了约 ${ratioPct}% 结构细节`
        : "用户微调了章节排版与措辞";

  const quote = redactObservationText(
    [trendLabel, removedSample ? `删去示例: ${removedSample}` : ""].filter(Boolean).join("；"),
    190
  );
  const summary = redactObservationText(
    addedSample ? `改后新增结构示例: ${addedSample}` : "基于 AI 初稿手动二次编辑保存",
    200
  );

  return logPersonaObservation(root, {
    signalType: "edit_diff",
    dimension: "communication",
    scene: payload.scene || "AI 改稿修订",
    userQuote: quote,
    contextSummary: summary,
    cwd: payload.cwd
  });
}

function safeGit(repoDir: string, args: string[]): string {
  try {
    return execFileSync("git", args, {
      cwd: repoDir,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
  } catch {
    return "";
  }
}

/**
 * 离线扫描用户本地 Git 代表项目，零门槛完成工具链与提交习惯冷启动采集。
 */
export function scanGitRepoHabits(
  root: string,
  repoDir: string
): { scannedCommits: number; queuedSignals: number; summary: string[] } {
  const absRepo = path.resolve(repoDir);
  if (!fs.existsSync(absRepo) || !fs.statSync(absRepo).isDirectory()) {
    throw new Error(`目标仓库目录不存在：${absRepo}`);
  }

  const stackSignals = detectWorkspaceStack(absRepo);
  const findings: Array<{ dimension: PersonaDimension; quote: string; context: string }> = [];
  const summary: string[] = [];

  if (fs.existsSync(path.join(absRepo, "pnpm-workspace.yaml")) || fs.existsSync(path.join(absRepo, "pnpm-lock.yaml"))) {
    findings.push({
      dimension: "stack",
      quote: "前端/TS Monorepo 优先采用 pnpm 进行包管理与工作区编排",
      context: `在项目 ${path.basename(absRepo)} 检测到 pnpm lock/workspace 配置`
    });
    summary.push("包管理器偏好：pnpm");
  }

  const tsCfgPath = path.join(absRepo, "tsconfig.json");
  if (fs.existsSync(tsCfgPath)) {
    const rawTs = fs.readFileSync(tsCfgPath, "utf8");
    if (/"strict"\s*:\s*true/.test(rawTs)) {
      findings.push({
        dimension: "stack",
        quote: "坚持 TypeScript strict 严格类型检查",
        context: `项目 ${path.basename(absRepo)} 的 tsconfig.json 启用了 strict: true`
      });
      summary.push("类型检查：TypeScript Strict");
    }
  }

  let scannedCommits = 0;
  if (fs.existsSync(path.join(absRepo, ".git"))) {
    const subjectsRaw = safeGit(absRepo, ["log", "-n", "40", "--pretty=format:%s"]);
    const subjects = subjectsRaw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    scannedCommits = subjects.length;

    if (subjects.length >= 3) {
      const conventionalChineseCount = subjects.filter((s) =>
        /^(feat|fix|refactor|perf|docs|style|test|chore)(\([^)]+\))?:\s*.*[\u4e00-\u9fff]/.test(s)
      ).length;
      if (conventionalChineseCount / subjects.length >= 0.5) {
        findings.push({
          dimension: "workflow",
          quote: "Git 提交采用 `type(scope): 中文摘要` 结构化提交规范",
          context: `最近 ${subjects.length} 次提交中有 ${conventionalChineseCount} 次符合中文 Conventional Commits`
        });
        summary.push("Commit 规范：中文 Conventional Commits");
      }

      const shortstatRaw = safeGit(absRepo, ["log", "-n", "30", "--shortstat", "--pretty=format:"]);
      const changedCounts = shortstatRaw
        .split(/\r?\n/)
        .map((l) => l.match(/(\d+)\s+files?\s+changed/))
        .filter((m): m is RegExpMatchArray => Boolean(m))
        .map((m) => Number(m[1]))
        .sort((a, b) => a - b);
      if (changedCounts.length >= 4) {
        const medianFiles = changedCounts[Math.floor(changedCounts.length / 2)];
        if (medianFiles <= 8) {
          findings.push({
            dimension: "workflow",
            quote: "偏好小步原子化提交与增量推送，避免大杂烩单次提交",
            context: `最近 ${changedCounts.length} 次提交每次修改文件数中位数为 ${medianFiles} 个`
          });
          summary.push(`提交粒度：原子小步（中位 ${medianFiles} 文件/次）`);
        }
      }
    }
  }

  if (stackSignals.length > 0 && findings.length === 0) {
    findings.push({
      dimension: "stack",
      quote: `主力项目常驻技术栈包含 ${stackSignals.slice(0, 5).join(" / ")}`,
      context: `从项目 ${path.basename(absRepo)} 探测到工具链信号`
    });
    summary.push(`技术栈：${stackSignals.slice(0, 5).join(" / ")}`);
  }

  let queuedSignals = 0;
  const sessionKey = `gitscan-${path.basename(absRepo)}`;
  for (const f of findings) {
    const res = logPersonaObservation(
      root,
      {
        signalType: "git_scan",
        dimension: f.dimension,
        scene: `仓库扫描 · ${path.basename(absRepo)}`,
        userQuote: f.quote,
        contextSummary: f.context,
        sessionKey,
        cwd: absRepo
      },
      { triggerBackgroundReflect: false }
    );
    if (res.recorded) queuedSignals += 1;
  }

  return { scannedCommits, queuedSignals, summary };
}

/** 自动发现当前工作区旁路及已监听目录中的本地 Git 代码仓库（免手动挑空文件夹） */
export function discoverLocalGitRepos(root: string): DiscoveredGitRepo[] {
  const absRoot = path.resolve(root);
  const candidates: string[] = [];

  try {
    let cwdCursor = process.cwd();
    for (let i = 0; i < 4; i += 1) {
      candidates.push(cwdCursor);
      const up = path.dirname(cwdCursor);
      if (!up || up === cwdCursor) break;
      cwdCursor = up;
    }
  } catch {
    // 忽略读取当前工作目录失败
  }

  try {
    const parent = path.dirname(absRoot);
    if (parent && fs.existsSync(parent)) {
      let checked = 0;
      for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
        candidates.push(path.join(parent, entry.name));
        checked += 1;
        if (checked >= 300) break;
      }
    }
  } catch {
    // 忽略父目录无权限异常
  }

  try {
    for (const wf of listWatchedFolders(absRoot)) {
      if (wf.dirPath) candidates.push(wf.dirPath);
    }
  } catch {
    // 忽略读取受监听文件夹失败
  }

  const seen = new Set<string>();
  const repos: DiscoveredGitRepo[] = [];
  const rootLower = absRoot.toLowerCase();

  for (const dir of candidates) {
    const absDir = path.resolve(dir);
    const key = absDir.toLowerCase();
    if (key === rootLower || seen.has(key)) continue;
    seen.add(key);
    try {
      if (fs.existsSync(path.join(absDir, ".git")) && fs.statSync(absDir).isDirectory()) {
        repos.push({ name: path.basename(absDir), path: absDir });
        if (repos.length >= 24) break;
      }
    } catch {
      // 忽略单目录权限异常
    }
  }

  return repos.sort((a, b) => a.name.localeCompare(b.name));
}
