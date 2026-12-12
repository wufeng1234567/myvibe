/**
 * 文件台并发互斥锁与监听器内部路径自抑制守卫：
 * - 同一数据仓 (`root`) 内的文件复制、移动、新建与健康巡检串行化，彻底消除物理文件与 SQLite 状态的竞争窗口
 * - 对内部主动触发的磁盘写入/移动/删除登记短时抑制路径，避免 `fs.watch` 回环触发多余巡检或误报
 */
import path from "node:path";
import { normalizePathKey } from "../utils/fsAtomic.js";

const mutationQueues = new Map<string, Promise<void>>();
const suppressedPathExpiry = new Map<string, number>();

function pruneExpiredSuppressed(now = Date.now()): void {
  for (const [k, exp] of suppressedPathExpiry.entries()) {
    if (exp <= now) {
      suppressedPathExpiry.delete(k);
    }
  }
}

/** 对指定数据仓串行化执行变更操作，防止 refreshVaultHealth 与内部复制/移动交错执行 */
export async function withVaultMutationLock<T>(root: string, fn: () => Promise<T> | T): Promise<T> {
  const queueKey = normalizePathKey(root);
  const previous = mutationQueues.get(queueKey) ?? Promise.resolve();

  let releaseCurrent!: () => void;
  const currentDone = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const chained = previous.then(() => currentDone);
  mutationQueues.set(queueKey, chained);

  await previous;
  try {
    return await fn();
  } finally {
    releaseCurrent();
    if (mutationQueues.get(queueKey) === chained) {
      mutationQueues.delete(queueKey);
    }
  }
}

/** 登记内部操作即将触及的物理路径，在短时间窗口内抑制目录监听器的冗余触发 */
export function markInternalVaultFsPaths(paths: string[], ttlMs = 2500): void {
  const now = Date.now();
  if (suppressedPathExpiry.size > 256) {
    pruneExpiredSuppressed(now);
  }
  const expiresAt = now + Math.max(200, ttlMs);
  for (const p of paths) {
    const raw = String(p || "").trim();
    if (!raw) continue;
    const key = normalizePathKey(path.resolve(raw));
    const prev = suppressedPathExpiry.get(key) || 0;
    if (expiresAt > prev) {
      suppressedPathExpiry.set(key, expiresAt);
    }
  }
}

/** 检查监听到的物理事件路径是否源于刚刚执行的内部文件台操作 */
export function isSuppressedVaultFsPath(filePath: string): boolean {
  const raw = String(filePath || "").trim();
  if (!raw) return false;
  const now = Date.now();
  pruneExpiredSuppressed(now);
  const key = normalizePathKey(path.resolve(raw));
  const exp = suppressedPathExpiry.get(key);
  return typeof exp === "number" && exp > now;
}
