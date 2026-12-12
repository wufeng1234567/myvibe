/**
 * 开发者画像与会话流磁盘监听控制器：
 * - 严格白名单过滤监听目标，规避 Windows 父目录事件与图标缓存引发的热重载风暴
 * - 防抖汇总规则同步与渲染进程/托盘状态刷新通知，退出前可安全关闭全部句柄
 */
import fs from "node:fs";
import path from "node:path";
import { ensurePersonaInitialized, syncPersonaToRuleFiles } from "@myvibe/core";

const ROOT_PERSONA_WATCH_FILES = new Set([
  "persona-config.json",
  "persona-inbox.jsonl",
  "persona-runtime.json",
  "persona-last-trace.json"
]);

export interface PersonaWatchersHandle {
  stop: () => void;
}

/** 启动画像目录与会话流文件监听，并在 250ms 防抖窗口后同步规则文件及通知订阅方 */
export function startPersonaWatchers(
  root: string,
  onPersonaChanged: () => void
): PersonaWatchersHandle {
  const watchers: fs.FSWatcher[] = [];
  let notifyTimer: NodeJS.Timeout | undefined;
  let pendingRuleSync = false;

  try {
    ensurePersonaInitialized(root);
  } catch {
    return { stop: () => {} };
  }

  const notifyRenderer = (shouldSyncRules: boolean) => {
    if (shouldSyncRules) pendingRuleSync = true;
    if (notifyTimer) clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => {
      const runSync = pendingRuleSync;
      pendingRuleSync = false;
      if (runSync) {
        syncPersonaToRuleFiles(root);
      }
      onPersonaChanged();
    }, 250);
  };

  // 严格白名单过滤：Windows 父目录 watch 会收到子目录名（如 persona-streams），且图标缓存文件不得触发画像热重载闭环
  const targets: Array<{
    dir: string;
    filter: (name: string) => boolean;
    shouldSyncRules: (name: string) => boolean;
  }> = [
    {
      dir: root,
      filter: (name) => ROOT_PERSONA_WATCH_FILES.has(name.toLowerCase()),
      shouldSyncRules: (name) => name.toLowerCase() === "persona-config.json"
    },
    {
      dir: path.join(root, "persona"),
      filter: (name) => Boolean(name) && !name.toLowerCase().includes(".tmp"),
      shouldSyncRules: () => true
    },
    {
      dir: path.join(root, "persona-streams"),
      filter: (name) => {
        const lower = name.toLowerCase();
        return lower.endsWith(".json") && lower !== "agent-icons-cache.json" && !lower.includes(".tmp");
      },
      shouldSyncRules: () => false
    }
  ];

  for (const t of targets) {
    if (!fs.existsSync(t.dir)) continue;
    try {
      const watcher = fs.watch(t.dir, (_evt, filename) => {
        const name = filename ? path.basename(String(filename)) : "";
        if (!name || !t.filter(name)) return;
        notifyRenderer(t.shouldSyncRules(name));
      });
      watchers.push(watcher);
    } catch {
      // 忽略极端平台不支持监听单个目录的情况
    }
  }

  return {
    stop: () => {
      if (notifyTimer) {
        clearTimeout(notifyTimer);
        notifyTimer = undefined;
      }
      for (const w of watchers) {
        try {
          w.close();
        } catch {
          // 忽略关闭异常
        }
      }
      watchers.length = 0;
    }
  };
}
