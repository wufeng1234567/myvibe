/**
 * 拾叶个人数据仓（`myvibe-data`）Git 状态检查与出口红灯门禁同步：
 * - 查询当前分支、脱敏后的远端地址、工作区未提交变更数与待推送 commit 数
 * - 一键推送前强制运行 `checkOutboundRedLight`，命中敏感告警立即硬阻断，绿灯后显式暂存安全目录并推送
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { DataRepoGitStatus, DataRepoGitSyncResult } from "../schemas/index.js";
import { checkOutboundRedLight } from "../security/scanner.js";
import { ensureDataRepoGitignore } from "./repoCommon.js";

const SAFE_DATA_REPO_STAGE_PATHS = [
  ".gitignore",
  "BRICKS_CATALOG.md",
  "NOTES_CATALOG.md",
  "CATALOG.md",
  "NOTES.md",
  "README.md",
  "bricks",
  "notes",
  "persona",
  "vault-notes"
];

function runGit(root: string, args: string[], timeout = 6000): { ok: boolean; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      timeout,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
    return { ok: true, stdout, stderr: "" };
  } catch (err) {
    const e = err as { stdout?: unknown; stderr?: unknown; message?: string };
    const stderr = String(e.stderr || e.message || "").trim();
    const stdout = String(e.stdout || "").trim();
    return { ok: false, stdout, stderr };
  }
}

function sanitizeRemoteUrl(raw: string): string {
  if (!raw) return "";
  return raw.replace(/^(https?:\/\/)([^/@\s]+)@/i, "$1");
}

/** 读取拾叶个人数据仓当前 Git 分支、远端与同步状态 */
export function getDataRepoGitStatus(root: string): DataRepoGitStatus {
  const absRoot = path.resolve(root);
  const empty: DataRepoGitStatus = {
    isGitRepo: false,
    rootPath: absRoot,
    branch: "",
    remoteUrl: "",
    dirtyCount: 0,
    aheadCount: 0,
    behindCount: 0,
    lastCommitAt: "",
    lastCommitSubject: ""
  };

  if (!fs.existsSync(path.join(absRoot, ".git"))) {
    return empty;
  }

  const branchRes = runGit(absRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = branchRes.ok ? branchRes.stdout : "main";

  const remoteRes = runGit(absRoot, ["remote", "get-url", "origin"]);
  const remoteUrl = remoteRes.ok ? sanitizeRemoteUrl(remoteRes.stdout) : "";

  const statusRes = runGit(absRoot, ["status", "--porcelain"]);
  const dirtyCount = statusRes.ok
    ? statusRes.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean).length
    : 0;

  let aheadCount = 0;
  let behindCount = 0;
  const aheadRes = runGit(absRoot, ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]);
  if (aheadRes.ok && aheadRes.stdout) {
    const parts = aheadRes.stdout.split(/\s+/);
    if (parts.length >= 2) {
      behindCount = Number(parts[0]) || 0;
      aheadCount = Number(parts[1]) || 0;
    }
  }

  let lastCommitAt = "";
  let lastCommitSubject = "";
  const logRes = runGit(absRoot, ["log", "-1", "--pretty=format:%cI\t%s"]);
  if (logRes.ok && logRes.stdout) {
    const tabIdx = logRes.stdout.indexOf("\t");
    if (tabIdx >= 0) {
      lastCommitAt = logRes.stdout.slice(0, tabIdx).trim();
      lastCommitSubject = logRes.stdout.slice(tabIdx + 1).trim();
    } else {
      lastCommitSubject = logRes.stdout;
    }
  }

  return {
    isGitRepo: true,
    rootPath: absRoot,
    branch,
    remoteUrl,
    dirtyCount,
    aheadCount,
    behindCount,
    lastCommitAt,
    lastCommitSubject
  };
}

/**
 * 经由出口红灯全量安检门禁后，显式暂存个人知识/画像目录、自动提交并推送到远端数据仓。
 */
export function syncDataRepoGit(
  root: string,
  opts: { commitMessage?: string } = {}
): DataRepoGitSyncResult {
  const absRoot = path.resolve(root);
  const report = checkOutboundRedLight(absRoot, { includeVaultCompanionNotes: true });

  if (!report.passed) {
    return {
      pushed: false,
      committed: false,
      redLightBlocked: true,
      report,
      status: getDataRepoGitStatus(absRoot),
      message: `红灯拦截：检测到 ${report.alerts.length} 项敏感内容，已中止提交与推送`
    };
  }

  const initialStatus = getDataRepoGitStatus(absRoot);
  if (!initialStatus.isGitRepo) {
    return {
      pushed: false,
      committed: false,
      redLightBlocked: false,
      report,
      status: initialStatus,
      message: "当前数据目录未初始化 Git 仓库"
    };
  }

  ensureDataRepoGitignore(absRoot);

  const stagePaths = SAFE_DATA_REPO_STAGE_PATHS.filter((rel) => {
    if (fs.existsSync(path.join(absRoot, rel))) return true;
    const tracked = runGit(absRoot, ["ls-files", "--", rel]);
    return Boolean(tracked.ok && tracked.stdout);
  });

  let committed = false;
  if (stagePaths.length > 0) {
    runGit(absRoot, ["add", "--", ...stagePaths]);
    const trackedDirs = ["bricks", "notes", "persona", "vault-notes"].filter((d) =>
      stagePaths.includes(d)
    );
    if (trackedDirs.length > 0) {
      runGit(absRoot, ["add", "-u", "--", ...trackedDirs]);
    }
    const diffRes = runGit(absRoot, ["diff", "--cached", "--quiet"]);
    if (!diffRes.ok) {
      const msg = String(opts.commitMessage || "").trim() || "chore(data): 同步拾叶个人知识与画像资产";
      const commitRes = runGit(absRoot, ["commit", "-m", msg, "--", ...stagePaths], 12_000);
      if (!commitRes.ok) {
        throw new Error(`提交个人数据仓失败：${commitRes.stderr || commitRes.stdout}`);
      }
      committed = true;
    }
  }

  const afterCommitStatus = getDataRepoGitStatus(absRoot);
  if (!afterCommitStatus.remoteUrl) {
    return {
      pushed: false,
      committed,
      redLightBlocked: false,
      report,
      status: afterCommitStatus,
      message: committed
        ? "已通过安检并本地提交（未配置远端 origin）"
        : "已通过安检，本地仓无新改动（未配置远端 origin）"
    };
  }

  if (!committed && afterCommitStatus.aheadCount === 0) {
    return {
      pushed: false,
      committed: false,
      redLightBlocked: false,
      report,
      status: afterCommitStatus,
      message: "已通过红灯安检，个人数据仓已是最新同步状态"
    };
  }

  const pushRes = runGit(absRoot, ["push"], 25_000);
  if (!pushRes.ok) {
    throw new Error(`推送远端数据仓失败：${pushRes.stderr || pushRes.stdout}`);
  }

  const finalStatus = getDataRepoGitStatus(absRoot);
  return {
    pushed: true,
    committed,
    redLightBlocked: false,
    report,
    status: finalStatus,
    message: committed ? "安检绿灯通过，已自动提交并推送到远端数据仓" : "安检绿灯通过，已推送本地待发提交至远端数据仓"
  };
}
