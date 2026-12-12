/**
 * 开发者画像与本机 Agent 规则 Electron 宿主专属 IPC 注册模块：
 * - 处理需联动托盘状态刷新、自愈守护器、原生图标提取（`app.getFileIcon`）及资源管理器定位的通道
 * - 其余纯核心画像通道已由 `createCoreIpcHandlers` 统一提供
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, shell } from "electron";
import {
  countAllPendingDialogueTurns,
  getPersonaConfig,
  getPersonaOverview,
  getPersonaRuntimeState,
  listAgentGlobalRuleFiles,
  readAgentGlobalRuleFile,
  readPersonaInbox,
  readProjectAgentRuleFile,
  resetPersonaCircuit,
  resolveAgentRuleEntry,
  runPersonaReflection,
  saveAgentGlobalRuleFile,
  savePersonaConfig,
  syncLocalAgentSessions,
  toggleAgentRuleSync,
  type PersonaReflectionTrace
} from "@myvibe/core";
import {
  enrichAgentDetailWithIcon,
  enrichAgentEntriesWithIcons
} from "../../shared/agentIcons.js";
import type { HandleIpcFn } from "../../shared/coreIpcHandlers.js";
import { IPC_CHANNELS } from "../../shared/ipcContract.js";
import type { PersonaRecoveryMonitorHandle } from "../personaRecovery.js";

export interface PersonaIpcDeps {
  root: string;
  getPersonaRecovery: () => PersonaRecoveryMonitorHandle | null;
  refreshTray: () => void;
  setReflecting: (reflecting: boolean) => void;
  broadcastPersonaProgress: (trace: PersonaReflectionTrace) => void;
}

/** 注册需要 Electron 宿主能力（托盘联动、原生图标、文件管理器定位）的画像 IPC 通道 */
export function registerPersonaIpc(handleIpc: HandleIpcFn, deps: PersonaIpcDeps): void {
  const { root } = deps;

  const getNativeAgentExeIcon = async (exePath: string): Promise<string | undefined> => {
    try {
      const img = await app.getFileIcon(exePath, { size: "large" });
      return img && !img.isEmpty() ? img.toDataURL() : undefined;
    } catch {
      return undefined;
    }
  };

  handleIpc(IPC_CHANNELS.PERSONA_SAVE_CONFIG, (patch) => {
    const prevCfg = getPersonaConfig(root);
    const saved = savePersonaConfig(root, patch);
    const runtime = getPersonaRuntimeState(root);
    if (
      ((patch.reflectionModel !== undefined && saved.reflectionModel !== prevCfg.reflectionModel) ||
        (patch.enabled === true && !prevCfg.enabled)) &&
      (runtime.lastErrorCode === "MODEL_UNAVAILABLE" ||
        runtime.lastErrorCode === "QUOTA_EXCEEDED" ||
        runtime.lastErrorCode === "PARSE_ERROR")
    ) {
      resetPersonaCircuit(root);
      deps.getPersonaRecovery()?.triggerSoon(300);
    }
    deps.refreshTray();
    return getPersonaOverview(root);
  });

  handleIpc(IPC_CHANNELS.PERSONA_REFLECT_NOW, async (opts) => {
    deps.setReflecting(true);
    deps.refreshTray();
    try {
      const res = await runPersonaReflection(root, {
        ...(opts || { force: true }),
        onProgress: (trace) => {
          deps.broadcastPersonaProgress(trace);
        }
      });
      if (res.ok && res.reflectedCount > 0) {
        const pending = readPersonaInbox(root).length + countAllPendingDialogueTurns(root);
        const cfg = getPersonaConfig(root);
        if (
          cfg.enabled &&
          cfg.mode !== "off" &&
          cfg.autoReflectThreshold > 0 &&
          pending >= cfg.autoReflectThreshold
        ) {
          deps.getPersonaRecovery()?.triggerSoon(4000);
        }
      }
      return res;
    } finally {
      deps.setReflecting(false);
      deps.refreshTray();
    }
  });

  handleIpc(IPC_CHANNELS.PERSONA_LIST_AGENT_RULES, async (opts) =>
    enrichAgentEntriesWithIcons(root, listAgentGlobalRuleFiles(root), {
      forceRefresh: opts?.forceRefresh,
      getNativeExeIcon: getNativeAgentExeIcon
    })
  );

  handleIpc(IPC_CHANNELS.PERSONA_READ_AGENT_RULE, async (agentId) =>
    enrichAgentDetailWithIcon(root, readAgentGlobalRuleFile(root, agentId), {
      getNativeExeIcon: getNativeAgentExeIcon
    })
  );

  handleIpc(IPC_CHANNELS.PERSONA_SAVE_AGENT_RULE, async (payload) =>
    enrichAgentDetailWithIcon(
      root,
      saveAgentGlobalRuleFile(root, payload.agentId, payload.content),
      { getNativeExeIcon: getNativeAgentExeIcon }
    )
  );

  handleIpc(IPC_CHANNELS.PERSONA_TOGGLE_AGENT_SYNC, async (payload) => {
    const res = toggleAgentRuleSync(root, payload.agentId, payload.enabled);
    const [entries, detail] = await Promise.all([
      enrichAgentEntriesWithIcons(root, res.entries, {
        getNativeExeIcon: getNativeAgentExeIcon
      }),
      enrichAgentDetailWithIcon(root, res.detail, {
        getNativeExeIcon: getNativeAgentExeIcon
      })
    ]);
    return { ...res, entries, detail };
  });

  handleIpc(IPC_CHANNELS.PERSONA_REVEAL_AGENT_RULE, async (agentId) => {
    const entry = resolveAgentRuleEntry(root, agentId);
    if (fs.existsSync(entry.filePath)) {
      shell.showItemInFolder(entry.filePath);
      return true;
    }
    const candidates = [path.dirname(entry.filePath), entry.clientDir, os.homedir()];
    const existingDir = candidates.find((d) => fs.existsSync(d)) || os.homedir();
    const err = await shell.openPath(existingDir);
    if (err) {
      throw new Error(`无法打开规则目录：${err}`);
    }
    return true;
  });

  handleIpc(IPC_CHANNELS.PERSONA_SYNC_AGENT_SESSIONS, (opts) => {
    const report = syncLocalAgentSessions(root, opts || {});
    if (report.importedTurns > 0) {
      deps.getPersonaRecovery()?.triggerSoon(800);
    }
    deps.refreshTray();
    return report;
  });

  handleIpc(IPC_CHANNELS.PERSONA_REVEAL_PROJECT_RULE, async (repoPath, fileKey) => {
    const detail = readProjectAgentRuleFile(root, repoPath, fileKey);
    if (fs.existsSync(detail.entry.filePath)) {
      shell.showItemInFolder(detail.entry.filePath);
      return true;
    }
    const err = await shell.openPath(detail.entry.repoPath);
    if (err) {
      throw new Error(`无法打开项目目录：${err}`);
    }
    return true;
  });
}
