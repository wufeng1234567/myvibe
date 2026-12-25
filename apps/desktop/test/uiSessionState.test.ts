import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  clampWindowBoundsToWorkAreas,
  createEmptyUiSessionState,
  getDesktopUiStatePath,
  mergeUiSessionState,
  readDesktopUiStateFromDisk,
  sanitizeUiSessionState,
  writeDesktopUiStateToDisk
} from "../src/shared/uiSessionState.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("desktop cross-restart UI session state", () => {
  it("sanitizes invalid tabs, numbers, and keys while preserving valid snapshot fields", () => {
    const cleaned = sanitizeUiSessionState({
      version: 99,
      activeTab: "bogus-tab",
      sidebarCollapsed: true,
      sidebarWidth: 248,
      paneWidths: {
        "myvibe:pane-width:vault": 380,
        "evil-key": 999
      },
      vault: {
        selectedId: "doc_123",
        stageFullscreen: true,
        groupedView: false,
        activeScope: "linked",
        pinnedGroupExpanded: false,
        expandedGroupKeys: ["managed:__root", 123]
      },
      agents: {
        scopeMode: "project",
        selectedRepoPath: "D:\\myvibe",
        selectedProjectFileKey: "AGENTS.md",
        filterMode: "synced",
        viewMode: "raw",
        immersive: true
      }
    });

    assert.equal(cleaned.version, 1);
    assert.equal(cleaned.activeTab, undefined);
    assert.equal(cleaned.sidebarCollapsed, true);
    assert.equal(cleaned.sidebarWidth, 248);
    assert.deepEqual(cleaned.paneWidths, { "myvibe:pane-width:vault": 380 });
    assert.deepEqual(cleaned.vault, {
      selectedId: "doc_123",
      stageFullscreen: true,
      groupedView: false,
      activeScope: "linked",
      pinnedGroupExpanded: false,
      expandedGroupKeys: ["managed:__root"]
    });
    assert.deepEqual(cleaned.agents, {
      scopeMode: "project",
      selectedRepoPath: "D:\\myvibe",
      selectedProjectFileKey: "AGENTS.md",
      filterMode: "synced",
      viewMode: "raw",
      immersive: true
    });
  });

  it("merges nested view patches, supports clearing selectedId, and resets layout proportions", () => {
    let state = createEmptyUiSessionState();
    state = mergeUiSessionState(state, {
      activeTab: "notes",
      sidebarCollapsed: true,
      sidebarWidth: 260,
      paneWidths: {
        "myvibe:pane-width:notes": 410,
        "myvibe:pane-width:vault": 350
      },
      vault: {
        selectedId: "doc_abc",
        expandedGroupKeys: ["managed:__root"]
      },
      notes: {
        selectedId: "prefs/admin-sidebar",
        editorMode: "split",
        groupMode: "domain",
        expandedGroups: ["domain:frontend", "domain:fullstack"],
        facets: {
          domain: ["frontend"],
          project: ["__global__"],
          stack: ["vue 3"],
          tag: ["吸顶"]
        }
      }
    });

    assert.equal(state.activeTab, "notes");
    assert.equal(state.sidebarCollapsed, true);
    assert.equal(state.vault?.selectedId, "doc_abc");
    assert.equal(state.notes?.groupMode, "domain");
    assert.deepEqual(state.notes?.expandedGroups, ["domain:frontend", "domain:fullstack"]);
    assert.deepEqual(state.notes?.facets, {
      domain: ["frontend"],
      project: ["__global__"],
      stack: ["vue 3"],
      tag: ["吸顶"]
    });

    // 清除筛选条件与选中文件
    state = mergeUiSessionState(state, {
      vault: { selectedId: null },
      notes: { groupMode: "project", facets: {} },
      ai: { selectedModelId: "workbuddy/deepseek-v4.1-flash", modalityFilter: "multimodal" }
    });
    assert.equal(state.vault?.selectedId, null);
    assert.deepEqual(state.vault?.expandedGroupKeys, ["managed:__root"]);
    assert.equal(state.notes?.groupMode, "project");
    assert.equal(state.notes?.facets, undefined);
    assert.equal(state.ai?.selectedModelId, "workbuddy/deepseek-v4.1-flash");

    // 恢复默认比例仅重置布局字段，保留内容现场
    state = mergeUiSessionState(state, {
      sidebarCollapsed: false,
      sidebarWidth: null,
      clearPaneWidths: true
    });
    assert.equal(state.sidebarCollapsed, false);
    assert.equal(state.sidebarWidth, undefined);
    assert.equal(state.paneWidths, undefined);
    assert.equal(state.notes?.selectedId, "prefs/admin-sidebar");
  });

  it("clamps window bounds to active monitors and rescues disconnected secondary display windows", () => {
    const primary = { x: 0, y: 0, width: 1920, height: 1032 };
    const secondary = { x: 1920, y: 0, width: 1920, height: 1032 };

    // 正常主屏窗口与最大化状态原样保留
    const onPrimary = clampWindowBoundsToWorkAreas(
      { x: 140, y: 90, width: 1320, height: 820, maximized: true },
      [primary, secondary]
    );
    assert.deepEqual(onPrimary, { x: 140, y: 90, width: 1320, height: 820, maximized: true });

    // 拔掉副屏后原本位于 x=2200 的窗口被安全拉回主屏可见区域
    const rescued = clampWindowBoundsToWorkAreas(
      { x: 2200, y: 80, width: 1400, height: 860, maximized: false },
      [primary]
    );
    assert.equal(rescued.width, 1400);
    assert.equal(rescued.height, 860);
    assert.ok((rescued.x ?? -1) >= primary.x && (rescued.x ?? 9999) < primary.width);
    assert.ok((rescued.y ?? -1) >= primary.y && (rescued.y ?? 9999) < primary.height);
  });

  it("persists to desktop-ui-state.json atomically and skips redundant identical writes", () => {
    const root = makeTempDir("myvibe-ui-state-disk-");
    const target = mergeUiSessionState(createEmptyUiSessionState(), {
      activeTab: "agents",
      sidebarCollapsed: true,
      notes: {
        groupMode: "project",
        expandedGroups: ["project:__global__", "project:play-billing"],
        facets: { domain: ["mobile"], project: ["play-billing"] }
      },
      agents: { scopeMode: "global", selectedId: "antigravity-plugin", viewMode: "raw" }
    });

    assert.equal(writeDesktopUiStateToDisk(root, target), true);
    assert.equal(fs.existsSync(getDesktopUiStatePath(root)), true);
    assert.equal(writeDesktopUiStateToDisk(root, target), false);

    const loaded = readDesktopUiStateFromDisk(root);
    assert.deepEqual(loaded, target);
  });

  it("sanitizes and merges practice tab and PracticeUiSessionState bounds", () => {
    const longQuery = "q".repeat(260);
    const longModel = "m".repeat(200);
    const sanitized = sanitizeUiSessionState({
      activeTab: "practice",
      practice: {
        selectedProblemId: "  two-sum-practice  ",
        category: "ts_basics",
        difficulty: "impossible",
        sourceType: "ai_generated",
        statusFilter: "bogus",
        searchQuery: longQuery,
        detailTab: "submissions",
        timerDurationMin: 999,
        listCollapsed: "yes",
        problemDrawerOpen: false,
        problemDrawerMode: "modal",
        editorFullscreen: "true",
        lastGenDifficulty: "hard",
        lastGenCount: 0,
        lastGenModel: longModel,
        workspaceMode: "scratchpad"
      }
    });

    assert.equal(sanitized.activeTab, "practice");
    assert.deepEqual(sanitized.practice, {
      selectedProblemId: "two-sum-practice",
      category: "ts_basics",
      sourceType: "ai_generated",
      searchQuery: "q".repeat(200),
      detailTab: "submissions",
      timerDurationMin: 180,
      problemDrawerOpen: false,
      lastGenDifficulty: "hard",
      lastGenCount: 1,
      lastGenModel: "m".repeat(160),
      workspaceMode: "scratchpad"
    });

    // 校验下限与枚举兜底
    const lowerBounded = sanitizeUiSessionState({
      practice: {
        selectedProblemId: "   ",
        category: "invalid",
        difficulty: "medium",
        sourceType: "bad",
        statusFilter: "blind_mastered",
        detailTab: "invalid",
        timerDurationMin: -10,
        listCollapsed: true,
        problemDrawerOpen: "yes",
        problemDrawerMode: "docked",
        editorFullscreen: true,
        lastGenDifficulty: "invalid",
        lastGenCount: 99,
        workspaceMode: "playground"
      }
    });
    assert.deepEqual(lowerBounded.practice, {
      selectedProblemId: null,
      difficulty: "medium",
      statusFilter: "blind_mastered",
      timerDurationMin: 0,
      listCollapsed: true,
      problemDrawerMode: "docked",
      editorFullscreen: true,
      lastGenCount: 3
    });

    // 增量合并保留已有 practice 字段并支持清空选中题号
    let merged = mergeUiSessionState(createEmptyUiSessionState(), {
      activeTab: "practice",
      practice: {
        selectedProblemId: "debounce-practice",
        category: "node_engineering",
        timerDurationMin: 45,
        listCollapsed: false,
        problemDrawerOpen: true,
        problemDrawerMode: "floating",
        editorFullscreen: false
      }
    });
    merged = mergeUiSessionState(merged, {
      practice: {
        selectedProblemId: null,
        detailTab: "solution",
        problemDrawerOpen: false,
        problemDrawerMode: "docked",
        editorFullscreen: true,
        lastGenCount: 2,
        workspaceMode: "scratchpad"
      }
    });
    assert.equal(merged.activeTab, "practice");
    assert.deepEqual(merged.practice, {
      selectedProblemId: null,
      category: "node_engineering",
      timerDurationMin: 45,
      listCollapsed: false,
      problemDrawerOpen: false,
      problemDrawerMode: "docked",
      editorFullscreen: true,
      detailTab: "solution",
      lastGenCount: 2,
      workspaceMode: "scratchpad"
    });

    const guideState = mergeUiSessionState(merged, { practice: { workspaceMode: "guide" } });
    assert.equal(guideState.practice?.workspaceMode, "guide");

    const darkState = mergeUiSessionState(guideState, { theme: "dark" });
    assert.equal(darkState.theme, "dark");
    const invalidTheme = sanitizeUiSessionState({ theme: "sepia" });
    assert.equal(invalidTheme.theme, undefined);
  });

  it("sanitizes and merges scrollPositions, quiz, interview, and extra view filters", () => {
    const tooManyScrolls: Record<string, number> = {};
    for (let i = 0; i < 160; i++) tooManyScrolls[`notes:detail:n${i}`] = i + 1;
    const sanitized = sanitizeUiSessionState({
      scrollPositions: {
        "quiz:main:b1:norm:waterfall": 642.8,
        "zero:drop": 0,
        "neg:drop": -12,
        ["x".repeat(161)]: 100,
        ...tooManyScrolls
      },
      vault: {
        searchQuery: "  合同  ",
        selectedFacets: { type: ["pdf"], empty: [] },
        activePdfPage: 999999
      },
      notes: { query: " vue " },
      bricks: { query: " button " },
      practice: { judgeDrawerOpen: true },
      agents: { query: " dsh ", repoFilterQuery: " myvibe " },
      ai: { activeQuery: " flash ", configExpanded: true },
      quiz: {
        selectedBankId: "bank_1",
        tagFilter: "网络",
        keyword: "TCP",
        untouchedOnly: true,
        favoriteOnly: false,
        missingAnswerOnly: true
      },
      interview: {
        selectedId: "iv_1",
        category: "fullstack_core",
        difficulty: "hard",
        statusFilter: "drilling",
        selectedTags: ["缓存", 123],
        query: "Redis",
        listCollapsed: true,
        reportOpen: false,
        referenceOpen: true,
        inProgressElapsedSeconds: 999999,
        draftAnswers: {
          iv_1: "我的草稿回答",
          iv_empty: ""
        }
      }
    });

    assert.equal(sanitized.scrollPositions?.["quiz:main:b1:norm:waterfall"], 643);
    assert.equal(sanitized.scrollPositions?.["zero:drop"], undefined);
    assert.equal(sanitized.scrollPositions?.["neg:drop"], undefined);
    assert.equal(Object.keys(sanitized.scrollPositions ?? {}).length, 150);
    assert.equal(sanitized.vault?.searchQuery, "  合同  ");
    assert.deepEqual(sanitized.vault?.selectedFacets, { type: ["pdf"] });
    assert.equal(sanitized.vault?.activePdfPage, 50000);
    assert.equal(sanitized.notes?.query, " vue ");
    assert.equal(sanitized.bricks?.query, " button ");
    assert.equal(sanitized.practice?.judgeDrawerOpen, true);
    assert.equal(sanitized.agents?.query, " dsh ");
    assert.equal(sanitized.agents?.repoFilterQuery, " myvibe ");
    assert.equal(sanitized.ai?.activeQuery, " flash ");
    assert.equal(sanitized.ai?.configExpanded, true);
    assert.deepEqual(sanitized.quiz, {
      selectedBankId: "bank_1",
      tagFilter: "网络",
      keyword: "TCP",
      untouchedOnly: true,
      favoriteOnly: false,
      missingAnswerOnly: true
    });
    assert.deepEqual(sanitized.interview, {
      selectedId: "iv_1",
      category: "fullstack_core",
      difficulty: "hard",
      statusFilter: "drilling",
      selectedTags: ["缓存"],
      query: "Redis",
      listCollapsed: true,
      reportOpen: false,
      referenceOpen: true,
      inProgressElapsedSeconds: 86400,
      draftAnswers: { iv_1: "我的草稿回答" }
    });

    let merged = mergeUiSessionState(createEmptyUiSessionState(), {
      scrollPositions: { "notes:list": 120, "bricks:list": 240 },
      interview: { selectedId: "iv_1", draftAnswers: { iv_1: "draft 1" } }
    });
    merged = mergeUiSessionState(merged, {
      scrollPositions: { "notes:list": 0, "quiz:main:b1:norm:waterfall": 500 },
      interview: { draftAnswers: {} }
    });
    assert.deepEqual(merged.scrollPositions, {
      "bricks:list": 240,
      "quiz:main:b1:norm:waterfall": 500
    });
    assert.equal(merged.interview?.draftAnswers, undefined);
  });
});
