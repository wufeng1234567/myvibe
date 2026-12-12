/**
 * 外链目录轻量后台文件监听服务：
 * - 对已入库的外部文件夹启用防抖监听（默认 900ms 合并批量变更）
 * - 复用 `vaultCommon` 的 `SKIP_SCAN_DIRS` 与 `isSkippedNoiseFile`，杜绝构建目录分叉引发高频误触发
 * - 自动挂载 `registerDbCloseCleanup` 确保单测与主进程退出时不残留 `fs.FSWatcher` 句柄
 */
import fs from "node:fs";
import path from "node:path";
import { registerDbCloseCleanup } from "../db/database.js";
import type { VaultHealthReport } from "../schemas/index.js";
import { normalizePathKey } from "../utils/fsAtomic.js";
import { SKIP_SCAN_DIRS, isSkippedNoiseFile } from "./vaultCommon.js";
import { refreshVaultHealth } from "./vaultCrudAndHealth.js";
import { listWatchedFolders } from "./vaultFolders.js";
import { isSuppressedVaultFsPath } from "./vaultSyncGuard.js";

const SKIP_SCAN_DIRS_LOWER = new Set([...SKIP_SCAN_DIRS].map((d) => d.toLowerCase()));

function shouldIgnoreWatchedEventPath(relPath: string): boolean {
  const segments = relPath.split(/[\\/]+/).filter(Boolean);
  for (const seg of segments) {
    if (SKIP_SCAN_DIRS_LOWER.has(seg.toLowerCase())) return true;
  }
  const base = segments[segments.length - 1] || path.basename(relPath);
  return isSkippedNoiseFile(base);
}

export interface VaultFolderWatcherHandle {
  refreshWatchers: () => void;
  stop: () => void;
}

export function startVaultFolderWatcher(
  root: string,
  onSynced?: (report: VaultHealthReport) => void
): VaultFolderWatcherHandle {
  const watchers = new Map<string, fs.FSWatcher>();
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let syncing = false;
  let rerunPending = false;

  const triggerSync = () => {
    if (stopped) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      void runSync();
    }, 900);
  };

  const runSync = async () => {
    if (stopped) return;
    if (syncing) {
      rerunPending = true;
      return;
    }
    syncing = true;
    try {
      const report = await refreshVaultHealth(root);
      if (!stopped && ((report.added || 0) > 0 || report.reindexed > 0 || report.missing > 0)) {
        onSynced?.(report);
      }
    } catch {
      // 监听期单次同步异常不崩溃主进程
    } finally {
      syncing = false;
      if (rerunPending && !stopped) {
        rerunPending = false;
        triggerSync();
      }
    }
  };

  const refreshWatchers = () => {
    if (stopped) return;
    let enabledDirs: string[] = [];
    try {
      enabledDirs = listWatchedFolders(root)
        .filter((f) => f.enabled)
        .map((f) => path.resolve(f.dirPath));
    } catch {
      return;
    }

    const activeSet = new Set(enabledDirs.map((d) => normalizePathKey(d)));

    for (const [key, w] of watchers.entries()) {
      if (!activeSet.has(key)) {
        try {
          w.close();
        } catch {
          // Ignore
        }
        watchers.delete(key);
      }
    }

    for (const dir of enabledDirs) {
      const key = normalizePathKey(dir);
      if (watchers.has(key)) continue;
      if (!fs.existsSync(dir)) continue;

      try {
        const stat = fs.statSync(dir);
        if (!stat.isDirectory()) continue;
        // 避免误监听磁盘根目录导致操作系统句柄耗尽
        if (path.dirname(dir) === dir) continue;

        const w = fs.watch(dir, { recursive: true }, (_eventType, filename) => {
          const fname = filename ? String(filename) : "";
          if (fname) {
            if (shouldIgnoreWatchedEventPath(fname)) {
              return;
            }
            const absEventPath = path.resolve(dir, fname);
            if (isSuppressedVaultFsPath(absEventPath)) {
              return;
            }
          }
          triggerSync();
        });
        w.on("error", () => {
          try {
            w.close();
          } catch {
            // Ignore
          }
          watchers.delete(key);
        });
        watchers.set(key, w);
      } catch {
        // 某些受限目录不支持 recursive watch 时跳过实时监听，保留手动巡检兜底
      }
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    for (const w of watchers.values()) {
      try {
        w.close();
      } catch {
        // Ignore
      }
    }
    watchers.clear();
    unregister();
  };

  const unregister = registerDbCloseCleanup(stop);
  refreshWatchers();

  return { refreshWatchers, stop };
}
