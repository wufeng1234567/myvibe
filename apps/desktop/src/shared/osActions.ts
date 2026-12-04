/**
 * 桌面端与本地调试服务共享的操作系统级交互工具：
 * - 读取系统剪贴板复制的文件/文件夹列表（Windows WinForms FileDropList + 文本路径智能识别）
 * - 使用用户指定的应用程序启动原件，或唤起系统原生「打开方式」选择面板
 */
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { normalizeCandidatePath } from "@myvibe/core";

const execFileAsync = promisify(execFile);

/** 解析多行剪贴板文本中真实存在的本地文件或目录路径 */
export function extractValidPathsFromText(rawText: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of String(rawText || "").split(/\r?\n/)) {
    const clean = normalizeCandidatePath(line);
    if (!clean) continue;
    // 仅识别绝对路径（Windows 盘符 / UNC 路径或 Unix 根路径），避免将普通单词误判为当前工作目录相对文件
    const looksAbsolute = /^[a-zA-Z]:[\\/]/.test(clean) || clean.startsWith("\\\\") || clean.startsWith("/");
    if (!looksAbsolute) continue;
    const abs = path.resolve(clean);
    const key = process.platform === "win32" ? abs.toLowerCase() : abs;
    if (!seen.has(key) && fs.existsSync(abs)) {
      seen.add(key);
      out.push(abs);
    }
  }
  return out;
}

/** 读取操作系统剪贴板中复制的文件或文件夹路径列表 */
export async function readSystemClipboardPaths(): Promise<string[]> {
  if (process.platform === "win32") {
    try {
      // 直接通过 System.Windows.Forms.Clipboard 读取原生 CF_HDROP 字符串集合，避免 Get-Clipboard 通配符与分号语法坑
      const script = [
        "Add-Type -AssemblyName System.Windows.Forms",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
        "$drops = [System.Windows.Forms.Clipboard]::GetFileDropList()",
        "if ($drops -and $drops.Count -gt 0) { foreach ($p in $drops) { Write-Output $p } } else { $txt = [System.Windows.Forms.Clipboard]::GetText(); if ($txt) { Write-Output ('__TEXT__:' + $txt) } }"
      ].join("; ");

      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-Sta", "-Command", script],
        { encoding: "utf8", windowsHide: true, timeout: 5000 }
      );

      const trimmed = String(stdout || "").trim();
      if (!trimmed) return [];
      if (trimmed.startsWith("__TEXT__:")) {
        return extractValidPathsFromText(trimmed.slice("__TEXT__:".length));
      }

      const seen = new Set<string>();
      const paths: string[] = [];
      for (const line of trimmed.split(/\r?\n/)) {
        const clean = normalizeCandidatePath(line);
        if (!clean) continue;
        const abs = path.resolve(clean);
        const key = abs.toLowerCase();
        if (!seen.has(key) && fs.existsSync(abs)) {
          seen.add(key);
          paths.push(abs);
        }
      }
      return paths;
    } catch {
      return [];
    }
  }

  if (process.platform === "darwin") {
    try {
      const { stdout } = await execFileAsync("pbpaste", [], { encoding: "utf8", timeout: 3000 });
      return extractValidPathsFromText(stdout);
    } catch {
      return [];
    }
  }

  return [];
}

/** 将本地文件/文件夹路径列表写入操作系统原生剪贴板（Windows CF_HDROP，可直接在资源管理器粘贴） */
export async function writeSystemClipboardPaths(rawPaths: string[]): Promise<boolean> {
  const seen = new Set<string>();
  const validPaths: string[] = [];
  for (const raw of rawPaths || []) {
    const clean = normalizeCandidatePath(raw);
    if (!clean) continue;
    const abs = path.resolve(clean);
    const key = process.platform === "win32" ? abs.toLowerCase() : abs;
    if (!seen.has(key) && fs.existsSync(abs)) {
      seen.add(key);
      validPaths.push(abs);
    }
  }
  if (validPaths.length === 0) return false;

  if (process.platform === "win32") {
    try {
      // 通过环境变量传入 JSON 路径数组，彻底规避 PowerShell 单行脚本引号与特殊字符转义问题
      const script = [
        "Add-Type -AssemblyName System.Windows.Forms",
        "$arr = ConvertFrom-Json -InputObject $env:MYVIBE_CLIP_PATHS",
        "$col = New-Object System.Collections.Specialized.StringCollection",
        "foreach ($p in $arr) { if ($p -and (Test-Path -LiteralPath $p)) { [void]$col.Add($p) } }",
        "if ($col.Count -gt 0) { [System.Windows.Forms.Clipboard]::SetFileDropList($col); Write-Output 'OK' }"
      ].join("; ");

      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-Sta", "-Command", script],
        {
          encoding: "utf8",
          windowsHide: true,
          timeout: 5000,
          env: {
            ...process.env,
            MYVIBE_CLIP_PATHS: JSON.stringify(validPaths)
          }
        }
      );
      return String(stdout || "").trim() === "OK";
    } catch {
      return false;
    }
  }

  return false;
}

/** 使用指定的外部应用程序直接启动目标文件 */
export function launchFileWithApplication(targetFilePath: string, appPath: string): void {
  const absTarget = path.resolve(targetFilePath);
  const absApp = path.resolve(appPath);
  if (!fs.existsSync(absTarget)) {
    throw new Error(`原文件不存在：${absTarget}`);
  }
  if (!fs.existsSync(absApp)) {
    throw new Error(`指定的应用程序不存在：${absApp}`);
  }

  if (process.platform === "darwin" && absApp.endsWith(".app")) {
    const child = spawn("open", ["-a", absApp, absTarget], {
      detached: true,
      stdio: "ignore"
    });
    child.unref();
    return;
  }

  const child = spawn(absApp, [absTarget], {
    detached: true,
    stdio: "ignore",
    windowsHide: false
  });
  child.unref();
}

/** 唤起系统原生「打开方式」应用选择器 */
export function launchSystemOpenWithDialog(targetFilePath: string): void {
  const absTarget = path.resolve(targetFilePath);
  if (!fs.existsSync(absTarget)) {
    throw new Error(`原文件不存在：${absTarget}`);
  }

  if (process.platform === "win32") {
    const child = spawn("rundll32.exe", ["shell32.dll,OpenAs_RunDLL", absTarget], {
      detached: true,
      stdio: "ignore"
    });
    child.unref();
    return;
  }

  throw new Error("当前操作系统不支持原生打开方式面板，请直接选择本地应用程序。");
}
