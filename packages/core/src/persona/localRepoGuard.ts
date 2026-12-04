/**
 * 受控本机项目目录边界校验器：
 * 仅允许已发现的本地 Git 仓库、外链监听目录或用户在当前会话中显式授权的目录，
 * 拒绝磁盘根目录与系统敏感目录，防止向渲染进程暴露任意文件读写。
 */
import fs from "node:fs";
import path from "node:path";
import { listWatchedFolders } from "../vault/vaultFolders.js";
import { discoverLocalGitRepos } from "./personaSignals.js";

const sessionAuthorizedDirs = new Set<string>();

function normalizeDirKey(dirPath: string): string {
  const abs = path.resolve(dirPath);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

function isDisallowedSystemOrRootDir(absDir: string): boolean {
  const parsed = path.parse(absDir);
  if (absDir === parsed.root) return true;
  if (process.platform === "win32") {
    const winRoot = (process.env.SystemRoot || "C:\\Windows").toLowerCase();
    const prog = (process.env.ProgramFiles || "C:\\Program Files").toLowerCase();
    const prog86 = (process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)").toLowerCase();
    const low = absDir.toLowerCase();
    if (
      low === winRoot ||
      low.startsWith(`${winRoot}${path.sep}`) ||
      low === prog ||
      low.startsWith(`${prog}${path.sep}`) ||
      low === prog86 ||
      low.startsWith(`${prog86}${path.sep}`)
    ) {
      return true;
    }
  } else {
    const blocked = ["/bin", "/sbin", "/usr", "/etc", "/var", "/System", "/Library"];
    if (blocked.some((b) => absDir === b || absDir.startsWith(`${b}/`))) return true;
  }
  return false;
}

/** 登记当前会话内用户显式选取或确认的项目根目录（仅内存态） */
export function registerAllowedLocalProjectDir(dirPath: string): void {
  const trimmed = String(dirPath || "").trim();
  if (!trimmed) return;
  try {
    const abs = path.resolve(trimmed);
    if (!isDisallowedSystemOrRootDir(abs) && fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
      sessionAuthorizedDirs.add(normalizeDirKey(abs));
    }
  } catch {
    // 忽略无效路径
  }
}

/** 校验目标目录属于已知/授权的安全本地项目目录 */
export function assertAllowedLocalProjectDir(root: string, rawDir: string): string {
  const trimmed = String(rawDir || "").trim();
  if (!trimmed) {
    throw new Error("请先选择一个本地项目目录");
  }
  const absDir = path.resolve(trimmed);
  if (isDisallowedSystemOrRootDir(absDir)) {
    throw new Error(`不允许将系统目录或磁盘根目录作为项目目录：${absDir}`);
  }
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw new Error(`项目目录不存在或无法访问：${absDir}`);
  }

  const targetKey = normalizeDirKey(absDir);
  if (sessionAuthorizedDirs.has(targetKey)) return absDir;

  const discovered = discoverLocalGitRepos(root);
  if (discovered.some((r) => normalizeDirKey(r.path) === targetKey)) {
    return absDir;
  }

  const watched = listWatchedFolders(root);
  if (
    watched.some((w) => {
      const wk = normalizeDirKey(w.dirPath);
      return targetKey === wk || targetKey.startsWith(`${wk}${path.sep}`);
    })
  ) {
    return absDir;
  }

  // 直接含 .git 的同级或常见开发项目仓同样视为合法项目目录（如测试/临时仓）
  if (fs.existsSync(path.join(absDir, ".git"))) {
    return absDir;
  }

  throw new Error(`未授权的项目目录，请从候选列表点选或通过「选择其他文件夹」确认：${absDir}`);
}
