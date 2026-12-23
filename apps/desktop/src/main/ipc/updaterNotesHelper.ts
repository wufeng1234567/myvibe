/**
 * 自动更新纯函数工具：发布说明拆行清洗（防 XSS）、友好中文错误与字节/速度格式化。
 */

const MAX_NOTE_LINES = 40;
const MAX_LINE_LENGTH = 300;

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&");
}

function extractRawNotes(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "note" in item) {
          const note = (item as { note?: unknown }).note;
          return typeof note === "string" ? note : "";
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

/**
 * 将字符串或 electron-updater ReleaseNoteInfo[] 拆为干净的纯文本条目：
 * 保留 Markdown 换行/列表与 HTML <li>/<p>/<br> 结构，剥离全部 HTML 标签（最多 40 条）。
 */
export function normalizeReleaseNoteLines(raw: unknown): string[] {
  const source = extractRawNotes(raw);
  if (!source) return [];
  const withBreaks = source
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\s*li\b[^>]*>/gi, "\n- ")
    .replace(/<\s*\/\s*li\s*>/gi, "\n")
    .replace(/<\s*\/?\s*(?:p|div|ul|ol|h[1-6]|tr|section|article)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  const decoded = decodeBasicEntities(withBreaks);
  const lines: string[] = [];
  for (const rawLine of decoded.split(/\r?\n/)) {
    const line = rawLine.replace(/[\t \u00a0]+/g, " ").trim();
    if (!line || line === "-") continue;
    lines.push(line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH - 1)}…` : line);
    if (lines.length >= MAX_NOTE_LINES) break;
  }
  return lines;
}

/** 将底层 electron-updater / 网络错误转换为简洁可读的中文提示 */
export function friendlyUpdateError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : err && typeof err === "object" && "message" in err
        ? String((err as { message?: unknown }).message ?? "")
        : String(err ?? "");
  const msg = raw.trim();
  if (!msg || msg === "undefined" || msg === "null") {
    return "检查更新失败，请稍后重试或前往下载页手动获取";
  }
  if (/ERR_INTERNET_DISCONNECTED|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EAI_AGAIN|ERR_NETWORK|ERR_PROXY|net::/i.test(msg)) {
    return "无法连接 GitHub 更新服务器，请检查网络或代理后重试，也可前往下载页手动下载";
  }
  if (/404|Cannot find latest\.yml|No published versions|no matching release/i.test(msg)) {
    return "暂未检测到可用更新清单（latest.yml），新版本可能尚未发布完成，请稍后重试";
  }
  if (/sha512|checksum|integrity|hash mismatch/i.test(msg)) {
    return "安装包完整性校验失败，请重试下载或前往下载页手动获取";
  }
  if (/ENOSPC|no space left/i.test(msg)) {
    return "磁盘剩余空间不足，请清理磁盘后再重试更新";
  }
  if (/EPERM|EACCES|access (?:is )?denied|permission denied/i.test(msg)) {
    return "没有写入权限，请以管理员身份运行或前往下载页手动安装";
  }
  if (/signature|certificate|签名|证书/i.test(msg)) {
    return "安装包签名验证异常，建议前往官方下载页核对后手动下载";
  }
  return msg.length > 160 ? `${msg.slice(0, 160)}…` : msg;
}

/**
 * 格式化字节数（或速度，传 perSecond=true 时追加 /s）。
 * 非法值/负数返回空字符串，0 返回 "0 B"（速度为 "0 B/s"）。
 */
export function formatBytes(n: unknown, perSecond = false): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "";
  const suffix = perSecond ? "/s" : "";
  if (n === 0) return `0 B${suffix}`;
  const units: Array<{ limit: number; unit: string }> = [
    { limit: 1024 ** 3, unit: "GB" },
    { limit: 1024 ** 2, unit: "MB" },
    { limit: 1024, unit: "KB" }
  ];
  for (const { limit, unit } of units) {
    if (n >= limit) {
      const val = n / limit;
      const digits = val >= 100 ? 0 : 1;
      return `${Number(val.toFixed(digits))} ${unit}${suffix}`;
    }
  }
  return `${Math.round(n)} B${suffix}`;
}
