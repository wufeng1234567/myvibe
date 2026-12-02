/**
 * 渲染层 IPC 异常清洗与统一 Toast 捕获封装：剥离 Electron 远程调用前缀并向用户呈现可读错误提示。
 */
export type NotifyFn = (msg: string, isError?: boolean) => void;

export function formatIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, "").trim() || "操作失败";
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
