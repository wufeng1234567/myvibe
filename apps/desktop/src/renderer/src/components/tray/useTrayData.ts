/**
 * 托盘快捷小窗数据层：
 * - 默认视图：置顶文件、最近文件、最近笔记、最近速记（全部来自真实 `window.myvibe` 接口）
 * - 统一搜索：文件全文 + 笔记 + 积木，并以序号丢弃过期结果
 * - 健康状态：开发画像待整理数 / 整理进度、模型网关连通性（60s 节流）
 */
import type { PersonaReflectionTrace } from "@myvibe/core";
import { computed, reactive, ref, shallowRef } from "vue";
import {
  assetActivityTs,
  assetToItem,
  brickToItem,
  CAPTURE_DIR,
  formatRelativeTime,
  hitToItem,
  noteToItem,
  sortByUpdatedDesc,
  type TrayGroup,
  type TrayItem
} from "./trayModel.js";

const PINNED_LIMIT = 5;
const RECENT_LIMIT = 6;
const NOTES_LIMIT = 4;
const CAPTURE_LIMIT = 4;
const GATEWAY_TTL_MS = 60_000;

export type GatewayState = "unknown" | "checking" | "ok" | "down";

export interface PersonaState {
  loaded: boolean;
  enabled: boolean;
  pendingCount: number;
  hasError: boolean;
  errorMessage: string;
  reflecting: boolean;
  phase: PersonaReflectionTrace["phase"] | "";
  lastReflectedAt: string;
  lastResult: string;
}

export interface GatewayInfo {
  state: GatewayState;
  modelCount: number;
  latencyMs: number;
  errorMessage: string;
  checkedAt: number;
}

function errText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  return raw.replace(/^Error invoking remote method '[^']+':\s*/i, "").replace(/^Error:\s*/i, "").trim();
}

export function useTrayData() {
  const pinnedItems = shallowRef<TrayItem[]>([]);
  const recentItems = shallowRef<TrayItem[]>([]);
  const noteItems = shallowRef<TrayItem[]>([]);
  const captureItems = shallowRef<TrayItem[]>([]);
  const vaultTotal = ref(0);
  const defaultLoaded = ref(false);
  const loadError = ref("");

  const searchGroups = shallowRef<TrayGroup[]>([]);
  const searching = ref(false);
  const searchedQuery = ref("");
  let searchSeq = 0;

  const persona = reactive<PersonaState>({
    loaded: false,
    enabled: true,
    pendingCount: 0,
    hasError: false,
    errorMessage: "",
    reflecting: false,
    phase: "",
    lastReflectedAt: "",
    lastResult: ""
  });

  const gateway = reactive<GatewayInfo>({
    state: "unknown",
    modelCount: 0,
    latencyMs: 0,
    errorMessage: "",
    checkedAt: 0
  });

  const defaultGroups = computed<TrayGroup[]>(() => {
    const groups: TrayGroup[] = [];
    if (pinnedItems.value.length) groups.push({ id: "pinned", label: "置顶", items: pinnedItems.value });
    if (recentItems.value.length) groups.push({ id: "recent", label: "最近文件", items: recentItems.value });
    if (noteItems.value.length) groups.push({ id: "notes", label: "最近笔记", items: noteItems.value });
    return groups;
  });

  async function refreshDefault(): Promise<void> {
    const api = window.myvibe;
    const now = Date.now();
    const [filesRes, notesRes] = await Promise.allSettled([api.listVaultFiles(), api.listNotes()]);

    if (filesRes.status === "fulfilled") {
      const items = filesRes.value.items || [];
      vaultTotal.value = filesRes.value.allTotal ?? items.length;
      const pinned = items
        .filter((a) => a.pinned)
        .sort((a, b) => (Date.parse(b.pinnedAt || "") || 0) - (Date.parse(a.pinnedAt || "") || 0))
        .slice(0, PINNED_LIMIT);
      const pinnedIds = new Set(pinned.map((a) => a.id));
      const recent = items
        .filter((a) => !pinnedIds.has(a.id) && a.indexStatus !== "missing_source")
        .sort((a, b) => assetActivityTs(b) - assetActivityTs(a))
        .slice(0, RECENT_LIMIT);
      const capturePrefix = `${CAPTURE_DIR}/`;
      const archivePrefix = `${CAPTURE_DIR}/已整理/`;
      captureItems.value = items
        .filter((a) => {
          const normTitle = String(a.title || "").replace(/\\/g, "/");
          return (
            a.sourceMode === "managed" &&
            normTitle.startsWith(capturePrefix) &&
            !normTitle.startsWith(archivePrefix)
          );
        })
        .sort((a, b) => assetActivityTs(b) - assetActivityTs(a))
        .slice(0, CAPTURE_LIMIT)
        .map((a) => ({ ...assetToItem(a, now), meta: formatRelativeTime(assetActivityTs(a), now) }));
      pinnedItems.value = pinned.map((a) => assetToItem(a, now));
      recentItems.value = recent.map((a) => assetToItem(a, now));
      loadError.value = "";
    } else {
      loadError.value = errText(filesRes.reason) || "文件列表读取失败";
    }

    if (notesRes.status === "fulfilled") {
      noteItems.value = sortByUpdatedDesc(notesRes.value || [])
        .slice(0, NOTES_LIMIT)
        .map((n) => noteToItem(n, now));
    }
    defaultLoaded.value = true;
  }

  async function runSearch(rawQuery: string): Promise<void> {
    const query = rawQuery.trim();
    const seq = ++searchSeq;
    if (!query) {
      searchGroups.value = [];
      searchedQuery.value = "";
      searching.value = false;
      return;
    }
    searching.value = true;
    const api = window.myvibe;
    const now = Date.now();
    const [hitsRes, notesRes, bricksRes] = await Promise.allSettled([
      api.searchVault({ query, limit: 8 }),
      api.listNotes({ query }),
      api.listBricks({ query })
    ]);
    if (seq !== searchSeq) return;

    const groups: TrayGroup[] = [];
    if (hitsRes.status === "fulfilled" && hitsRes.value.length) {
      groups.push({ id: "files", label: "文件", items: hitsRes.value.slice(0, 8).map((h) => hitToItem(h, now)) });
    }
    if (notesRes.status === "fulfilled" && notesRes.value.length) {
      groups.push({ id: "notes", label: "笔记", items: notesRes.value.slice(0, 4).map((n) => noteToItem(n, now)) });
    }
    if (bricksRes.status === "fulfilled" && bricksRes.value.length) {
      groups.push({ id: "bricks", label: "积木", items: bricksRes.value.slice(0, 3).map((b) => brickToItem(b, now)) });
    }
    groups.push({
      id: "more",
      label: "",
      items: [
        {
          key: "action:global-search",
          kind: "action",
          id: "global-search",
          title: "在主窗口中搜索",
          meta: "",
          icon: "app-window"
        }
      ]
    });
    searchGroups.value = groups;
    searchedQuery.value = query;
    searching.value = false;
  }

  function applyTrace(trace: PersonaReflectionTrace | null | undefined): void {
    if (!trace) return;
    persona.reflecting = trace.status === "running";
    persona.phase = trace.status === "running" ? trace.phase : "";
  }

  async function refreshPersona(): Promise<void> {
    try {
      const overview = await window.myvibe.getPersonaOverview();
      persona.loaded = true;
      persona.enabled = overview.config?.enabled !== false;
      persona.pendingCount = Number(overview.totalPendingCount) || 0;
      const code = overview.runtime?.lastErrorCode;
      persona.hasError = Boolean(overview.runtime?.circuitOpen || (code && code !== "NONE"));
      persona.errorMessage = persona.hasError ? String(overview.runtime?.lastErrorMessage || "") : "";
      persona.lastReflectedAt = String(overview.runtime?.lastReflectedAt || "");
      if (overview.lastTrace?.status === "running") applyTrace(overview.lastTrace);
    } catch (err) {
      persona.loaded = true;
      persona.hasError = true;
      persona.errorMessage = errText(err);
    }
  }

  async function refreshGateway(force = false): Promise<void> {
    if (gateway.state === "checking") return;
    if (!force && gateway.checkedAt && Date.now() - gateway.checkedAt < GATEWAY_TTL_MS) return;
    const prev = gateway.state;
    gateway.state = prev === "unknown" ? "checking" : prev;
    try {
      const res = await window.myvibe.listGatewayModels({ forceRefresh: force, timeoutMs: 4000 });
      gateway.state = res.ok ? "ok" : "down";
      gateway.modelCount = Number(res.totalCount) || res.models?.length || 0;
      gateway.latencyMs = Number(res.latencyMs) || 0;
      gateway.errorMessage = res.ok ? "" : String(res.errorMessage || "");
    } catch (err) {
      gateway.state = "down";
      gateway.errorMessage = errText(err);
    } finally {
      gateway.checkedAt = Date.now();
    }
  }

  async function refreshAll(): Promise<void> {
    await Promise.allSettled([refreshDefault(), refreshPersona(), refreshGateway(false)]);
  }

  async function reflectNow(): Promise<void> {
    if (persona.reflecting) return;
    persona.reflecting = true;
    persona.phase = "preparing";
    persona.lastResult = "";
    try {
      const res = await window.myvibe.reflectPersonaNow({ force: true });
      persona.lastResult = res.ok ? `已整理 ${Number(res.reflectedCount) || 0} 条` : "整理未完成";
    } catch {
      persona.lastResult = "整理失败";
    } finally {
      persona.reflecting = false;
      persona.phase = "";
      await refreshPersona();
    }
  }

  async function captureText(text: string): Promise<{ id: string; title: string }> {
    const asset = await window.myvibe.createQuickNote({ content: text });
    void refreshDefault();
    return { id: asset.id, title: asset.title };
  }

  return {
    pinnedItems,
    recentItems,
    noteItems,
    captureItems,
    vaultTotal,
    defaultLoaded,
    defaultGroups,
    loadError,
    searchGroups,
    searching,
    searchedQuery,
    persona,
    gateway,
    refreshDefault,
    refreshPersona,
    refreshGateway,
    refreshAll,
    runSearch,
    applyTrace,
    reflectNow,
    captureText
  };
}

export type TrayData = ReturnType<typeof useTrayData>;
