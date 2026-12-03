/**
 * 桌面端全中文本地化枚举与安全规则映射工具：
 * 将核心层返回的英文状态码、类别枚举与密钥安全扫描规则统一转为清晰中文，杜绝界面英文残留。
 */
import type { AssetKind, IndexStatus, OpenMode, SourceMode } from "@myvibe/core";

const INDEX_STATUS_LABELS: Record<IndexStatus, string> = {
  ready: "索引就绪",
  pending: "等待提取",
  unsupported_binary: "暂不支持文本提取的二进制格式",
  scanned_no_text: "未提取到纯文本（可能是扫描件）",
  missing_source: "原文件失联",
  error: "文本提取失败"
};

const NOTE_TOPIC_LABELS: Record<string, string> = {
  prefs: "偏好",
  pitfalls: "避坑",
  patterns: "方案",
  refs: "档案"
};

const ASSET_KIND_LABELS: Record<AssetKind, string> = {
  brick: "代码轮子",
  note: "经验笔记",
  file: "文件伴生便签"
};

const SOURCE_MODE_LABELS: Record<SourceMode, string> = {
  linked: "原地链接",
  managed: "本地托管"
};

const OPEN_MODE_LABELS: Record<OpenMode, string> = {
  inline_edit: "内嵌读写",
  external_app: "系统打开"
};

const SECURITY_RULE_LABELS: Record<string, string> = {
  "Private Key PEM Header": "私钥 PEM 头标记",
  "OpenAI/Anthropic API Key": "AI 模型 API 密钥",
  "GitHub Token": "GitHub 访问令牌",
  "Google API Key": "Google API 密钥",
  "AWS Access Key ID": "AWS 访问密钥 ID",
  "Hardcoded Secret Assignment": "硬编码敏感密钥赋值",
  "Marked with sensitive warning on local save": "本地保存时已标记含敏感提示"
};

export function formatIndexStatus(status: string): string {
  return INDEX_STATUS_LABELS[status as IndexStatus] || status;
}

export function formatNoteTopic(topic: string): string {
  return NOTE_TOPIC_LABELS[topic] || topic;
}

export function formatAssetKind(kind: string): string {
  return ASSET_KIND_LABELS[kind as AssetKind] || kind;
}

export function formatSourceMode(mode: string): string {
  return SOURCE_MODE_LABELS[mode as SourceMode] || mode;
}

export function formatOpenMode(mode: string): string {
  return OPEN_MODE_LABELS[mode as OpenMode] || mode;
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
