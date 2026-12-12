/**
 * 导出页纯函数工具：目录键归一化、Git 远端地址脱敏/压缩、同步状态徽标与时间格式化。
 * 不依赖 Vue / Electron / DOM 运行时，便于单测与跨组件复用。
 */

/** Git 状态徽标所需的最小字段（与 @myvibe/core 的 DataRepoGitStatus 结构兼容）。 */
export interface GitStatusLike {
  isGitRepo: boolean;
  dirtyCount: number;
  aheadCount: number;
}

export type GitBadgeTone = "ok" | "warn" | "";

/** 归一化目录路径：去首尾空白与末尾分隔符并小写，用于「是否已监听」比对。 */
export function normalizeDirKey(dirPath: string): string {
  return dirPath.trim().replace(/[\\/]+$/, "").toLowerCase();
}

/** 移除 http(s) 远端 URL 中的 user:token@ 凭据段，避免在界面泄露。 */
export function sanitizeRemoteUrl(raw: string): string {
  if (!raw) return "";
  return raw.replace(/^(https?:\/\/)([^/@\s]+)@/i, "$1").trim();
}

/** 将（已脱敏的）远端 URL 压缩成 `host/owner/repo` 形式的短标签。 */
export function compactRemoteLabel(sanitizedUrl: string): string {
  if (!sanitizedUrl) return "";
  return sanitizedUrl
    .replace(/^https?:\/\//i, "")
    .replace(/^ssh:\/\//i, "")
    .replace(/^git@([^:]+):/i, "$1/")
    .replace(/\.git$/i, "");
}

/** 根据 Git 状态计算卡片徽标文案与色调。 */
export function buildGitStatusBadge(status: GitStatusLike | null): { text: string; tone: GitBadgeTone } {
  if (!status) return { text: "读取中…", tone: "" };
  if (!status.isGitRepo) return { text: "未建仓", tone: "warn" };
  if (status.dirtyCount > 0) return { text: `${status.dirtyCount} 未提交`, tone: "warn" };
  if (status.aheadCount > 0) return { text: `待推 ${status.aheadCount}`, tone: "warn" };
  return { text: "已同步", tone: "ok" };
}

/** ISO 时间 → 本地 24 小时制文案；空值显示「尚未同步」，非法值原样返回。 */
export function formatSyncTime(iso: string): string {
  if (!iso) return "尚未同步";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", { hour12: false });
}
