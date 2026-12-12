/**
 * 托盘快捷小窗的纯数据模型与格式化工具（零 Electron 依赖）：
 * 统一「文件 / 笔记 / 积木 / 动作」列表项结构、相对时间与速记文件命名。
 */
import type { BrickMeta, NoteMeta, VaultAsset, VaultSearchHit } from "@myvibe/core";
import { getFileCategoryIcon, type LineIconName } from "../../utils/i18nLabels.js";

export type TrayItemKind = "file" | "note" | "brick" | "action";

export interface TrayItem {
  key: string;
  kind: TrayItemKind;
  id: string;
  title: string;
  /** 次要信息行（目录 · 时间 / 分类 等） */
  meta: string;
  icon: LineIconName;
  pinned?: boolean;
  /** 搜索命中的正文片段（纯文本） */
  snippet?: string;
}

export interface TrayGroup {
  id: string;
  label: string;
  items: TrayItem[];
}

export type TrayMode = "search" | "capture";

/** 托管虚拟目录：速记统一归档于此，便于在文件台集中查看 */
export const CAPTURE_DIR = "速记";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** 相对时间：刚刚 / N 分钟前 / 今天 HH:mm / 昨天 / M月D日 / YYYY-MM-DD */
export function formatRelativeTime(input: string | number | undefined | null, now = Date.now()): string {
  const ts = typeof input === "number" ? input : Date.parse(String(input || ""));
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const diff = now - ts;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;

  const d = new Date(ts);
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (ts >= startOfToday) return `今天 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (ts >= startOfToday - 86_400_000) return "昨天";
  if (d.getFullYear() === today.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 托管文件标题可能带虚拟目录前缀（如 `速记/想法.md`），拆为 名称 + 目录 */
export function splitVaultTitle(title: string): { name: string; dir: string } {
  const clean = String(title || "").replace(/\\/g, "/");
  const idx = clean.lastIndexOf("/");
  if (idx < 0) return { name: clean, dir: "" };
  return { name: clean.slice(idx + 1), dir: clean.slice(0, idx) };
}

function joinMeta(...parts: Array<string | undefined | null>): string {
  return parts.filter((p) => Boolean(p && String(p).trim())).join(" · ");
}

export function assetActivityTs(asset: Pick<VaultAsset, "fileMtimeMs" | "updatedAt">): number {
  const updated = Date.parse(asset.updatedAt || "");
  return Math.max(Number(asset.fileMtimeMs) || 0, Number.isFinite(updated) ? updated : 0);
}

export function assetToItem(asset: VaultAsset, now = Date.now()): TrayItem {
  const { name, dir } = splitVaultTitle(asset.title);
  return {
    key: `file:${asset.id}`,
    kind: "file",
    id: asset.id,
    title: name || asset.title,
    meta: joinMeta(dir, formatRelativeTime(assetActivityTs(asset), now)),
    icon: getFileCategoryIcon(asset.category),
    pinned: Boolean(asset.pinned)
  };
}

export function hitToItem(hit: VaultSearchHit, now = Date.now()): TrayItem {
  const { name, dir } = splitVaultTitle(hit.title);
  const snippet = hit.matchedIn && hit.matchedIn !== "title" ? String(hit.snippet || "").trim() : "";
  return {
    key: `file:${hit.id}`,
    kind: "file",
    id: hit.id,
    title: name || hit.title,
    meta: joinMeta(dir, formatRelativeTime(hit.fileMtimeMs || hit.updatedAt, now)),
    icon: getFileCategoryIcon(hit.category),
    pinned: Boolean(hit.pinned),
    snippet: snippet || undefined
  };
}

export function noteToItem(note: NoteMeta, now = Date.now()): TrayItem {
  return {
    key: `note:${note.id}`,
    kind: "note",
    id: note.id,
    title: note.title || note.id,
    meta: joinMeta(note.topicLabel || note.topic, formatRelativeTime(note.updatedAt, now)),
    icon: "book"
  };
}

export function brickToItem(brick: BrickMeta, now = Date.now()): TrayItem {
  return {
    key: `brick:${brick.id}`,
    kind: "brick",
    id: brick.id,
    title: brick.title || brick.name || brick.id,
    meta: joinMeta(brick.categoryLabel || brick.category, formatRelativeTime(brick.updatedAt, now)),
    icon: "blocks"
  };
}

export function sortByUpdatedDesc<T extends { updatedAt: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
}

/** 速记文件名：首行足够短时直接作为名称，否则用时间戳 */
export function buildCaptureFileName(text: string, at = new Date()): string {
  const stamp = `${at.getFullYear()}${pad2(at.getMonth() + 1)}${pad2(at.getDate())}-${pad2(at.getHours())}${pad2(
    at.getMinutes()
  )}`;
  const firstLine = String(text || "")
    .split(/\r?\n/)[0]
    .replace(/^#+\s*/, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")
    .trim();
  if (firstLine && firstLine.length <= 28) return `${firstLine}.md`;
  return `速记-${stamp}.md`;
}
