/**
 * 渲染层本机 Agent 规则共享 SWR 缓存与预热中心：
 * - 启动时静默预热客户端列表与默认首项全文，切换至「Agent 规则」0ms 首帧直出
 * - 持久化至 localStorage，即便强制刷新（Ctrl+R）或重启也能瞬间恢复列表与图标，杜绝闪烁空态
 */
import type { AgentGlobalRuleEntry } from "@myvibe/core";
import { toIpcPlain } from "./ipcPlain.js";

const STORAGE_KEY = "myvibe:agent-rules-swr:v1";
const MAX_PERSISTED_CONTENTS = 8;
const MAX_PERSISTED_TEXT_LEN = 48_000;

interface PersistedSwrSnapshot {
  entries: AgentGlobalRuleEntry[];
  contents: Record<string, string>;
}

let cachedEntries: AgentGlobalRuleEntry[] = [];
const cachedContents = new Map<string, string>();
let inflightListPromise: Promise<AgentGlobalRuleEntry[]> | null = null;

function hydrateFromStorage(): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<PersistedSwrSnapshot>;
    if (Array.isArray(parsed.entries)) {
      cachedEntries = parsed.entries;
    }
    if (parsed.contents && typeof parsed.contents === "object") {
      for (const [k, v] of Object.entries(parsed.contents)) {
        if (typeof v === "string") cachedContents.set(k, v);
      }
    }
  } catch {
    // 忽略损坏缓存，回退异步拉取
  }
}

function persistToStorage(): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    const contentsObj: Record<string, string> = {};
    let kept = 0;
    for (const [id, text] of cachedContents.entries()) {
      if (kept >= MAX_PERSISTED_CONTENTS) break;
      if (text.length <= MAX_PERSISTED_TEXT_LEN) {
        contentsObj[id] = text;
        kept += 1;
      }
    }
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ entries: cachedEntries, contents: contentsObj })
    );
  } catch {
    // 存储配额不足时保留内存缓存
  }
}

hydrateFromStorage();

export function sortAgentRuleEntries(list: AgentGlobalRuleEntry[]): AgentGlobalRuleEntry[] {
  return [...list].sort(
    (a, b) =>
      Number(b.syncEnabled) - Number(a.syncEnabled) ||
      Number(b.fileExists && b.sizeBytes > 0) - Number(a.fileExists && a.sizeBytes > 0) ||
      Number(b.fileExists) - Number(a.fileExists) ||
      Number(b.clientInstalled) - Number(a.clientInstalled)
  );
}

export function getCachedAgentEntries(): AgentGlobalRuleEntry[] {
  return cachedEntries;
}

export function getCachedAgentContent(agentId: string): string | undefined {
  return cachedContents.get(agentId);
}

export function setCachedAgentContent(agentId: string, content: string): void {
  if (!agentId) return;
  cachedContents.set(agentId, content);
  persistToStorage();
}

export function updateCachedAgentEntry(entry: AgentGlobalRuleEntry): void {
  if (!entry?.id) return;
  const idx = cachedEntries.findIndex((e) => e.id === entry.id);
  if (idx >= 0) {
    cachedEntries = cachedEntries.map((e) => (e.id === entry.id ? entry : e));
  } else {
    cachedEntries = [...cachedEntries, entry];
  }
  persistToStorage();
}

export async function warmAgentRulesStore(
  opts: { forceRefresh?: boolean; refreshIcons?: boolean; skipPrefetch?: boolean } = {}
): Promise<AgentGlobalRuleEntry[]> {
  if (!opts.forceRefresh && !opts.refreshIcons && inflightListPromise) {
    return inflightListPromise;
  }

  const run = (async () => {
    const list = await window.myvibe.listAgentRuleFiles(
      opts.refreshIcons ? toIpcPlain({ forceRefresh: true }) : undefined
    );
    cachedEntries = list;
    persistToStorage();

    // 静默预取排名第一客户端的正文，切页时左右两栏同时零延迟就绪
    if (!opts.skipPrefetch) {
      const sorted = sortAgentRuleEntries(list);
      const first = sorted.find((e) => e.clientInstalled || e.fileExists) || sorted[0];
      if (first && (opts.refreshIcons || !cachedContents.has(first.id))) {
        void window.myvibe
          .readAgentRuleFile(first.id)
          .then((detail) => {
            if (!detail) return;
            updateCachedAgentEntry(detail.entry);
            setCachedAgentContent(detail.entry.id, detail.content);
          })
          .catch(() => {});
      }
    }

    return list;
  })();

  if (!opts.forceRefresh && !opts.refreshIcons) {
    inflightListPromise = run;
    void run.finally(() => {
      if (inflightListPromise === run) inflightListPromise = null;
    });
  }

  return run;
}
