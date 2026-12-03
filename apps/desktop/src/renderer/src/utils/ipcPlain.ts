import { toRaw } from "vue";

/**
 * 递归剥离 Vue 响应式 Proxy 与不可克隆字段，
 * 确保传给 Electron `contextBridge`（Structured Clone）的载荷均为纯 JS 对象。
 */
export function toIpcPlain<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }

  const raw = toRaw(value);
  if (raw instanceof Date) {
    return new Date(raw.getTime()) as T;
  }
  if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
    return raw;
  }
  if (Array.isArray(raw)) {
    return raw.map((item) => toIpcPlain(item)) as T;
  }

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (entry === undefined || typeof entry === "function") continue;
    out[key] = toIpcPlain(entry);
  }
  return out as T;
}
