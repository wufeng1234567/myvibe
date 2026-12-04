/**
 * 渲染层工作台共享 SWR 缓存与预热中心（内存 + localStorage）：
 * - 切页先同步读缓存首帧直出，再静默 `warm*` 刷新，杜绝空态闪烁
 * - 同一数据源并发预热合并为一个 in-flight Promise
 * - 超大快照不落盘（仅保留内存），避免撑爆 localStorage 配额
 * 注意：本文件只允许 `import type` 引入 `@myvibe/core` 类型，IPC 载荷统一经 `toIpcPlain` 包装。
 */
import type {
  BrickMeta,
  GatewayCatalogResult,
  NoteMeta,
  PersonaOverview,
  ProjectAgentRuleEntry,
  ProjectRuleFileKey,
  VaultAsset,
  VaultListFilters,
  WorkbenchStatus
} from "@myvibe/core";
import { toIpcPlain } from "./ipcPlain.js";

const MAX_PERSIST_CHARS = 600_000;

function readStorage(key: string): string | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // 配额不足或隐私模式：保留内存缓存即可
  }
}

interface SwrSlot<T> {
  get: () => T | null;
  set: (value: T) => void;
  clear: () => void;
  /** 合并并发拉取；forceRefresh 时绕过 in-flight 复用 */
  load: (fetcher: () => Promise<T>, forceRefresh?: boolean) => Promise<T>;
}

function createSlot<T>(storageKey: string, validate: (raw: unknown) => raw is T): SwrSlot<T> {
  let mem: T | null = null;
  let hydrated = false;
  let inflight: Promise<T> | null = null;

  const hydrate = (): void => {
    if (hydrated) return;
    hydrated = true;
    const raw = readStorage(storageKey);
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (validate(parsed)) mem = parsed;
    } catch {
      // 损坏缓存直接忽略，回退异步拉取
    }
  };

  const set = (value: T): void => {
    hydrated = true;
    mem = value;
    try {
      const text = JSON.stringify(value);
      writeStorage(storageKey, text.length <= MAX_PERSIST_CHARS ? text : null);
    } catch {
      // 不可序列化时仅保留内存
    }
  };

  return {
    get: () => {
      hydrate();
      return mem;
    },
    set,
    clear: () => {
      hydrated = true;
      mem = null;
      writeStorage(storageKey, null);
    },
    load: (fetcher, forceRefresh = false) => {
      if (!forceRefresh && inflight) return inflight;
      const run = fetcher().then((value) => {
        set(value);
        return value;
      });
      if (!forceRefresh) {
        inflight = run;
        const release = (): void => {
          if (inflight === run) inflight = null;
        };
        run.then(release, release);
      }
      return run;
    }
  };
}

const isObject = <T = Record<string, unknown>>(raw: unknown): raw is T =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw);
const isArray = <T>(raw: unknown): raw is T[] => Array.isArray(raw);

export interface WarmOptions {
  forceRefresh?: boolean;
}

// ───────── 工作台状态 ─────────
const statusSlot = createSlot<WorkbenchStatus>("myvibe:swr:status:v1", isObject<WorkbenchStatus>);

export function getCachedStatus(): WorkbenchStatus | null {
  return statusSlot.get();
}

export function warmWorkbenchStatus(opts: WarmOptions = {}): Promise<WorkbenchStatus> {
  return statusSlot.load(() => window.myvibe.getStatus(), opts.forceRefresh);
}

// ───────── 模型网关目录 ─────────
const gatewaySlot = createSlot<GatewayCatalogResult>(
  "myvibe:swr:gateway-catalog:v1",
  isObject<GatewayCatalogResult>
);

export function getCachedGatewayCatalog(): GatewayCatalogResult | null {
  return gatewaySlot.get();
}

export function warmGatewayCatalog(opts: WarmOptions = {}): Promise<GatewayCatalogResult> {
  return gatewaySlot.load(
    () => window.myvibe.listGatewayModels(opts.forceRefresh ? toIpcPlain({ forceRefresh: true }) : undefined),
    opts.forceRefresh
  );
}

/** 网关配置变更后丢弃旧目录，避免展示过期模型列表 */
export function invalidateGatewayCatalog(): void {
  gatewaySlot.clear();
}

// ───────── 文件台 ─────────
export interface CachedVaultItems {
  allTotal: number;
  items: VaultAsset[];
}

const vaultSlot = createSlot<CachedVaultItems>(
  "myvibe:swr:vault-items:v1",
  (r): r is CachedVaultItems => isObject(r) && Array.isArray(r.items)
);

export function getCachedVaultItems(): CachedVaultItems | null {
  return vaultSlot.get();
}

export function setCachedVaultItems(value: CachedVaultItems): void {
  vaultSlot.set(value);
}

/** 仅无筛选的全量列表写入缓存；带筛选请求照常返回但不污染缓存 */
export async function warmVaultItems(
  filters?: VaultListFilters,
  opts: WarmOptions = {}
): Promise<CachedVaultItems> {
  const hasFilter = Boolean(filters && Object.values(filters).some((v) => v !== undefined && v !== ""));
  if (hasFilter) {
    return window.myvibe.listVaultFiles(toIpcPlain(filters));
  }
  return vaultSlot.load(() => window.myvibe.listVaultFiles(), opts.forceRefresh);
}

// ───────── 笔记 ─────────
const notesSlot = createSlot<NoteMeta[]>("myvibe:swr:notes:v1", isArray<NoteMeta>);

export function getCachedNotes(): NoteMeta[] | null {
  return notesSlot.get();
}

export function setCachedNotes(value: NoteMeta[]): void {
  notesSlot.set(value);
}

export function warmNotes(opts: WarmOptions = {}): Promise<NoteMeta[]> {
  return notesSlot.load(() => window.myvibe.listNotes(), opts.forceRefresh);
}

// ───────── 积木 ─────────
const bricksSlot = createSlot<BrickMeta[]>("myvibe:swr:bricks:v1", isArray<BrickMeta>);

export function getCachedBricks(): BrickMeta[] | null {
  return bricksSlot.get();
}

export function setCachedBricks(value: BrickMeta[]): void {
  bricksSlot.set(value);
}

export function warmBricks(opts: WarmOptions = {}): Promise<BrickMeta[]> {
  return bricksSlot.load(() => window.myvibe.listBricks(), opts.forceRefresh);
}

// ───────── 画像总览 ─────────
const personaSlot = createSlot<PersonaOverview>("myvibe:swr:persona-overview:v1", isObject<PersonaOverview>);

export function getCachedPersonaOverview(): PersonaOverview | null {
  return personaSlot.get();
}

export function setCachedPersonaOverview(value: PersonaOverview): void {
  personaSlot.set(value);
}

export function warmPersonaOverview(opts: WarmOptions = {}): Promise<PersonaOverview> {
  return personaSlot.load(() => window.myvibe.getPersonaOverview(), opts.forceRefresh);
}

// ───────── 全部项目级规则 ─────────
const projectRulesSlot = createSlot<ProjectAgentRuleEntry[]>(
  "myvibe:swr:all-project-rules:v1",
  isArray<ProjectAgentRuleEntry>
);

export function getCachedAllProjectRules(): ProjectAgentRuleEntry[] | null {
  return projectRulesSlot.get();
}

export function warmAllProjectRules(opts: WarmOptions = {}): Promise<ProjectAgentRuleEntry[]> {
  return projectRulesSlot.load(() => window.myvibe.listAllProjectRuleFiles(), opts.forceRefresh);
}

// ───────── 最近访问 ─────────
const RECENT_VISITS_KEY = "myvibe:recent-visits:v1";
const MAX_RECENT_VISITS = 12;

export interface RecentVisitItem {
  uid: string;
  kind: "vault" | "note" | "brick" | "agent" | "project-rule";
  id: string;
  title: string;
  sub: string;
  badge?: string;
  repoPath?: string;
  fileKey?: ProjectRuleFileKey;
  visitedAt: number;
}

let recentVisits: RecentVisitItem[] | null = null;

function loadRecentVisits(): RecentVisitItem[] {
  if (recentVisits) return recentVisits;
  recentVisits = [];
  const raw = readStorage(RECENT_VISITS_KEY);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        recentVisits = (parsed as RecentVisitItem[])
          .filter((item) => item && typeof item.uid === "string" && typeof item.title === "string")
          .slice(0, MAX_RECENT_VISITS);
      }
    } catch {
      // 忽略损坏记录
    }
  }
  return recentVisits;
}

/** 记录一次访问：按 uid 去重并置顶，最多保留 12 条 */
export function recordRecentVisit(item: Omit<RecentVisitItem, "visitedAt">): void {
  if (!item.uid) return;
  const rest = loadRecentVisits().filter((v) => v.uid !== item.uid);
  recentVisits = [{ ...item, visitedAt: Date.now() }, ...rest].slice(0, MAX_RECENT_VISITS);
  writeStorage(RECENT_VISITS_KEY, JSON.stringify(recentVisits));
}

export function getRecentVisits(limit = 6): RecentVisitItem[] {
  return loadRecentVisits().slice(0, Math.max(0, limit));
}
