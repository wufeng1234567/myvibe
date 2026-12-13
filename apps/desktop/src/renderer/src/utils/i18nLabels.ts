/**
 * 桌面端全中文本地化枚举、文件类别图标与体积格式化工具：
 * 统一将核心层枚举、文件后缀与安全扫描规则转为清晰简洁的中文展示。
 */
import type { FileCategory, IndexStatus, OpenMode, SourceMode } from "@myvibe/core";
import { formatNoteDomainLabel } from "@myvibe/core/browser";

export type LineIconName =
  | "folder"
  | "folder-plus"
  | "blocks"
  | "book"
  | "code"
  | "shield"
  | "search"
  | "refresh"
  | "plus"
  | "upload"
  | "clipboard"
  | "app-window"
  | "external"
  | "folder-open"
  | "file-pdf"
  | "file-word"
  | "file-sheet"
  | "file-slides"
  | "file-code"
  | "file-archive"
  | "file-globe"
  | "file-image"
  | "file-text"
  | "trash"
  | "check"
  | "alert"
  | "edit"
  | "eye"
  | "wrench"
  | "arrow-left"
  | "chevron-left"
  | "chevron-right"
  | "chevron-down"
  | "chevron-up"
  | "more"
  | "x"
  | "list-tree"
  | "maximize"
  | "minimize"
  | "tag"
  | "sparkles"
  | "terminal"
  | "user"
  | "history"
  | "git-branch"
  | "columns"
  | "pin"
  | "sun"
  | "moon"
  | "settings";

const INDEX_STATUS_LABELS: Record<IndexStatus, string> = {
  ready: "已索引",
  pending: "提取中",
  unsupported_binary: "二进制文件",
  scanned_no_text: "无纯文本层",
  missing_source: "原件失联",
  error: "解析失败"
};

const NOTE_TOPIC_LABELS: Record<string, string> = {
  prefs: "偏好",
  pitfalls: "避坑",
  patterns: "方案",
  refs: "档案"
};

const ASSET_KIND_LABELS: Record<string, string> = {
  brick: "代码轮子",
  note: "经验笔记",
  file: "文件伴生便签",
  config: "网关配置",
  persona: "开发画像"
};

const SOURCE_MODE_LABELS: Record<SourceMode, string> = {
  linked: "链接",
  managed: "托管"
};

const OPEN_MODE_LABELS: Record<OpenMode, string> = {
  inline_edit: "可内联编辑",
  external_app: "只读预览"
};

const FILE_CATEGORY_ICONS: Record<FileCategory, LineIconName> = {
  pdf: "file-pdf",
  word: "file-word",
  excel: "file-sheet",
  presentation: "file-slides",
  markdown: "file-text",
  text: "file-text",
  html: "file-globe",
  xml: "file-code",
  code: "file-code",
  archive: "file-archive",
  image: "file-image",
  other: "file-text"
};

const SECURITY_RULE_LABELS: Record<string, string> = {
  "Private Key PEM Header": "私钥 PEM 头标记",
  "OpenAI/Anthropic API Key": "AI 模型 API 密钥",
  "GitHub Token": "GitHub 访问令牌",
  "Google API Key": "Google API 密钥",
  "AWS Access Key ID": "AWS 访问密钥 ID",
  "Hardcoded Secret Assignment": "硬编码敏感密钥赋值",
  "Marked with sensitive warning on local save": "本地保存时已标记含敏感提示",
  "Tracked in Git repository": "敏感配置文件已被纳入 Git 版本追踪"
};

export function formatIndexStatus(status: string): string {
  return INDEX_STATUS_LABELS[status as IndexStatus] || status;
}

export function formatNoteTopic(topic: string): string {
  return NOTE_TOPIC_LABELS[topic] || topic;
}

export function formatNoteDomain(domain?: string | null): string {
  return formatNoteDomainLabel(domain);
}

export function formatAssetKind(kind: string): string {
  return ASSET_KIND_LABELS[kind] || kind;
}

export function formatSourceMode(mode: string): string {
  return SOURCE_MODE_LABELS[mode as SourceMode] || mode;
}

export function formatOpenMode(mode: string): string {
  return OPEN_MODE_LABELS[mode as OpenMode] || mode;
}

const FILE_CATEGORY_LABELS: Record<FileCategory, string> = {
  pdf: "PDF",
  word: "Word",
  excel: "Excel / 表格",
  presentation: "PPT / 演示文稿",
  markdown: "Markdown",
  text: "纯文本",
  html: "网页 HTML",
  xml: "XML",
  code: "源码文件",
  archive: "压缩包",
  image: "图片",
  other: "其他格式"
};

export function formatFileCategory(category?: FileCategory): string {
  return (category && FILE_CATEGORY_LABELS[category]) || "其他格式";
}

export function getFileCategoryIcon(category?: FileCategory): LineIconName {
  return (category && FILE_CATEGORY_ICONS[category]) || "file-text";
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatSecurityRule(rule: string): string {
  return SECURITY_RULE_LABELS[rule] || rule;
}

export function formatSecurityReason(reason: string): string {
  if (SECURITY_RULE_LABELS[reason]) {
    return SECURITY_RULE_LABELS[reason];
  }
  const colonIdx = reason.indexOf(": ");
  if (colonIdx > 0) {
    const fileLabel = reason.slice(0, colonIdx);
    const ruleName = reason.slice(colonIdx + 2);
    return `${fileLabel}：${formatSecurityRule(ruleName)}`;
  }
  return reason;
}
