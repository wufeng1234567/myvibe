/**
 * 桌面端跨重启「离开前画面」完整会话状态架构与纯函数内核：
 * - 统一管理窗口几何与最大化、侧边栏伸缩/宽度、各页面分栏宽度、当前页签及八大工作台选中与筛选状态
 * - 零 Electron/Vue 运行时依赖，供主进程 `desktop-ui-state.json` 读写与单测复用
 */
import fs from "node:fs";
import path from "node:path";

export type DesktopTabId =
  | "vault"
  | "bricks"
  | "notes"
  | "practice"
  | "interview"
  | "quiz"
  | "persona"
  | "agents"
  | "ai"
  | "export";

export type DesktopThemeMode = "light" | "dark";

const VALID_TABS: readonly DesktopTabId[] = [
  "vault", "bricks", "notes", "practice", "interview", "quiz", "persona", "agents", "ai", "export"
];

export interface WindowBoundsState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

export interface DisplayWorkAreaRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VaultUiSessionState {
  selectedId?: string | null;
  stageFullscreen?: boolean;
  groupedView?: boolean;
  activeScope?: string;
  pinnedGroupExpanded?: boolean;
  expandedGroupKeys?: string[];
  quickNoteModel?: string;
  searchQuery?: string;
  selectedFacets?: Record<string, string[]>;
  activePdfPage?: number;
}

export interface BricksUiSessionState {
  selectedId?: string | null;
  category?: string;
  viewFileTab?: string;
  query?: string;
}

export type NotesGroupMode = "domain" | "project" | "flat";

export interface NotesUiSessionState {
  selectedId?: string | null;
  topic?: string;
  editorMode?: "edit" | "split" | "preview";
  groupMode?: NotesGroupMode;
  expandedGroups?: string[];
  facets?: Record<string, string[]>;
  query?: string;
}

export interface PersonaUiSessionState {
  leftTab?: "candidates" | "inbox" | "excluded";
  rightViewMode?: "rules" | "ai" | "markdown";
}

export interface AgentsUiSessionState {
  scopeMode?: "global" | "project";
  selectedRepoPath?: string;
  selectedId?: string;
  selectedProjectFileKey?: string;
  filterMode?: "installed" | "configured" | "synced" | "all";
  viewMode?: "rendered" | "raw";
  immersive?: boolean;
  query?: string;
  repoFilterQuery?: string;
}

export interface AiUiSessionState {
  modalityFilter?: "all" | "multimodal" | "text_only";
  providerFilter?: string;
  selectedModelId?: string | null;
  activeQuery?: string;
  configExpanded?: boolean;
}

export interface QuizUiSessionState {
  selectedBankId?: string | null;
  tagFilter?: string;
  keyword?: string;
  untouchedOnly?: boolean;
  favoriteOnly?: boolean;
  missingAnswerOnly?: boolean;
}

export interface InterviewUiSessionState {
  selectedId?: string | null;
  category?: string;
  difficulty?: string;
  statusFilter?: string;
  selectedTags?: string[];
  query?: string;
  listCollapsed?: boolean;
  reportOpen?: boolean;
  referenceOpen?: boolean;
  draftAnswers?: Record<string, string>;
  inProgressElapsedSeconds?: number;
}

export interface PracticeUiSessionState {
  selectedProblemId?: string | null;
  category?: "all" | "ts_basics" | "node_engineering" | "algorithm";
  difficulty?: "all" | "easy" | "medium" | "hard";
  sourceType?: "all" | "builtin" | "ai_generated";
  statusFilter?: "all" | "unsolved" | "solved" | "solution_viewed" | "blind_mastered";
  searchQuery?: string;
  detailTab?: "prompt" | "solution" | "submissions";
  timerDurationMin?: number;
  listCollapsed?: boolean;
  problemDrawerOpen?: boolean;
  problemDrawerMode?: "floating" | "docked";
  editorFullscreen?: boolean;
  judgeDrawerOpen?: boolean;
  lastGenDifficulty?: "easy" | "medium" | "hard";
  lastGenCount?: number;
  lastGenModel?: string;
  workspaceMode?: "guide" | "problems" | "scratchpad";
}

export interface DesktopUiSessionState {
  version: 1;
  window?: WindowBoundsState;
  activeTab?: DesktopTabId;
  theme?: DesktopThemeMode;
  sidebarCollapsed?: boolean;
  sidebarWidth?: number;
  paneWidths?: Record<string, number>;
  scrollPositions?: Record<string, number>;
  vault?: VaultUiSessionState;
  bricks?: BricksUiSessionState;
  notes?: NotesUiSessionState;
  practice?: PracticeUiSessionState;
  quiz?: QuizUiSessionState;
  interview?: InterviewUiSessionState;
  persona?: PersonaUiSessionState;
  agents?: AgentsUiSessionState;
  ai?: AiUiSessionState;
}

export interface DesktopUiSessionPatch {
  window?: WindowBoundsState;
  activeTab?: DesktopTabId;
  theme?: DesktopThemeMode;
  sidebarCollapsed?: boolean;
  sidebarWidth?: number | null;
  paneWidths?: Record<string, number | null>;
  clearPaneWidths?: boolean;
  scrollPositions?: Record<string, number | null>;
  vault?: Partial<VaultUiSessionState>;
  bricks?: Partial<BricksUiSessionState>;
  notes?: Partial<NotesUiSessionState>;
  practice?: Partial<PracticeUiSessionState>;
  quiz?: Partial<QuizUiSessionState>;
  interview?: Partial<InterviewUiSessionState>;
  persona?: Partial<PersonaUiSessionState>;
  agents?: Partial<AgentsUiSessionState>;
  ai?: Partial<AiUiSessionState>;
}

const DESKTOP_UI_STATE_FILENAME = "desktop-ui-state.json";

function finiteInt(v: unknown, min?: number, max?: number): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  let n = Math.round(v);
  if (typeof min === "number" && n < min) n = min;
  if (typeof max === "number" && n > max) n = max;
  return n;
}

function cleanStr(v: unknown, maxLen = 512): string | undefined {
  if (typeof v !== "string") return undefined;
  return v.length <= maxLen ? v : v.slice(0, maxLen);
}

function cleanNullableId(v: unknown): string | null | undefined {
  if (v === null) return null;
  if (typeof v === "string") {
    const trimmed = v.trim();
    return trimmed ? trimmed.slice(0, 512) : null;
  }
  return undefined;
}

function pickEnum<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
}

function cleanStrArray(v: unknown, maxItems = 300): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: string[] = [];
  for (const item of v) {
    if (typeof item === "string" && item.length <= 512) {
      out.push(item);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

function sanitizeWindowBounds(raw: unknown): WindowBoundsState | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const width = finiteInt(r.width, 400, 10_000);
  const height = finiteInt(r.height, 300, 10_000);
  if (width === undefined || height === undefined) return undefined;
  const x = finiteInt(r.x, -20_000, 20_000);
  const y = finiteInt(r.y, -20_000, 20_000);
  return {
    ...(x !== undefined ? { x } : {}),
    ...(y !== undefined ? { y } : {}),
    width,
    height,
    ...(typeof r.maximized === "boolean" ? { maximized: r.maximized } : {})
  };
}

function sanitizePaneWidths(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!k.startsWith("myvibe:pane-width:")) continue;
    const num = finiteInt(v, 160, 2000);
    if (num !== undefined) out[k] = num;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function createEmptyUiSessionState(): DesktopUiSessionState {
  return { version: 1 };
}

export function sanitizeUiSessionState(raw: unknown): DesktopUiSessionState {
  const base = createEmptyUiSessionState();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;

  const win = sanitizeWindowBounds(r.window);
  if (win) base.window = win;

  const activeTab = pickEnum(r.activeTab, VALID_TABS);
  if (activeTab) base.activeTab = activeTab;
  const theme = pickEnum(r.theme, ["light", "dark"] as const);
  if (theme) base.theme = theme;
  if (typeof r.sidebarCollapsed === "boolean") base.sidebarCollapsed = r.sidebarCollapsed;
  const sidebarWidth = finiteInt(r.sidebarWidth, 120, 600);
  if (sidebarWidth !== undefined) base.sidebarWidth = sidebarWidth;
  const paneWidths = sanitizePaneWidths(r.paneWidths);
  if (paneWidths) base.paneWidths = paneWidths;

  if (r.vault && typeof r.vault === "object") {
    const v = r.vault as Record<string, unknown>;
    const vaultOut: VaultUiSessionState = {};
    const selectedId = cleanNullableId(v.selectedId);
    if (selectedId !== undefined) vaultOut.selectedId = selectedId;
    if (typeof v.stageFullscreen === "boolean") vaultOut.stageFullscreen = v.stageFullscreen;
    if (typeof v.groupedView === "boolean") vaultOut.groupedView = v.groupedView;
    const activeScope = cleanStr(v.activeScope, 32);
    if (activeScope !== undefined) vaultOut.activeScope = activeScope;
    if (typeof v.pinnedGroupExpanded === "boolean") vaultOut.pinnedGroupExpanded = v.pinnedGroupExpanded;
    const expanded = cleanStrArray(v.expandedGroupKeys, 300);
    if (expanded !== undefined) vaultOut.expandedGroupKeys = expanded;
    const quickNoteModel = cleanStr(v.quickNoteModel, 160);
    if (quickNoteModel !== undefined) vaultOut.quickNoteModel = quickNoteModel;
    const searchQuery = cleanStr(v.searchQuery, 200);
    if (searchQuery !== undefined) vaultOut.searchQuery = searchQuery;
    const activePdfPage = finiteInt(v.activePdfPage, 1, 50000);
    if (activePdfPage !== undefined) vaultOut.activePdfPage = activePdfPage;
    if (v.selectedFacets && typeof v.selectedFacets === "object") {
      const fOut: Record<string, string[]> = {};
      for (const [fk, fv] of Object.entries(v.selectedFacets as Record<string, unknown>).slice(0, 12)) {
        const cleanArr = cleanStrArray(fv, 64);
        if (cleanArr && cleanArr.length > 0) fOut[fk.slice(0, 48)] = cleanArr;
      }
      if (Object.keys(fOut).length > 0) vaultOut.selectedFacets = fOut;
    }
    if (Object.keys(vaultOut).length > 0) base.vault = vaultOut;
  }

  if (r.scrollPositions && typeof r.scrollPositions === "object") {
    const out: Record<string, number> = {};
    let count = 0;
    for (const [k, v] of Object.entries(r.scrollPositions as Record<string, unknown>)) {
      if (count >= 150) break;
      const n = finiteInt(v, 0, 500_000);
      if (k && k.length <= 160 && n !== undefined && n > 0) {
        out[k] = n;
        count += 1;
      }
    }
    if (Object.keys(out).length > 0) base.scrollPositions = out;
  }

  if (r.bricks && typeof r.bricks === "object") {
    const b = r.bricks as Record<string, unknown>;
    const bricksOut: BricksUiSessionState = {};
    const selectedId = cleanNullableId(b.selectedId);
    if (selectedId !== undefined) bricksOut.selectedId = selectedId;
    const category = cleanStr(b.category, 64);
    if (category !== undefined) bricksOut.category = category;
    const viewFileTab = cleanStr(b.viewFileTab, 256);
    if (viewFileTab !== undefined) bricksOut.viewFileTab = viewFileTab;
    const query = cleanStr(b.query, 200);
    if (query !== undefined) bricksOut.query = query;
    if (Object.keys(bricksOut).length > 0) base.bricks = bricksOut;
  }

  if (r.notes && typeof r.notes === "object") {
    const n = r.notes as Record<string, unknown>;
    const notesOut: NotesUiSessionState = {};
    const selectedId = cleanNullableId(n.selectedId);
    if (selectedId !== undefined) notesOut.selectedId = selectedId;
    const topic = cleanStr(n.topic, 32);
    if (topic !== undefined) notesOut.topic = topic;
    const editorMode = pickEnum(n.editorMode, ["edit", "split", "preview"] as const);
    if (editorMode) notesOut.editorMode = editorMode;
    const groupMode = pickEnum(n.groupMode, ["domain", "project", "flat"] as const);
    if (groupMode) notesOut.groupMode = groupMode;
    const expandedGroups = cleanStrArray(n.expandedGroups, 128);
    if (expandedGroups !== undefined) notesOut.expandedGroups = expandedGroups;
    const query = cleanStr(n.query, 200);
    if (query !== undefined) notesOut.query = query;
    if (n.facets && typeof n.facets === "object") {
      const facetsRaw = n.facets as Record<string, unknown>;
      const facetsOut: Record<string, string[]> = {};
      for (const dimKey of ["domain", "project", "stack", "tag"] as const) {
        const cleaned = cleanStrArray(facetsRaw[dimKey], 64);
        if (cleaned && cleaned.length > 0) facetsOut[dimKey] = cleaned;
      }
      if (Object.keys(facetsOut).length > 0) notesOut.facets = facetsOut;
    }
    if (Object.keys(notesOut).length > 0) base.notes = notesOut;
  }

  if (r.practice && typeof r.practice === "object") {
    const pr = r.practice as Record<string, unknown>;
    const practiceOut: PracticeUiSessionState = {};
    const selectedProblemId = cleanNullableId(pr.selectedProblemId);
    if (selectedProblemId !== undefined) practiceOut.selectedProblemId = selectedProblemId;
    const category = pickEnum(pr.category, ["all", "ts_basics", "node_engineering", "algorithm"] as const);
    if (category) practiceOut.category = category;
    const difficulty = pickEnum(pr.difficulty, ["all", "easy", "medium", "hard"] as const);
    if (difficulty) practiceOut.difficulty = difficulty;
    const sourceType = pickEnum(pr.sourceType, ["all", "builtin", "ai_generated"] as const);
    if (sourceType) practiceOut.sourceType = sourceType;
    const statusFilter = pickEnum(pr.statusFilter, ["all", "unsolved", "solved", "solution_viewed", "blind_mastered"] as const);
    if (statusFilter) practiceOut.statusFilter = statusFilter;
    const searchQuery = cleanStr(pr.searchQuery, 200);
    if (searchQuery !== undefined) practiceOut.searchQuery = searchQuery;
    const detailTab = pickEnum(pr.detailTab, ["prompt", "solution", "submissions"] as const);
    if (detailTab) practiceOut.detailTab = detailTab;
    const timerDurationMin = finiteInt(pr.timerDurationMin, 0, 180);
    if (timerDurationMin !== undefined) practiceOut.timerDurationMin = timerDurationMin;
    if (typeof pr.listCollapsed === "boolean") practiceOut.listCollapsed = pr.listCollapsed;
    if (typeof pr.problemDrawerOpen === "boolean") practiceOut.problemDrawerOpen = pr.problemDrawerOpen;
    const problemDrawerMode = pickEnum(pr.problemDrawerMode, ["floating", "docked"] as const);
    if (problemDrawerMode) practiceOut.problemDrawerMode = problemDrawerMode;
    if (typeof pr.editorFullscreen === "boolean") practiceOut.editorFullscreen = pr.editorFullscreen;
    if (typeof pr.judgeDrawerOpen === "boolean") practiceOut.judgeDrawerOpen = pr.judgeDrawerOpen;
    const lastGenDifficulty = pickEnum(pr.lastGenDifficulty, ["easy", "medium", "hard"] as const);
    if (lastGenDifficulty) practiceOut.lastGenDifficulty = lastGenDifficulty;
    const lastGenCount = finiteInt(pr.lastGenCount, 1, 3);
    if (lastGenCount !== undefined) practiceOut.lastGenCount = lastGenCount;
    const lastGenModel = cleanStr(pr.lastGenModel, 160);
    if (lastGenModel !== undefined) practiceOut.lastGenModel = lastGenModel;
    const workspaceMode = pickEnum(pr.workspaceMode, ["guide", "problems", "scratchpad"] as const);
    if (workspaceMode) practiceOut.workspaceMode = workspaceMode;
    if (Object.keys(practiceOut).length > 0) base.practice = practiceOut;
  }

  if (r.persona && typeof r.persona === "object") {
    const p = r.persona as Record<string, unknown>;
    const personaOut: PersonaUiSessionState = {};
    const leftTab = pickEnum(p.leftTab, ["candidates", "inbox", "excluded"] as const);
    if (leftTab) personaOut.leftTab = leftTab;
    const rightViewMode = pickEnum(p.rightViewMode, ["rules", "ai", "markdown"] as const);
    if (rightViewMode) personaOut.rightViewMode = rightViewMode;
    if (Object.keys(personaOut).length > 0) base.persona = personaOut;
  }

  if (r.agents && typeof r.agents === "object") {
    const a = r.agents as Record<string, unknown>;
    const agentsOut: AgentsUiSessionState = {};
    const scopeMode = pickEnum(a.scopeMode, ["global", "project"] as const);
    if (scopeMode) agentsOut.scopeMode = scopeMode;
    const repoPath = cleanStr(a.selectedRepoPath, 512);
    if (repoPath !== undefined) agentsOut.selectedRepoPath = repoPath;
    const selectedId = cleanStr(a.selectedId, 128);
    if (selectedId !== undefined) agentsOut.selectedId = selectedId;
    const fileKey = cleanStr(a.selectedProjectFileKey, 64);
    if (fileKey !== undefined) agentsOut.selectedProjectFileKey = fileKey;
    const filterMode = pickEnum(a.filterMode, ["installed", "configured", "synced", "all"] as const);
    if (filterMode) agentsOut.filterMode = filterMode;
    const viewMode = pickEnum(a.viewMode, ["rendered", "raw"] as const);
    if (viewMode) agentsOut.viewMode = viewMode;
    if (typeof a.immersive === "boolean") agentsOut.immersive = a.immersive;
    const query = cleanStr(a.query, 200);
    if (query !== undefined) agentsOut.query = query;
    const repoFilterQuery = cleanStr(a.repoFilterQuery, 200);
    if (repoFilterQuery !== undefined) agentsOut.repoFilterQuery = repoFilterQuery;
    if (Object.keys(agentsOut).length > 0) base.agents = agentsOut;
  }

  if (r.ai && typeof r.ai === "object") {
    const ai = r.ai as Record<string, unknown>;
    const aiOut: AiUiSessionState = {};
    const modalityFilter = pickEnum(ai.modalityFilter, ["all", "multimodal", "text_only"] as const);
    if (modalityFilter) aiOut.modalityFilter = modalityFilter;
    const provider = cleanStr(ai.providerFilter, 128);
    if (provider !== undefined) aiOut.providerFilter = provider;
    const selectedModelId = cleanNullableId(ai.selectedModelId);
    if (selectedModelId !== undefined) aiOut.selectedModelId = selectedModelId;
    const activeQuery = cleanStr(ai.activeQuery, 200);
    if (activeQuery !== undefined) aiOut.activeQuery = activeQuery;
    if (typeof ai.configExpanded === "boolean") aiOut.configExpanded = ai.configExpanded;
    if (Object.keys(aiOut).length > 0) base.ai = aiOut;
  }

  if (r.quiz && typeof r.quiz === "object") {
    const q = r.quiz as Record<string, unknown>;
    const quizOut: QuizUiSessionState = {};
    const selectedBankId = cleanNullableId(q.selectedBankId);
    if (selectedBankId !== undefined) quizOut.selectedBankId = selectedBankId;
    const tagFilter = cleanStr(q.tagFilter, 120);
    if (tagFilter !== undefined) quizOut.tagFilter = tagFilter;
    const keyword = cleanStr(q.keyword, 200);
    if (keyword !== undefined) quizOut.keyword = keyword;
    if (typeof q.untouchedOnly === "boolean") quizOut.untouchedOnly = q.untouchedOnly;
    if (typeof q.favoriteOnly === "boolean") quizOut.favoriteOnly = q.favoriteOnly;
    if (typeof q.missingAnswerOnly === "boolean") quizOut.missingAnswerOnly = q.missingAnswerOnly;
    if (Object.keys(quizOut).length > 0) base.quiz = quizOut;
  }

  if (r.interview && typeof r.interview === "object") {
    const iv = r.interview as Record<string, unknown>;
    const ivOut: InterviewUiSessionState = {};
    const selectedId = cleanNullableId(iv.selectedId);
    if (selectedId !== undefined) ivOut.selectedId = selectedId;
    for (const k of ["category", "difficulty", "statusFilter", "query"] as const) {
      const s = cleanStr(iv[k], 200);
      if (s !== undefined) ivOut[k] = s;
    }
    const selectedTags = cleanStrArray(iv.selectedTags, 40);
    if (selectedTags !== undefined) ivOut.selectedTags = selectedTags;
    if (typeof iv.listCollapsed === "boolean") ivOut.listCollapsed = iv.listCollapsed;
    if (typeof iv.reportOpen === "boolean") ivOut.reportOpen = iv.reportOpen;
    if (typeof iv.referenceOpen === "boolean") ivOut.referenceOpen = iv.referenceOpen;
    const elapsed = finiteInt(iv.inProgressElapsedSeconds, 0, 86400);
    if (elapsed !== undefined) ivOut.inProgressElapsedSeconds = elapsed;
    if (iv.draftAnswers && typeof iv.draftAnswers === "object") {
      const drafts: Record<string, string> = {};
      let c = 0;
      for (const [dk, dv] of Object.entries(iv.draftAnswers as Record<string, unknown>)) {
        if (c >= 40) break;
        if (dk && dk.length <= 128 && typeof dv === "string" && dv.length > 0) {
          drafts[dk] = dv.slice(0, 8000);
          c += 1;
        }
      }
      if (Object.keys(drafts).length > 0) ivOut.draftAnswers = drafts;
    }
    if (Object.keys(ivOut).length > 0) base.interview = ivOut;
  }

  return base;
}

function mergeSection<T extends Record<string, unknown>>(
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

export function mergeUiSessionState(
  base: DesktopUiSessionState,
  patch: DesktopUiSessionPatch
): DesktopUiSessionState {
  const next: DesktopUiSessionState = sanitizeUiSessionState(base);

  if (patch.window) {
    next.window = patch.window;
  }
  if (patch.activeTab !== undefined) {
    next.activeTab = patch.activeTab;
  }
  const nextTheme = pickEnum(patch.theme, ["light", "dark"] as const);
  if (nextTheme) {
    next.theme = nextTheme;
  }
  if (patch.sidebarCollapsed !== undefined) {
    next.sidebarCollapsed = patch.sidebarCollapsed;
  }
  if (patch.sidebarWidth === null) {
    delete next.sidebarWidth;
  } else if (patch.sidebarWidth !== undefined) {
    next.sidebarWidth = patch.sidebarWidth;
  }

  if (patch.clearPaneWidths) {
    delete next.paneWidths;
  } else if (patch.paneWidths) {
    const mergedPanes: Record<string, number> = { ...(next.paneWidths || {}) };
    for (const [k, v] of Object.entries(patch.paneWidths)) {
      if (v === null) delete mergedPanes[k];
      else if (typeof v === "number" && Number.isFinite(v)) mergedPanes[k] = v;
    }
    if (Object.keys(mergedPanes).length > 0) {
      next.paneWidths = mergedPanes;
    } else {
      delete next.paneWidths;
    }
  }

  const vault = mergeSection(next.vault as Record<string, unknown> | undefined, patch.vault);
  if (vault) next.vault = vault as VaultUiSessionState;

  const bricks = mergeSection(next.bricks as Record<string, unknown> | undefined, patch.bricks);
  if (bricks) next.bricks = bricks as BricksUiSessionState;

  const notes = mergeSection(next.notes as Record<string, unknown> | undefined, patch.notes);
  if (notes) next.notes = notes as NotesUiSessionState;

  if (patch.scrollPositions) {
    const mergedScrolls: Record<string, number> = { ...(next.scrollPositions || {}) };
    for (const [k, v] of Object.entries(patch.scrollPositions)) {
      if (v === null || v === 0) delete mergedScrolls[k];
      else if (typeof v === "number" && Number.isFinite(v) && v > 0) mergedScrolls[k] = Math.round(v);
    }
    if (Object.keys(mergedScrolls).length > 0) next.scrollPositions = mergedScrolls;
    else delete next.scrollPositions;
  }

  const practice = mergeSection(next.practice as Record<string, unknown> | undefined, patch.practice);
  if (practice) next.practice = practice as PracticeUiSessionState;

  const quiz = mergeSection(next.quiz as Record<string, unknown> | undefined, patch.quiz);
  if (quiz) next.quiz = quiz as QuizUiSessionState;

  const interview = mergeSection(next.interview as Record<string, unknown> | undefined, patch.interview);
  if (interview) next.interview = interview as InterviewUiSessionState;

  const persona = mergeSection(next.persona as Record<string, unknown> | undefined, patch.persona);
  if (persona) next.persona = persona as PersonaUiSessionState;

  const agents = mergeSection(next.agents as Record<string, unknown> | undefined, patch.agents);
  if (agents) next.agents = agents as AgentsUiSessionState;

  const ai = mergeSection(next.ai as Record<string, unknown> | undefined, patch.ai);
  if (ai) next.ai = ai as AiUiSessionState;

  return sanitizeUiSessionState(next);
}

/** 将持久化的窗口位置/尺寸校验到当前可用显示器工作区内，防止拔掉副屏后窗口漂移到屏幕外 */
export function clampWindowBoundsToWorkAreas(
  bounds: WindowBoundsState | undefined,
  workAreas: DisplayWorkAreaRect[],
  defaults = { width: 1280, height: 760, minWidth: 960, minHeight: 620 }
): WindowBoundsState {
  const validAreas = workAreas.filter((a) => a.width > 0 && a.height > 0);
  const primary = validAreas[0];

  if (!bounds) {
    if (!primary) return { width: defaults.width, height: defaults.height };
    return {
      width: Math.min(defaults.width, primary.width),
      height: Math.min(defaults.height, primary.height)
    };
  }

  let width = Math.max(defaults.minWidth, Math.round(bounds.width || defaults.width));
  let height = Math.max(defaults.minHeight, Math.round(bounds.height || defaults.height));

  if (validAreas.length === 0) {
    return {
      ...(bounds.x !== undefined ? { x: bounds.x } : {}),
      ...(bounds.y !== undefined ? { y: bounds.y } : {}),
      width,
      height,
      ...(bounds.maximized ? { maximized: true } : {})
    };
  }

  if (bounds.x === undefined || bounds.y === undefined) {
    width = Math.min(width, Math.max(defaults.minWidth, primary.width));
    height = Math.min(height, Math.max(defaults.minHeight, primary.height));
    return {
      width,
      height,
      ...(bounds.maximized ? { maximized: true } : {})
    };
  }

  const x = Math.round(bounds.x);
  const y = Math.round(bounds.y);
  const MIN_VISIBLE_W = 120;
  const MIN_VISIBLE_H = 80;

  let matchedArea: DisplayWorkAreaRect | undefined;
  for (const area of validAreas) {
    const overlapW = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
    const overlapH = Math.min(y + height, area.y + area.height) - Math.max(y, area.y);
    if (overlapW >= MIN_VISIBLE_W && overlapH >= MIN_VISIBLE_H) {
      matchedArea = area;
      break;
    }
  }

  if (!matchedArea) {
    const clampedW = Math.min(width, Math.max(defaults.minWidth, primary.width));
    const clampedH = Math.min(height, Math.max(defaults.minHeight, primary.height));
    const centeredX = primary.x + Math.max(0, Math.round((primary.width - clampedW) / 2));
    const centeredY = primary.y + Math.max(0, Math.round((primary.height - clampedH) / 2));
    return {
      x: centeredX,
      y: centeredY,
      width: clampedW,
      height: clampedH,
      ...(bounds.maximized ? { maximized: true } : {})
    };
  }

  const clampedW = Math.min(width, Math.max(defaults.minWidth, matchedArea.width));
  const clampedH = Math.min(height, Math.max(defaults.minHeight, matchedArea.height));
  const clampedX = Math.max(matchedArea.x - clampedW + MIN_VISIBLE_W, Math.min(x, matchedArea.x + matchedArea.width - MIN_VISIBLE_W));
  const clampedY = Math.max(matchedArea.y, Math.min(y, matchedArea.y + matchedArea.height - MIN_VISIBLE_H));

  return {
    x: clampedX,
    y: clampedY,
    width: clampedW,
    height: clampedH,
    ...(bounds.maximized ? { maximized: true } : {})
  };
}

export function getDesktopUiStatePath(root: string): string {
  return path.join(root, DESKTOP_UI_STATE_FILENAME);
}

export function readDesktopUiStateFromDisk(root: string): DesktopUiSessionState {
  const fp = getDesktopUiStatePath(root);
  try {
    if (!fs.existsSync(fp)) return createEmptyUiSessionState();
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8")) as unknown;
    return sanitizeUiSessionState(parsed);
  } catch {
    return createEmptyUiSessionState();
  }
}

export function writeDesktopUiStateToDisk(root: string, state: DesktopUiSessionState): boolean {
  const fp = getDesktopUiStatePath(root);
  const clean = sanitizeUiSessionState(state);
  const nextJson = `${JSON.stringify(clean, null, 2)}\n`;
  try {
    if (fs.existsSync(fp) && fs.readFileSync(fp, "utf8") === nextJson) {
      return false;
    }
    fs.mkdirSync(root, { recursive: true });
    const tmpPath = `${fp}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, nextJson, "utf8");
    fs.renameSync(tmpPath, fp);
    return true;
  } catch {
    return false;
  }
}
