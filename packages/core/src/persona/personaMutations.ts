/**
 * 开发者画像概览查询与白盒规则编辑/晋升/删除/置顶变更子模块：
 * - `getPersonaOverview` 在检查已注册的同步目标规则块发生漂移时自动自愈并刷新同步态
 * - 所有画像变更统一持有 `withPersonaLock`，并将耗时的 `notifyPersonaProfileWritten` 与 `tryAutoCommit` 移出锁临界区
 */
import fs from "node:fs";
import { tryAutoCommit } from "../bricks/repoCommon.js";
import type {
  PersonaDimension,
  PersonaOverview,
  PersonaProfileItem,
  UpsertPersonaRulePayload
} from "../schemas/index.js";
import { writeFileAtomicSync } from "../utils/fsAtomic.js";
import { listAllPendingDialogueTurns } from "./dialogueStreamStore.js";
import { compilePersonaPrompt, selectL0CharterBuckets } from "./personaCompiler.js";
import {
  getPersonaConfig,
  getPersonaRuntimeState,
  notifyPersonaProfileWritten,
  runPersonaInspectTargetsHook,
  withPersonaLock
} from "./personaConfig.js";
import {
  MAX_TOTAL_PROFILE_ENTRIES,
  ensurePersonaInitialized,
  getPersonaObservationsPath,
  getPersonaProfilePath,
  makeProfileRuleId,
  parseObservationsMarkdown,
  parseProfileEntries,
  readPersonaInbox,
  readPersonaLastTrace,
  writeObservationCandidates,
  writeProfileEntries
} from "./personaStorage.js";

export function getPersonaOverview(root: string): PersonaOverview {
  ensurePersonaInitialized(root);
  const profilePath = getPersonaProfilePath(root);
  const observationsPath = getPersonaObservationsPath(root);
  const profileMarkdown = fs.readFileSync(profilePath, "utf8");
  const observationsMarkdown = fs.readFileSync(observationsPath, "utf8");
  const candidates = parseObservationsMarkdown(observationsMarkdown);
  const inboxItems = readPersonaInbox(root);
  const dialogueTurns = listAllPendingDialogueTurns(root);
  const totalPendingCount = inboxItems.length + dialogueTurns.length;
  const runtime = {
    ...getPersonaRuntimeState(root),
    pendingCount: totalPendingCount
  };
  const coreEntries = parseProfileEntries(profileMarkdown);
  const l0Selection = selectL0CharterBuckets(coreEntries, 360);
  const l0Compiled = compilePersonaPrompt(root, { mode: "l0" });
  let syncedRuleFiles = runPersonaInspectTargetsHook(root);
  if (syncedRuleFiles.some((t) => t.changed)) {
    notifyPersonaProfileWritten(root);
    syncedRuleFiles = runPersonaInspectTargetsHook(root);
  }

  return {
    config: getPersonaConfig(root),
    runtime,
    profileMarkdown,
    observationsMarkdown,
    candidates,
    inboxItems,
    dialogueTurns,
    totalPendingCount,
    coreBulletCount: coreEntries.length,
    maxProfileCapacity: MAX_TOTAL_PROFILE_ENTRIES,
    profileItems: coreEntries.map((item) => ({
      ...item,
      inL0: l0Selection.keptIds.has(item.id)
    })),
    estimatedTokens: l0Compiled.estimatedTokens,
    profilePath,
    observationsPath,
    lastTrace: readPersonaLastTrace(root),
    syncedRuleFiles
  };
}

export function deletePersonaProfileRule(root: string, itemId: string): PersonaOverview {
  const modified = withPersonaLock(root, () => {
    ensurePersonaInitialized(root);
    const entries = parseProfileEntries(fs.readFileSync(getPersonaProfilePath(root), "utf8"));
    const next = entries.filter((e) => e.id !== itemId);
    if (next.length === entries.length) return false;
    writeProfileEntries(root, next, { notifySync: false });
    return true;
  });

  if (modified) {
    notifyPersonaProfileWritten(root);
    tryAutoCommit(root, "persona(delete): 移除单条核心画像规则");
  }
  return getPersonaOverview(root);
}

export function togglePersonaRulePin(root: string, itemId: string): PersonaOverview {
  const modified = withPersonaLock(root, () => {
    ensurePersonaInitialized(root);
    const entries = parseProfileEntries(fs.readFileSync(getPersonaProfilePath(root), "utf8"));
    let changed = false;
    const next = entries.map((e) => {
      if (e.id === itemId) {
        changed = true;
        return { ...e, pinned: !e.pinned };
      }
      return e;
    });
    if (!changed) return false;
    writeProfileEntries(root, next, { notifySync: false });
    return true;
  });

  if (modified) {
    notifyPersonaProfileWritten(root);
    tryAutoCommit(root, "persona(pin): 切换画像规则置顶状态");
  }
  return getPersonaOverview(root);
}

export function savePersonaMarkdown(
  root: string,
  target: "profile" | "observations",
  markdown: string
): PersonaOverview {
  const normalized = markdown.endsWith("\n") ? markdown : `${markdown}\n`;
  withPersonaLock(root, () => {
    ensurePersonaInitialized(root);
    const filePath =
      target === "profile" ? getPersonaProfilePath(root) : getPersonaObservationsPath(root);
    writeFileAtomicSync(filePath, normalized);
  });

  if (target === "profile") {
    notifyPersonaProfileWritten(root);
  }
  tryAutoCommit(
    root,
    target === "profile"
      ? "persona(profile): 手动编辑核心开发者画像"
      : "persona(observations): 手动调整开发者观察候选池"
  );
  return getPersonaOverview(root);
}

export function promoteCandidateToProfile(root: string, candidateId: string): PersonaOverview {
  const promotedRule = withPersonaLock(root, () => {
    ensurePersonaInitialized(root);
    const profileEntries = parseProfileEntries(fs.readFileSync(getPersonaProfilePath(root), "utf8"));
    const candidates = parseObservationsMarkdown(
      fs.readFileSync(getPersonaObservationsPath(root), "utf8")
    );
    const target = candidates.find((c) => c.id === candidateId);
    if (!target) {
      throw new Error(`未找到观察候选条目：${candidateId}`);
    }

    const dup = profileEntries.some(
      (p) => p.dimension === target.dimension && p.rule.toLowerCase() === target.rule.toLowerCase()
    );
    if (!dup) {
      profileEntries.push({
        id: makeProfileRuleId(target.dimension, target.rule),
        dimension: target.dimension,
        scope: target.scope,
        rule: target.rule,
        hits: Math.max(1, target.hits || 1),
        updatedAt: new Date().toISOString()
      });
    }
    const remainingCandidates = candidates.filter((c) => c.id !== candidateId);
    writeProfileEntries(root, profileEntries, { notifySync: false });
    writeObservationCandidates(root, remainingCandidates);
    return target.rule;
  });

  notifyPersonaProfileWritten(root);
  tryAutoCommit(root, `persona(promote): 确认固化开发习惯「${promotedRule.slice(0, 24)}」`);
  return getPersonaOverview(root);
}

export function deletePersonaCandidate(root: string, candidateId: string): PersonaOverview {
  const removed = withPersonaLock(root, () => {
    ensurePersonaInitialized(root);
    const candidates = parseObservationsMarkdown(
      fs.readFileSync(getPersonaObservationsPath(root), "utf8")
    );
    const remaining = candidates.filter((c) => c.id !== candidateId);
    if (remaining.length === candidates.length) return false;
    writeObservationCandidates(root, remaining);
    return true;
  });

  if (removed) {
    tryAutoCommit(root, "persona(clean): 移除误判习惯候选条目");
  }
  return getPersonaOverview(root);
}

const VALID_UPSERT_DIMS = new Set<PersonaDimension>([
  "communication",
  "stack",
  "workflow",
  "anti_patterns"
]);

/** 新增或就地更新单条结构化画像规则，写回 `PROFILE.md` 并立即同步至已启用的 Agent 规则文件 */
export function upsertPersonaProfileRule(
  root: string,
  payload: UpsertPersonaRulePayload
): PersonaOverview {
  const cleanRule = String(payload?.rule || "").replace(/\s+/g, " ").trim();
  if (!cleanRule) {
    throw new Error("习惯规则正文不能为空");
  }
  if (cleanRule.length > 240) {
    throw new Error("习惯规则正文请控制在 240 字以内");
  }

  const dimension: PersonaDimension = VALID_UPSERT_DIMS.has(payload.dimension)
    ? payload.dimension
    : "workflow";
  const scope = String(payload.scope || "global").trim() || "global";
  const cleanWhen = payload.when ? String(payload.when).replace(/\s+/g, " ").trim().slice(0, 40) : "";
  const cleanDont = payload.dont ? String(payload.dont).replace(/\s+/g, " ").trim().slice(0, 48) : "";
  const cleanNoteRef = payload.noteRef ? String(payload.noteRef).trim() : "";

  const isEdit = withPersonaLock(root, () => {
    ensurePersonaInitialized(root);
    const entries = parseProfileEntries(fs.readFileSync(getPersonaProfilePath(root), "utf8"));
    const nowIso = new Date().toISOString();
    const editIdx = payload.id ? entries.findIndex((e) => e.id === payload.id) : -1;

    let next: PersonaProfileItem[];
    if (editIdx >= 0) {
      const prev = entries[editIdx];
      const updatedItem: PersonaProfileItem = {
        id: prev.id,
        dimension,
        scope,
        rule: cleanRule,
        ...(cleanWhen ? { when: cleanWhen } : {}),
        ...(cleanDont ? { dont: cleanDont } : {}),
        hits: Math.max(1, prev.hits || 1),
        ...(payload.pinned !== undefined
          ? payload.pinned
            ? { pinned: true }
            : {}
          : prev.pinned
            ? { pinned: true }
            : {}),
        ...(cleanNoteRef ? { noteRef: cleanNoteRef } : prev.noteRef ? { noteRef: prev.noteRef } : {}),
        updatedAt: nowIso
      };
      next = entries.map((e, i) => (i === editIdx ? updatedItem : e));
    } else {
      const dupIdx = entries.findIndex(
        (e) => e.dimension === dimension && e.rule.toLowerCase() === cleanRule.toLowerCase()
      );
      if (dupIdx >= 0) {
        const prev = entries[dupIdx];
        next = entries.map((e, i) =>
          i === dupIdx
            ? {
                ...prev,
                scope,
                ...(cleanWhen ? { when: cleanWhen } : {}),
                ...(cleanDont ? { dont: cleanDont } : {}),
                hits: Math.max(2, (prev.hits || 1) + 1),
                ...(payload.pinned ? { pinned: true } : prev.pinned ? { pinned: true } : {}),
                updatedAt: nowIso
              }
            : e
        );
      } else {
        const newId = makeProfileRuleId(dimension, cleanRule);
        const createdItem: PersonaProfileItem = {
          id: newId,
          dimension,
          scope,
          rule: cleanRule,
          ...(cleanWhen ? { when: cleanWhen } : {}),
          ...(cleanDont ? { dont: cleanDont } : {}),
          hits: 2,
          ...(payload.pinned ? { pinned: true } : {}),
          ...(cleanNoteRef ? { noteRef: cleanNoteRef } : {}),
          updatedAt: nowIso
        };
        next = [...entries, createdItem];
      }
    }

    writeProfileEntries(root, next, { notifySync: false });
    return editIdx >= 0;
  });

  notifyPersonaProfileWritten(root);
  tryAutoCommit(
    root,
    isEdit
      ? `persona(edit): 更新画像规则「${cleanRule.slice(0, 20)}」`
      : `persona(add): 新增画像规则「${cleanRule.slice(0, 20)}」`
  );
  return getPersonaOverview(root);
}
