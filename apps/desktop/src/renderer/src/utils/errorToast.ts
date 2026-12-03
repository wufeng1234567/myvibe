/**
 * 渲染层 IPC 异常清洗与统一 Toast 捕获封装：
 * 剥离 Electron 远程调用前缀，并将常见核心校验英文异常翻译为易读中文提示。
 */
export type NotifyFn = (msg: string, isError?: boolean) => void;

const ERROR_TRANSLATIONS: Array<[RegExp, string]> = [
  [/Invalid brick id/i, "代码轮子标识格式不规范，请使用小写英文双段格式（如 utils/my-helper）"],
  [/Invalid note id/i, "笔记标识格式不规范，请使用小写英文双段格式（如 pitfalls/my-bug）"],
  [/summary must be a non-empty string/i, "请填写一句话摘要"],
  [/brickMd must be a non-empty string/i, "请填写代码轮子说明正文"],
  [/content must be a non-empty Markdown string/i, "请填写笔记 Markdown 正文"],
  [/files must be a non-empty array/i, "请至少保留一个源码文件"],
  [/Invalid relative file path/i, "源码相对路径不合法（禁止绝对路径或 .. 上级目录）"],
  [/Duplicate relative file path/i, "存在重复的源码文件路径"],
  [/object could not be cloned/i, "跨进程参数序列化失败（包含不可克隆的代理对象）"]
];

export function formatIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, "").trim();
  for (const [pattern, zhMsg] of ERROR_TRANSLATIONS) {
    if (pattern.test(cleaned)) {
      return zhMsg;
    }
  }
  return cleaned || "操作失败";
}

export async function runWithErrorToast<T>(
  notify: NotifyFn,
  fn: () => Promise<T>
): Promise<T | undefined> {
  try {
    return await fn();
  } catch (err) {
    notify(formatIpcError(err), true);
    return undefined;
  }
}
