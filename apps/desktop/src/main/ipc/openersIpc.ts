/**
 * 剪贴板、文件「打开方式」解析与安全 Shell 启动 IPC 注册模块：
 * - 统一收口 `CLIPBOARD_*`、`OPENERS_*`（除 `OPENERS_LIST`）及 `SHELL_*` 主进程通道
 * - 所有外部程序启动与设为默认均经 `assertAllowedOpenerApp` 白名单校验
 */
import path from "node:path";
import { dialog, shell } from "electron";
import {
  assertAllowedVaultDirectory,
  clearDefaultOpenerForExt,
  getPreferredOpenerForExt,
  getVaultAssetPath,
  listCustomOpeners,
  resolveVaultFolderPath,
  saveCustomOpener
} from "@myvibe/core";
import type { HandleIpcFn } from "../../shared/coreIpcHandlers.js";
import {
  IPC_CHANNELS,
  type CachedOpenWithResult,
  type OpenerOption,
  type OpenWithResolveResult,
  type QuickDefaultOpener
} from "../../shared/ipcContract.js";
import {
  launchFileWithApplication,
  launchSystemOpenWithDialog,
  readSystemClipboardPaths,
  writeSystemClipboardPaths
} from "../../shared/osActions.js";
import {
  RESOLVED_OPENWITH_TTL_MS,
  assertAllowedOpenerApp,
  enumerateWindowsOpeners,
  extractExeIcons,
  getCuratedOpeners,
  getFileIconDataUrl,
  loadResolvedCache,
  saveResolvedCache
} from "../openersWin32.js";

/** 注册剪贴板读写、应用打开方式枚举/缓存及原生 Shell 安全打开 IPC 通道 */
export function registerOpenersIpc(handleIpc: HandleIpcFn, root: string): void {
  handleIpc(IPC_CHANNELS.CLIPBOARD_READ_PATHS, () => readSystemClipboardPaths());
  handleIpc(IPC_CHANNELS.CLIPBOARD_WRITE_PATHS, async (paths) => ({
    ok: await writeSystemClipboardPaths(paths)
  }));

  handleIpc(IPC_CHANNELS.OPENERS_PICK_APP, async (ext, setDefault = false) => {
    const filters =
      process.platform === "win32"
        ? [
            { name: "应用程序", extensions: ["exe", "bat", "cmd"] },
            { name: "所有文件", extensions: ["*"] }
          ]
        : undefined;
    const res = await dialog.showOpenDialog({
      title: "选择用于打开文件的程序",
      properties: ["openFile"],
      filters
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { picked: null, openers: listCustomOpeners(root) };
    }
    const chosenPath = res.filePaths[0];
    const openers = saveCustomOpener(root, {
      appPath: chosenPath,
      setDefaultForExt: setDefault && ext ? ext : undefined
    });
    const picked =
      openers.find((o) => o.appPath.toLowerCase() === path.resolve(chosenPath).toLowerCase()) || null;
    return { picked, openers };
  });

  handleIpc(IPC_CHANNELS.OPENERS_SET_DEFAULT, async (appPath, ext) => {
    if (!appPath) {
      return clearDefaultOpenerForExt(root, ext);
    }
    const allowedApp = await assertAllowedOpenerApp(root, ext, appPath);
    return saveCustomOpener(root, { appPath: allowedApp, setDefaultForExt: ext });
  });

  // 解析某文件的「打开方式」：Windows 注册表枚举的真实应用 + 用户登记程序，默认项排第一并附带图标
  handleIpc(IPC_CHANNELS.OPENERS_RESOLVE, async (assetId): Promise<OpenWithResolveResult> => {
    const info = getVaultAssetPath(root, assetId);
    const ext = (info.ext || "").toLowerCase();
    const preferred = getPreferredOpenerForExt(root, ext);
    const custom = listCustomOpeners(root);
    const systemApps = await enumerateWindowsOpeners(root, ext);
    const curated = getCuratedOpeners(ext);
    // 用户登记程序 + 常见补充项的图标：一次性在子进程批量提取（全部离主线程，避免阻塞）
    const customIcons = await extractExeIcons([
      ...custom.map((c) => c.appPath),
      ...curated.map((c) => c.exePath)
    ]);

    const seen = new Set<string>();
    const options: OpenerOption[] = [];
    const preferredKey = preferred ? preferred.appPath.toLowerCase() : "";

    const pushOption = (
      exePath: string,
      appName: string,
      iconDataUrl: string | undefined,
      opts: { forceSystem?: boolean; isDefault?: boolean }
    ): void => {
      const key = exePath.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const kind: OpenerOption["kind"] = opts.forceSystem ? "system" : "custom";
      options.push({
        key: kind === "system" ? "system" : `app:${key}`,
        kind,
        appPath: kind === "custom" ? exePath : undefined,
        appName: appName || path.basename(exePath),
        iconDataUrl,
        isDefault: Boolean(opts.isDefault)
      });
    };

    // 1) 系统注册表中关联该后缀的真实应用；当前默认应用用 kind=system 表示「系统默认打开」
    for (const sysApp of systemApps) {
      const isPreferredDefault = preferredKey === sysApp.exePath.toLowerCase();
      const isSystemDefault = sysApp.isDefault && !preferred;
      pushOption(sysApp.exePath, sysApp.appName, sysApp.iconDataUrl, {
        forceSystem: isSystemDefault,
        isDefault: isSystemDefault || isPreferredDefault
      });
    }
    // 2) 用户已登记的本地程序（按 exe 去重）
    for (const customApp of custom) {
      const isPreferredDefault = preferredKey === customApp.appPath.toLowerCase();
      pushOption(customApp.appPath, customApp.appName, customIcons.get(customApp.appPath.toLowerCase()), {
        isDefault: isPreferredDefault
      });
    }
    // 2.5) 常见补充项（如记事本）；若系统默认应用无法解析且有补充项，则把首个补充项当作默认
    const needCuratedDefault = !preferred && !systemApps.some((a) => a.isDefault);
    curated.forEach((item, idx) => {
      pushOption(item.exePath, item.appName, customIcons.get(item.exePath.toLowerCase()), {
        isDefault: needCuratedDefault && idx === 0
      });
    });
    // 3) 兜底：没有任何默认项且未枚举到系统应用（或非 Windows）时，保留通用「系统默认关联」
    if (!options.some((opt) => opt.isDefault)) {
      let systemIcon: string | undefined;
      if (info.exists) {
        const fileIcons = await extractExeIcons([info.resolvedPath]);
        systemIcon = fileIcons.get(info.resolvedPath.toLowerCase());
      }
      if (!systemIcon) systemIcon = systemApps.find((a) => a.iconDataUrl)?.iconDataUrl;
      options.unshift({
        key: "system",
        kind: "system",
        appName: "系统默认关联",
        iconDataUrl: systemIcon,
        isDefault: true
      });
    }
    options.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    const defaultOption = options.find((opt) => opt.isDefault) || options[0];
    // 持久化解析结果（含图标），供下次进入同后缀文件瞬时回显
    try {
      const cacheKey = (info.ext || ext || "").toLowerCase();
      if (cacheKey) {
        const rc = loadResolvedCache(root);
        rc[cacheKey] = { ts: Date.now(), default: defaultOption, options };
        saveResolvedCache(root, rc);
      }
    } catch {
      // 写缓存异常不影响主流程
    }
    return { ext: info.ext, default: defaultOption, options };
  });

  // 读已解析缓存（瞬时，无枚举/无子进程），用于进入页面先显示真实图标
  handleIpc(IPC_CHANNELS.OPENERS_CACHED, (ext): CachedOpenWithResult | null => {
    const key = (ext || "").toLowerCase();
    if (!key) return null;
    const entry = loadResolvedCache(root)[key];
    if (!entry) return null;
    return {
      ext: key,
      default: entry.default,
      options: entry.options,
      stale: Date.now() - entry.ts > RESOLVED_OPENWITH_TTL_MS
    };
  });

  // 轻量默认打开方式：只用「用户首选程序」或「文件关联图标」，不触发注册表枚举与 PowerShell
  handleIpc(IPC_CHANNELS.OPENERS_QUICK_DEFAULT, async (assetId): Promise<QuickDefaultOpener> => {
    const info = getVaultAssetPath(root, assetId);
    const ext = (info.ext || "").toLowerCase();
    const preferred = getPreferredOpenerForExt(root, ext);
    if (preferred) {
      return {
        ext: info.ext,
        appName: preferred.appName,
        iconDataUrl: await getFileIconDataUrl(preferred.appPath),
        isCustom: true
      };
    }
    const icon = info.exists ? await getFileIconDataUrl(info.resolvedPath) : undefined;
    return { ext: info.ext, appName: "系统默认打开", iconDataUrl: icon, isCustom: false };
  });

  handleIpc(IPC_CHANNELS.SHELL_OPEN_ASSET, async (assetId) => {
    const info = getVaultAssetPath(root, assetId);
    if (!info.exists) {
      throw new Error(`原文件不存在或已移动：${info.resolvedPath}`);
    }
    const preferred = getPreferredOpenerForExt(root, info.ext);
    if (preferred) {
      launchFileWithApplication(info.resolvedPath, preferred.appPath);
      return true;
    }
    const openErr = await shell.openPath(info.resolvedPath);
    if (openErr) {
      throw new Error(`无法调用系统默认程序打开原件：${openErr}`);
    }
    return true;
  });

  handleIpc(IPC_CHANNELS.SHELL_OPEN_WITH_APP, async (assetId, appPath) => {
    const info = getVaultAssetPath(root, assetId);
    if (!info.exists) {
      throw new Error(`原文件不存在或已移动：${info.resolvedPath}`);
    }
    const allowedApp = await assertAllowedOpenerApp(root, info.ext, appPath);
    saveCustomOpener(root, { appPath: allowedApp });
    launchFileWithApplication(info.resolvedPath, allowedApp);
    return true;
  });

  handleIpc(IPC_CHANNELS.SHELL_OPEN_WITH_DIALOG, (assetId) => {
    const info = getVaultAssetPath(root, assetId);
    if (!info.exists) {
      throw new Error(`原文件不存在或已移动：${info.resolvedPath}`);
    }
    launchSystemOpenWithDialog(info.resolvedPath);
    return true;
  });

  handleIpc(IPC_CHANNELS.SHELL_REVEAL_ASSET, (assetId) => {
    const info = getVaultAssetPath(root, assetId);
    if (!info.exists) {
      throw new Error(`原文件不存在或已移动：${info.resolvedPath}`);
    }
    shell.showItemInFolder(info.resolvedPath);
    return true;
  });

  handleIpc(IPC_CHANNELS.SHELL_OPEN_DIR, async (target) => {
    const abs =
      typeof target === "string"
        ? assertAllowedVaultDirectory(root, target)
        : resolveVaultFolderPath(root, target, { ensureManagedExists: true });
    const err = await shell.openPath(abs);
    if (err) {
      throw new Error(`无法打开文件夹：${err}`);
    }
    return true;
  });

  handleIpc(IPC_CHANNELS.SHELL_OPEN_DATA_DIR, async () => {
    const err = await shell.openPath(root);
    if (err) {
      throw new Error(`无法打开本地数据目录：${err}`);
    }
    return true;
  });
}
