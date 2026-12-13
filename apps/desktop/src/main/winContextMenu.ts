/**
 * Windows 桌面 / 资源管理器右键菜单（HKCU 当前用户级别，免管理员权限）控制模块：
 * - 严格保持零 Electron 运行时依赖，便于纯 Node 单测验证命令行与注册表键值构造逻辑
 * - 所有 `reg.exe` 调用强制开启 `windowsHide: true`，杜绝设置开关切换时弹出黑框闪烁
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import type { WinContextMenuStatus } from "../shared/quickNoteIpcContract.js";

export const WIN_CONTEXT_MENU_REG_KEY =
  "HKCU\\Software\\Classes\\Directory\\Background\\shell\\MyVibeQuickNote";
export const WIN_CONTEXT_MENU_LABEL = "拾叶 · 随手记";

export interface WinContextMenuCommandOptions {
  isPackaged: boolean;
  execPath: string;
  repoRoot: string;
  iconPath?: string;
}

/** 构造写入注册表 `(Default)` 的静默启动命令与图标路径，兼容打包版直启与本地开发 JScript 启动器 */
export function buildWinContextMenuCommand(opts: WinContextMenuCommandOptions): {
  command: string;
  icon: string;
} {
  if (opts.isPackaged) {
    return {
      command: `"${opts.execPath}" --quick-note`,
      icon: `"${opts.execPath}",0`
    };
  }
  const jscriptLauncher = path.join(opts.repoRoot, "scripts", "launch-desktop-dev.js");
  return {
    command: `wscript.exe //nologo //E:JScript "${jscriptLauncher}" --quick-note`,
    icon: opts.iconPath ? `"${opts.iconPath}",0` : `"${opts.execPath}",0`
  };
}

/** 解码 Windows reg.exe 命令行缓冲输出：优先按 UTF-8 严格解码，失败回退中文 Windows 常见 GBK */
export function decodeWinCmdOutput(buf: Buffer | string | null | undefined): string {
  if (buf == null) return "";
  if (typeof buf === "string") return buf;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder("gbk").decode(buf);
    } catch {
      return buf.toString("utf8");
    }
  }
}

function runRegCommand(args: string[]): string {
  const out = execFileSync("reg.exe", args, {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"]
  });
  return decodeWinCmdOutput(out);
}

function formatRegError(err: unknown): string {
  if (!err || typeof err !== "object") return String(err);
  const e = err as { message?: string; stderr?: Buffer | string; stdout?: Buffer | string };
  const stderr = decodeWinCmdOutput(e.stderr).trim();
  const stdout = decodeWinCmdOutput(e.stdout).trim();
  return [stderr, stdout, e.message || ""].filter(Boolean).join("\n");
}

function queryRegisteredCommand(): string | undefined {
  try {
    const out = runRegCommand(["query", `${WIN_CONTEXT_MENU_REG_KEY}\\command`, "/ve"]);
    const match = out.match(/REG_\w+\s+(.+)\r?\n?/i);
    return match?.[1]?.trim() || undefined;
  } catch {
    return undefined;
  }
}

/** 查询当前 Windows 桌面 / 文件夹空白区右键菜单「拾叶 · 随手记」挂载状态 */
export function getWinContextMenuStatus(
  opts: WinContextMenuCommandOptions,
  platform: NodeJS.Platform = process.platform
): WinContextMenuStatus {
  if (platform !== "win32") {
    return { supported: false, enabled: false };
  }
  const existingCommand = queryRegisteredCommand();
  return {
    supported: true,
    enabled: Boolean(existingCommand),
    command: existingCommand || buildWinContextMenuCommand(opts).command
  };
}

/** 开启或移除 HKCU 级 Windows 桌面右键菜单入口 */
export function setWinContextMenuEnabled(
  opts: WinContextMenuCommandOptions,
  enabled: boolean,
  platform: NodeJS.Platform = process.platform
): WinContextMenuStatus {
  if (platform !== "win32") {
    return { supported: false, enabled: false, error: "仅支持 Windows 系统桌面右键菜单" };
  }

  try {
    if (enabled) {
      const { command, icon } = buildWinContextMenuCommand(opts);
      runRegCommand(["add", WIN_CONTEXT_MENU_REG_KEY, "/ve", "/t", "REG_SZ", "/d", WIN_CONTEXT_MENU_LABEL, "/f"]);
      runRegCommand(["add", WIN_CONTEXT_MENU_REG_KEY, "/v", "Icon", "/t", "REG_SZ", "/d", icon, "/f"]);
      runRegCommand(["add", `${WIN_CONTEXT_MENU_REG_KEY}\\command`, "/ve", "/t", "REG_SZ", "/d", command, "/f"]);
    } else if (queryRegisteredCommand()) {
      try {
        runRegCommand(["delete", WIN_CONTEXT_MENU_REG_KEY, "/f"]);
      } catch (err) {
        const detail = formatRegError(err);
        // 键本就不存在时视为已成功关闭
        if (!/unable to find|找不到/i.test(detail)) {
          throw new Error(detail);
        }
      }
    }
    return getWinContextMenuStatus(opts, platform);
  } catch (err) {
    const detail = formatRegError(err);
    return {
      ...getWinContextMenuStatus(opts, platform),
      error: detail
    };
  }
}
