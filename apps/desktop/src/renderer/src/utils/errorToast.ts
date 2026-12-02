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
