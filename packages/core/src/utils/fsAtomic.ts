/**
 * 零业务依赖的底层文件系统原子读写与跨平台路径规范化原语：
 * - `normalizePathKey`：跨平台大小写感知路径比较键（Windows 下统一转小写）
 * - `writeFileAtomicSync`：唯一随机后缀 `.tmp` + Windows `EPERM`/`EBUSY` 退避重试 + 异常残留清理
 * - `readTailUtf8`：按字节尾窗截取大体积 JSONL / 日志文本并自动对齐首行换行符
 * - `isDisallowedSystemOrRootDir`：拦截磁盘根目录及操作系统核心目录写入
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** 生成跨平台一致的绝对路径比较键（Windows 下不区分大小写） */
export function normalizePathKey(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function sleepSync(delayMs: number): void {
  if (delayMs <= 0) return;
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
    return;
  } catch {
    const end = Date.now() + delayMs;
    while (Date.now() < end) {
      // 仅在 SharedArrayBuffer 不可用的受限宿主中退化为短自旋
    }
  }
}

/**
 * 原子覆写本地文件：
 * 使用 `${fp}.${pid}.${now}.${rand}.tmp` 杜绝同进程并发撞名，
 * 针对 Windows 外部编辑器/杀毒扫描瞬时句柄占用（EPERM/EACCES/EBUSY）做短暂重试，并在失败时兜底清理临时文件。
 */
export function writeFileAtomicSync(filePath: string, data: string | Uint8Array): void {
  const target = path.resolve(filePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const rand = crypto.randomBytes(4).toString("hex");
  const tmpPath = `${target}.${process.pid}.${Date.now()}.${rand}.tmp`;
  try {
    if (typeof data === "string") {
      fs.writeFileSync(tmpPath, data, "utf8");
    } else {
      fs.writeFileSync(tmpPath, data);
    }

    const maxAttempts = process.platform === "win32" ? 4 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        fs.renameSync(tmpPath, target);
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        const retryable =
          process.platform === "win32" && (code === "EPERM" || code === "EACCES" || code === "EBUSY");
        if (!retryable || attempt === maxAttempts - 1) {
          throw err;
        }
        sleepSync(15 * (attempt + 1));
      }
    }
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // 忽略清理失败
    }
    throw err;
  }
}

/**
 * 从文本文件末尾读取最多 `maxBytes` 的 UTF-8 尾窗内容；
 * 若发生截断则自动跳过首段残缺半行，保证返回的多行记录（如 JSONL）行首完整。
 */
export function readTailUtf8(filePath: string, maxBytes: number, knownSize?: number): string {
  const size = typeof knownSize === "number" ? knownSize : fs.statSync(filePath).size;
  if (size <= 0 || maxBytes <= 0) return "";
  const start = Math.max(0, size - maxBytes);
  const len = size - start;
  if (len <= 0) return "";
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(len);
    const bytesRead = fs.readSync(fd, buf, 0, len, start);
    let text = buf.subarray(0, bytesRead).toString("utf8");
    if (start > 0) {
      const nl = text.indexOf("\n");
      if (nl >= 0) text = text.slice(nl + 1);
    }
    return text;
  } finally {
    fs.closeSync(fd);
  }
}

/** 判断目标绝对目录是否为磁盘根目录或操作系统核心敏感目录 */
export function isDisallowedSystemOrRootDir(absDir: string): boolean {
  const resolved = path.resolve(absDir);
  const parsed = path.parse(resolved);
  if (resolved === parsed.root) return true;
  if (process.platform === "win32") {
    const winRoot = (process.env.SystemRoot || "C:\\Windows").toLowerCase();
    const prog = (process.env.ProgramFiles || "C:\\Program Files").toLowerCase();
    const prog86 = (process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)").toLowerCase();
    const low = resolved.toLowerCase();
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
    if (blocked.some((b) => resolved === b || resolved.startsWith(`${b}/`))) return true;
  }
  return false;
}
