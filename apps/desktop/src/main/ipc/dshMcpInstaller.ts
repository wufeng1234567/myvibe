/**
 * DSH 桌面端 `cordis.patch.yml` 安全幂等写入工具（纯函数 + 文件落盘）：
 * - 不解析重排整份 YAML，保留原文件所有注释、模型配置与其他连接器条目
 * - 写入前自动备份原文件，并用临时文件原子替换
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { McpConnectInfo } from "../../shared/updaterIpcContract.js";

const ENTRY_ID = "mcp-server-myvibe";

function yamlStr(val: string): string {
  const posix = val.replace(/\\/g, "/");
  return JSON.stringify(posix);
}

export function buildDshMcpYamlEntry(info: McpConnectInfo, indent = "    "): string {
  const sub = `${indent}  `;
  const sub2 = `${sub}  `;
  const lines = [
    `${indent}- id: ${ENTRY_ID}`,
    `${sub}name: "@deepseek-ai/dsh-mcp-manager/server"`,
    `${sub}config:`,
    `${sub2}serverName: myvibe`,
    `${sub2}transport: stdio`,
    `${sub2}command: ${yamlStr(info.command)}`,
    `${sub2}args:`,
    ...info.args.map((a) => `${sub2}  - ${yamlStr(a)}`),
    `${sub2}env:`,
    ...Object.entries(info.env).map(([k, v]) => `${sub2}  ${k}: ${yamlStr(v)}`)
  ];
  return lines.join("\n");
}

/**
 * 纯文本幂等补丁：
 * - 若已存在 `- id: mcp-server-myvibe` 块（非 `disabled: true`），原地替换该块
 * - 否则在文件末尾追加标准 `- insert:` 段（若原文件仅含 `[]` 则替换为该段）
 */
export function patchCordisPatchYaml(raw: string, info: McpConnectInfo): {
  next: string;
  action: "inserted" | "updated";
} {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const normalized = raw.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");

  // 1) 查找已存在的 `- id: mcp-server-myvibe`（区分完整的 MCP server 块 vs 仅含 disabled 的块）
  const entryRe = /^(\s*)-\s+id:\s*mcp-server-myvibe\s*$/;
  let existingStart = -1;
  let existingEnd = -1;
  let existingIndent = "    ";
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(entryRe);
    if (!m) continue;
    const indentLen = m[1].length;
    let end = i + 1;
    let hasConfig = false;
    while (end < lines.length) {
      const line = lines[end];
      if (!line.trim()) {
        end += 1;
        continue;
      }
      const curIndent = (line.match(/^(\s*)/)?.[1] ?? "").length;
      if (curIndent < indentLen) break;
      if (curIndent === indentLen && /^\s*-\s+/.test(line)) break;
      if (/^\s*config:\s*$/.test(line) || /^\s*name:\s*["']?@deepseek-ai\/dsh-mcp-manager/.test(line)) {
        hasConfig = true;
      }
      end += 1;
    }
    if (hasConfig) {
      existingStart = i;
      existingEnd = end;
      existingIndent = m[1];
      break;
    }
  }

  let outLines: string[];
  let action: "inserted" | "updated";
  if (existingStart >= 0) {
    const replacement = buildDshMcpYamlEntry(info, existingIndent).split("\n");
    outLines = [...lines.slice(0, existingStart), ...replacement, ...lines.slice(existingEnd)];
    action = "updated";
  } else {
    const nonEmptyNonComment = lines.filter((l) => l.trim() && !l.trim().startsWith("#"));
    const block = `# MCP 服务器：由「拾叶 · MyVibe」一键接入管理\n- insert:\n${buildDshMcpYamlEntry(info, "    ")}`;
    if (nonEmptyNonComment.length === 0 || (nonEmptyNonComment.length === 1 && nonEmptyNonComment[0].trim() === "[]")) {
      const comments = lines.filter((l) => l.trim().startsWith("#"));
      outLines = [...comments, ...block.split("\n"), ""];
    } else {
      const trimmed = [...lines];
      while (trimmed.length > 0 && !trimmed[trimmed.length - 1].trim()) trimmed.pop();
      outLines = [...trimmed, "", ...block.split("\n"), ""];
    }
    action = "inserted";
  }

  // 若存在单独的 disabled: true 覆写块，注释/删除以免一键接入后仍处于停用状态
  const cleaned: string[] = [];
  for (let i = 0; i < outLines.length; i += 1) {
    const line = outLines[i];
    if (/^-\s+id:\s*mcp-server-myvibe\s*$/.test(line) && /^\s+disabled:\s*true\s*$/.test(outLines[i + 1] ?? "")) {
      i += 1;
      continue;
    }
    cleaned.push(line);
  }

  return { next: cleaned.join(eol).replace(/(\r?\n)+$/, eol), action };
}

export function resolveDshDesktopPatchPath(homeDir = os.homedir()): string {
  return path.join(homeDir, ".dsh", "profiles", "desktop", "cordis.patch.yml");
}

export function getDshMcpInstallStatus(homeDir = os.homedir()): {
  dshDetected: boolean;
  configPath: string;
  installed: boolean;
} {
  const configPath = resolveDshDesktopPatchPath(homeDir);
  const dshDir = path.join(homeDir, ".dsh");
  const dshDetected = fs.existsSync(dshDir);
  if (!fs.existsSync(configPath)) {
    return { dshDetected, configPath, installed: false };
  }
  const raw = fs.readFileSync(configPath, "utf8");
  const installed = /^\s*-\s+id:\s*mcp-server-myvibe\s*$/m.test(raw) && /serverName:\s*myvibe/.test(raw);
  return { dshDetected, configPath, installed };
}

export function installMyVibeMcpToDsh(info: McpConnectInfo, homeDir = os.homedir()): {
  ok: boolean;
  action: "inserted" | "updated";
  configPath: string;
  backupPath?: string;
  error?: string;
} {
  const configPath = resolveDshDesktopPatchPath(homeDir);
  if (!info.available) {
    return {
      ok: false,
      action: "inserted",
      configPath,
      error: `未找到内置 MCP 服务文件：${info.entryPath}`
    };
  }
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const existed = fs.existsSync(configPath);
    const raw = existed ? fs.readFileSync(configPath, "utf8") : "";
    let backupPath: string | undefined;
    if (existed) {
      backupPath = `${configPath}.bak-myvibe`;
      fs.writeFileSync(backupPath, raw, "utf8");
    }
    const { next, action } = patchCordisPatchYaml(raw, info);
    const tmpPath = `${configPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmpPath, next, "utf8");
    fs.renameSync(tmpPath, configPath);
    return { ok: true, action, configPath, backupPath };
  } catch (err) {
    return {
      ok: false,
      action: "inserted",
      configPath,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
