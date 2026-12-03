/**
 * 用户自定义文件打开程序注册表（持久化于 `<MYVIBE_HOME>/openers.json`）：
 * 允许用户自由指定任意本地可执行程序打开重型文件，并可按后缀记住首选程序，摆脱系统恶意默认关联。
 */
import fs from "node:fs";
import path from "node:path";
import type { CustomOpenerApp } from "../schemas/index.js";

const OPENERS_FILE = "openers.json";

function normalizeExt(ext: string): string {
  const trimmed = String(ext || "").trim().toLowerCase();
  if (!trimmed) return "";
  return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}

function getOpenersFilePath(root: string): string {
  return path.join(path.resolve(root), OPENERS_FILE);
}

export function listCustomOpeners(root: string): CustomOpenerApp[] {
  const fp = getOpenersFilePath(root);
  if (!fs.existsSync(fp)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8")) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is CustomOpenerApp => Boolean(item && typeof item.appPath === "string"))
      .map((item) => ({
        appPath: path.resolve(item.appPath),
        appName: String(item.appName || path.basename(item.appPath, path.extname(item.appPath))),
        defaultForExts: Array.isArray(item.defaultForExts)
          ? [...new Set(item.defaultForExts.map(normalizeExt).filter(Boolean))]
          : [],
        lastUsedAt: String(item.lastUsedAt || "")
      }));
  } catch {
    return [];
  }
}

function writeCustomOpeners(root: string, list: CustomOpenerApp[]): void {
  const fp = getOpenersFilePath(root);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, `${JSON.stringify(list, null, 2)}\n`, "utf8");
}

/** 登记或更新一个外部打开程序；若 `setDefaultForExt` 传入后缀则设为该后缀的首选程序 */
export function saveCustomOpener(
  root: string,
  payload: { appPath: string; appName?: string; setDefaultForExt?: string }
): CustomOpenerApp[] {
  const absApp = path.resolve(payload.appPath);
  if (!fs.existsSync(absApp)) {
    throw new Error(`指定的应用程序不存在：${absApp}`);
  }
  const targetExt = payload.setDefaultForExt ? normalizeExt(payload.setDefaultForExt) : "";
  const list = listCustomOpeners(root);
  const now = new Date().toISOString();

  if (targetExt) {
    for (const item of list) {
      if (item.appPath.toLowerCase() !== absApp.toLowerCase()) {
        item.defaultForExts = item.defaultForExts.filter((e) => e !== targetExt);
      }
    }
  }

  const existing = list.find((item) => item.appPath.toLowerCase() === absApp.toLowerCase());
  const computedName =
    payload.appName?.trim() || existing?.appName || path.basename(absApp, path.extname(absApp));

  if (existing) {
    existing.appName = computedName;
    existing.lastUsedAt = now;
    if (targetExt && !existing.defaultForExts.includes(targetExt)) {
      existing.defaultForExts.push(targetExt);
    }
  } else {
    list.unshift({
      appPath: absApp,
      appName: computedName,
      defaultForExts: targetExt ? [targetExt] : [],
      lastUsedAt: now
    });
  }

  list.sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
  writeCustomOpeners(root, list);
  return list;
}

export function clearDefaultOpenerForExt(root: string, ext: string): CustomOpenerApp[] {
  const cleanExt = normalizeExt(ext);
  const list = listCustomOpeners(root);
  for (const item of list) {
    item.defaultForExts = item.defaultForExts.filter((e) => e !== cleanExt);
  }
  writeCustomOpeners(root, list);
  return list;
}

export function getPreferredOpenerForExt(root: string, ext: string): CustomOpenerApp | null {
  const cleanExt = normalizeExt(ext);
  if (!cleanExt) return null;
  const list = listCustomOpeners(root);
  const matched = list.find((item) => item.defaultForExts.includes(cleanExt) && fs.existsSync(item.appPath));
  return matched || null;
}
