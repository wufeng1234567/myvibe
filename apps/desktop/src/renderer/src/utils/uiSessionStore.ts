/**
 * 渲染层跨重启「离开前画面」会话状态同步器：
 * - 首帧通过 Preload 同步读取主进程 `desktop-ui-state.json`（降级回读 `localStorage` 与历史独立键值）
 * - 任意侧边栏伸缩、分栏调宽、页签与详情/筛选切换实时合并写入 `localStorage` 并防抖落盘到数据仓
 * - 窗口关闭（`beforeunload`）同步冲刷未落盘补丁，切页/隐藏（`visibilitychange`）走异步 IPC 避免阻塞主线程
 */
import type {
  DesktopTabId,
  DesktopUiSessionPatch,
  DesktopUiSessionState
} from "../../../shared/uiSessionState.js";
import { toIpcPlain } from "./ipcPlain.js";

const STORAGE_KEY = "myvibe:desktop-ui-state:v1";
const LEGACY_SIDEBAR_COLLAPSED_KEY = "myvibe:sidebar-collapsed";
const LEGACY_SIDEBAR_WIDTH_KEY = "myvibe:sidebar-width";
const LEGACY_AGENTS_SCOPE_KEY = "myvibe:agent-rules:scope";
const LEGACY_AGENTS_REPO_KEY = "myvibe:agent-rules:repo";
const LEGACY_NOTES_MODE_KEY = "myvibe:notes:editor-mode";

const VALID_TABS = new Set<DesktopTabId>([
  "vault",
  "bricks",
  "notes",
  "practice",
  "interview",
  "quiz",
  "persona",
  "agents",
  "ai",
  "export"
]);

let inMemoryState: DesktopUiSessionState = { version: 1 };
let pendingDiskPatch: DesktopUiSessionPatch = {};
let flushTimer: number | undefined;
let unloadBound = false;

function mergeClientSection<T extends Record<string, unknown>>(
  prev: T | undefined,
  patch: Partial<T> | undefined
): T | undefined {
  if (!patch || typeof patch !== "object") return prev;
  const merged = { ...(prev || {}), ...patch } as Record<string, unknown>;
  for (const [k, v] of Object.entries(merged)) {
    if (v === undefined) delete merged[k];
  }
  return Object.keys(merged).length > 0 ? (merged as T) : undefined;
}

function mergeClientUiState(
  base: DesktopUiSessionState,
  patch: DesktopUiSessionPatch
): DesktopUiSessionState {
  const next: DesktopUiSessionState = { ...base, version: 1 };

  if (patch.activeTab && VALID_TABS.has(patch.activeTab)) {
    next.activeTab = patch.activeTab;
  }
  if (patch.theme === "light" || patch.theme === "dark") {
    next.theme = patch.theme;
  }
  if (typeof patch.sidebarCollapsed === "boolean") {
    next.sidebarCollapsed = patch.sidebarCollapsed;
  }
  if (patch.sidebarWidth === null) {
    delete next.sidebarWidth;
  } else if (typeof patch.sidebarWidth === "number" && Number.isFinite(patch.sidebarWidth)) {
    next.sidebarWidth = Math.round(patch.sidebarWidth);
  }

  if (patch.clearPaneWidths) {
    delete next.paneWidths;
  } else if (patch.paneWidths) {
    const mergedPanes: Record<string, number> = { ...(next.paneWidths || {}) };
    for (const [k, v] of Object.entries(patch.paneWidths)) {
      if (v === null) delete mergedPanes[k];
      else if (typeof v === "number" && Number.isFinite(v)) mergedPanes[k] = Math.round(v);
    }
    if (Object.keys(mergedPanes).length > 0) next.paneWidths = mergedPanes;
    else delete next.paneWidths;
  }

  if (patch.scrollPositions) {
    const mergedScrolls: Record<string, number> = { ...(next.scrollPositions || {}) };
    for (const [k, v] of Object.entries(patch.scrollPositions)) {
      if (v === null || v === 0) delete mergedScrolls[k];
      else if (typeof v === "number" && Number.isFinite(v) && v > 0) mergedScrolls[k] = Math.round(v);
    }
    if (Object.keys(mergedScrolls).length > 0) next.scrollPositions = mergedScrolls;
    else delete next.scrollPositions;
  }

  const vault = mergeClientSection(next.vault as Record<string, unknown> | undefined, patch.vault);
  if (vault) next.vault = vault;
  const bricks = mergeClientSection(next.bricks as Record<string, unknown> | undefined, patch.bricks);
  if (bricks) next.bricks = bricks;
  const notes = mergeClientSection(next.notes as Record<string, unknown> | undefined, patch.notes);
  if (notes) next.notes = notes;
  const practice = mergeClientSection(next.practice as Record<string, unknown> | undefined, patch.practice);
  if (practice) next.practice = practice;
  const quiz = mergeClientSection(next.quiz as Record<string, unknown> | undefined, patch.quiz);
  if (quiz) next.quiz = quiz;
  const interview = mergeClientSection(next.interview as Record<string, unknown> | undefined, patch.interview);
  if (interview) next.interview = interview;
  const persona = mergeClientSection(next.persona as Record<string, unknown> | undefined, patch.persona);
  if (persona) next.persona = persona;
  const agents = mergeClientSection(next.agents as Record<string, unknown> | undefined, patch.agents);
  if (agents) next.agents = agents;
  const ai = mergeClientSection(next.ai as Record<string, unknown> | undefined, patch.ai);
  if (ai) next.ai = ai;

  return next;
}

function mergePatchQueue(
  prev: DesktopUiSessionPatch,
  incoming: DesktopUiSessionPatch
): DesktopUiSessionPatch {
  const next: DesktopUiSessionPatch = { ...prev };
  if (incoming.activeTab !== undefined) next.activeTab = incoming.activeTab;
  if (incoming.theme !== undefined) next.theme = incoming.theme;
  if (incoming.sidebarCollapsed !== undefined) next.sidebarCollapsed = incoming.sidebarCollapsed;
  if (incoming.sidebarWidth !== undefined) next.sidebarWidth = incoming.sidebarWidth;

  if (incoming.clearPaneWidths) {
    next.clearPaneWidths = true;
    delete next.paneWidths;
  } else if (incoming.paneWidths) {
    next.paneWidths = { ...(prev.paneWidths || {}), ...incoming.paneWidths };
  }

  if (incoming.vault) next.vault = { ...(prev.vault || {}), ...incoming.vault };
  if (incoming.bricks) next.bricks = { ...(prev.bricks || {}), ...incoming.bricks };
  if (incoming.scrollPositions) {
    next.scrollPositions = { ...(prev.scrollPositions || {}), ...incoming.scrollPositions };
  }
  if (incoming.notes) next.notes = { ...(prev.notes || {}), ...incoming.notes };
  if (incoming.practice) next.practice = { ...(prev.practice || {}), ...incoming.practice };
  if (incoming.quiz) next.quiz = { ...(prev.quiz || {}), ...incoming.quiz };
  if (incoming.interview) next.interview = { ...(prev.interview || {}), ...incoming.interview };
  if (incoming.persona) next.persona = { ...(prev.persona || {}), ...incoming.persona };
  if (incoming.agents) next.agents = { ...(prev.agents || {}), ...incoming.agents };
  if (incoming.ai) next.ai = { ...(prev.ai || {}), ...incoming.ai };

  return next;
}

function readLegacyFallbackPatch(): DesktopUiSessionPatch {
  const patch: DesktopUiSessionPatch = {};
  try {
    if (typeof window === "undefined" || !window.localStorage) return patch;
    const sc = window.localStorage.getItem(LEGACY_SIDEBAR_COLLAPSED_KEY);
    if (sc === "1" || sc === "0") {
      patch.sidebarCollapsed = sc === "1";
    }
    const sw = Number(window.localStorage.getItem(LEGACY_SIDEBAR_WIDTH_KEY));
    if (Number.isFinite(sw) && sw > 0) {
      patch.sidebarWidth = Math.round(sw);
    }
    const paneWidths: Record<string, number> = {};
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith("myvibe:pane-width:")) {
        const w = Number(window.localStorage.getItem(k));
        if (Number.isFinite(w) && w > 0) paneWidths[k] = Math.round(w);
      }
    }
    if (Object.keys(paneWidths).length > 0) patch.paneWidths = paneWidths;

    const agScope = window.localStorage.getItem(LEGACY_AGENTS_SCOPE_KEY);
    const agRepo = window.localStorage.getItem(LEGACY_AGENTS_REPO_KEY);
    if (agScope === "global" || agScope === "project" || agRepo) {
      patch.agents = {
        ...(agScope === "global" || agScope === "project" ? { scopeMode: agScope } : {}),
        ...(agRepo ? { selectedRepoPath: agRepo } : {})
      };
    }

    const noteMode = window.localStorage.getItem(LEGACY_NOTES_MODE_KEY);
    if (noteMode === "edit" || noteMode === "split" || noteMode === "preview") {
      patch.notes = { editorMode: noteMode };
    }
  } catch {
    // 忽略读取历史 localStorage 键异常
  }
  return patch;
}

function writeLocalSnapshot(state: DesktopUiSessionState): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 忽略存储限额异常
  }
}

function mergeLegacyFallback(state: DesktopUiSessionState): DesktopUiSessionState {
  const legacy = readLegacyFallbackPatch();
  if (state.sidebarCollapsed === undefined && legacy.sidebarCollapsed !== undefined) {
    state.sidebarCollapsed = legacy.sidebarCollapsed;
  }
  if (state.sidebarWidth === undefined && typeof legacy.sidebarWidth === "number") {
    state.sidebarWidth = legacy.sidebarWidth;
  }
  if (legacy.paneWidths) {
    const cleanLegacyPanes: Record<string, number> = {};
    for (const [k, v] of Object.entries(legacy.paneWidths)) {
      if (typeof v === "number" && Number.isFinite(v)) cleanLegacyPanes[k] = v;
    }
    state.paneWidths = { ...cleanLegacyPanes, ...(state.paneWidths || {}) };
  }
  if (legacy.agents) {
    state.agents = { ...legacy.agents, ...(state.agents || {}) };
  }
  if (legacy.notes) {
    state.notes = { ...legacy.notes, ...(state.notes || {}) };
  }
  return state;
}

function hydrateInitialState(): void {
  let state: DesktopUiSessionState = { version: 1 };
  let fromDisk = false;

  try {
    const syncFn = typeof window !== "undefined" ? window.myvibe?.getInitialUiState : undefined;
    if (typeof syncFn === "function") {
      const raw = syncFn();
      if (raw && typeof raw === "object") {
        state = mergeClientUiState(state, raw as DesktopUiSessionPatch);
        fromDisk = true;
      }
    }
  } catch {
    // Electron HMR 未重启主进程时回退 localStorage
  }

  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const cachedRaw = window.localStorage.getItem(STORAGE_KEY);
      if (cachedRaw) {
        const cachedPatch = JSON.parse(cachedRaw) as DesktopUiSessionPatch;
        if (fromDisk) {
          const cachedBase = mergeClientUiState({ version: 1 }, cachedPatch);
          state = mergeClientUiState(cachedBase, state as DesktopUiSessionPatch);
        } else {
          state = mergeClientUiState(state, cachedPatch);
        }
      }
    }
  } catch {
    // 忽略损坏缓存
  }

  // 合并历史分散的布局/范围键，避免升级版本后丢失已有侧栏或分栏宽度
  inMemoryState = mergeLegacyFallback(state);
  writeLocalSnapshot(inMemoryState);
}

function bindUnloadFlush(): void {
  if (unloadBound || typeof window === "undefined") return;
  unloadBound = true;
  window.addEventListener("beforeunload", flushUiSessionStateSync);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushUiSessionStateAsync();
    }
  });
}

hydrateInitialState();
bindUnloadFlush();

export function getUiSessionState(): DesktopUiSessionState {
  return inMemoryState;
}

export function flushUiSessionStateAsync(): void {
  if (flushTimer !== undefined && typeof window !== "undefined") {
    window.clearTimeout(flushTimer);
    flushTimer = undefined;
  }
  const batch = pendingDiskPatch;
  if (Object.keys(batch).length === 0) return;
  pendingDiskPatch = {};

  try {
    const asyncSave = typeof window !== "undefined" ? window.myvibe?.saveUiState : undefined;
    if (typeof asyncSave === "function") {
      void asyncSave(toIpcPlain(batch)).catch(() => {});
    }
  } catch {
    // 忽略失焦/隐藏阶段的异步持久化异常
  }
}

export function flushUiSessionStateSync(): void {
  if (flushTimer !== undefined && typeof window !== "undefined") {
    window.clearTimeout(flushTimer);
    flushTimer = undefined;
  }
  const batch = pendingDiskPatch;
  if (Object.keys(batch).length === 0) return;
  pendingDiskPatch = {};

  try {
    const syncSave = typeof window !== "undefined" ? window.myvibe?.saveUiStateSync : undefined;
    if (typeof syncSave === "function") {
      syncSave(toIpcPlain(batch));
      return;
    }
    const asyncSave = typeof window !== "undefined" ? window.myvibe?.saveUiState : undefined;
    if (typeof asyncSave === "function") {
      void asyncSave(toIpcPlain(batch)).catch(() => {});
    }
  } catch {
    // 忽略卸载阶段的 IPC 通道异常
  }
}

export function patchUiSessionState(
  patch: DesktopUiSessionPatch,
  opts: { immediate?: boolean } = {}
): void {
  inMemoryState = mergeClientUiState(inMemoryState, patch);
  writeLocalSnapshot(inMemoryState);
  pendingDiskPatch = mergePatchQueue(pendingDiskPatch, patch);

  if (opts.immediate) {
    flushUiSessionStateAsync();
    return;
  }

  if (typeof window === "undefined") return;
  if (flushTimer !== undefined) {
    window.clearTimeout(flushTimer);
  }
  flushTimer = window.setTimeout(() => {
    flushTimer = undefined;
    flushUiSessionStateAsync();
  }, 120);
}

export function resetUiLayoutSessionState(): void {
  patchUiSessionState(
    {
      sidebarCollapsed: false,
      sidebarWidth: null,
      clearPaneWidths: true
    },
    { immediate: true }
  );
}
