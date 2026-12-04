/**
 * 经验笔记正交分类内核（端层领域 domain、项目归属 projects、智能推断与标签去重清洗）：
 * - 保持 <topic>/<slug> 双段物理 ID 不变，向后兼容所有历史笔记与 PROFILE 引用
 * - 通过正交字段让笔记在人眼浏览（UI 分组/筛选）与 AI 检索（recallContext）中清晰区分前/后端/全栈与具体项目
 */
import type { NoteDomain } from "../schemas/index.js";

export const NOTE_DOMAINS: readonly NoteDomain[] = [
  "frontend",
  "backend",
  "fullstack",
  "mobile",
  "desktop",
  "ai",
  "engineering",
  "personal"
] as const;

export const NOTE_DOMAIN_LABELS: Record<NoteDomain, string> = {
  frontend: "前端",
  backend: "后端",
  fullstack: "全栈",
  mobile: "移动端",
  desktop: "桌面端",
  ai: "AI/Agent",
  engineering: "通用工程",
  personal: "个人档案"
};

const DOMAIN_ALIASES: Record<string, NoteDomain> = {
  frontend: "frontend",
  "前端": "frontend",
  web: "frontend",
  "web前端": "frontend",
  "web ui": "frontend",
  ui: "frontend",
  h5: "frontend",
  backend: "backend",
  "后端": "backend",
  server: "backend",
  api: "backend",
  "服务端": "backend",
  fullstack: "fullstack",
  "full-stack": "fullstack",
  full_stack: "fullstack",
  "全栈": "fullstack",
  "前后端": "fullstack",
  mobile: "mobile",
  "移动端": "mobile",
  "小程序": "mobile",
  miniprogram: "mobile",
  miniapp: "mobile",
  "微信小程序": "mobile",
  uniapp: "mobile",
  "uni-app": "mobile",
  android: "mobile",
  ios: "mobile",
  flutter: "mobile",
  desktop: "desktop",
  "桌面端": "desktop",
  "桌面": "desktop",
  client: "desktop",
  "客户端": "desktop",
  electron: "desktop",
  tauri: "desktop",
  ai: "ai",
  "ai/agent": "ai",
  agent: "ai",
  llm: "ai",
  "大模型": "ai",
  "人工智能": "ai",
  engineering: "engineering",
  "通用工程": "engineering",
  "通用": "engineering",
  "工程": "engineering",
  "工程规范": "engineering",
  general: "engineering",
  workflow: "engineering",
  git: "engineering",
  personal: "personal",
  "个人档案": "personal",
  "个人": "personal",
  resume: "personal",
  "简历": "personal",
  profile: "personal"
};

const GLOBAL_PROJECT_PLACEHOLDERS = new Set([
  "",
  "通用",
  "跨项目通用",
  "全局",
  "全部项目",
  "all",
  "global",
  "common",
  "general",
  "__global__"
]);

const REDUNDANT_META_TAGS = new Set([
  "prefs",
  "pitfalls",
  "patterns",
  "refs",
  "note",
  "notes",
  "偏好",
  "避坑",
  "方案",
  "档案",
  "设计偏好",
  "通用方案"
]);

function normalizeTokenKey(value: string): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s._-]+/g, "");
}

/** 将端层英文键或中文/常见别名归一化为受控枚举 */
export function normalizeNoteDomain(raw?: string | null): NoteDomain | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if ((NOTE_DOMAINS as readonly string[]).includes(trimmed)) {
    return trimmed as NoteDomain;
  }
  return DOMAIN_ALIASES[trimmed];
}

/** 返回简洁中文端层名 */
export function formatNoteDomainLabel(domain?: string | null): string {
  const normalized = normalizeNoteDomain(domain);
  if (normalized) return NOTE_DOMAIN_LABELS[normalized];
  const raw = String(domain || "").trim();
  return raw || NOTE_DOMAIN_LABELS.engineering;
}

/** 归一化专属项目短名：剥离「通用/global」占位词并大小写不敏感去重 */
export function normalizeNoteProjects(projects?: string[] | null): string[] {
  if (!Array.isArray(projects)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of projects) {
    const trimmed = String(item ?? "").trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (GLOBAL_PROJECT_PLACEHOLDERS.has(lower)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(trimmed);
  }
  return out;
}

/** 根据标题、摘要、技术栈与标签推断经验笔记主端层 */
export function inferNoteDomain(input: {
  id?: string;
  topic?: string;
  title?: string;
  summary?: string;
  stack?: string[];
  tags?: string[];
}): NoteDomain {
  const idLower = String(input.id || "").toLowerCase();
  const titleLower = String(input.title || "").toLowerCase();
  const summaryLower = String(input.summary || "").toLowerCase();
  const stackItems = (Array.isArray(input.stack) ? input.stack : []).map((s) =>
    String(s || "").toLowerCase()
  );
  const tagItems = (Array.isArray(input.tags) ? input.tags : []).map((t) =>
    String(t || "").toLowerCase()
  );
  const fullText = [idLower, titleLower, summaryLower, ...stackItems, ...tagItems].join(" ");
  const hasWord = (kw: string) => fullText.includes(kw.toLowerCase());

  // 1. 个人档案 / 简历类
  if (
    hasWord("resume") ||
    hasWord("简历") ||
    hasWord("求职") ||
    hasWord("教育背景")
  ) {
    return "personal";
  }

  // 2. 跨端工程协作与基础研发流程规范（Git 提交、版本号、注释原则、夹具）
  if (
    hasWord("git-commit") ||
    hasWord("versioning") ||
    hasWord("coding-and-comments") ||
    hasWord("file-test-fixtures") ||
    hasWord("小步提交") ||
    hasWord("版本号") ||
    hasWord("注释规范") ||
    hasWord("测试夹具") ||
    hasWord("测试素材库")
  ) {
    return "engineering";
  }

  // 前后端信号探测（供全栈 / 前端 / 后端联合判别）
  const hasClientUiSignal =
    hasWord("vue") ||
    hasWord("react") ||
    hasWord("uniapp") ||
    hasWord("uni-app") ||
    hasWord("微信小程序") ||
    hasWord("element plus") ||
    hasWord("next") ||
    hasWord("nuxt") ||
    hasWord("flutter");

  const hasBackendServiceSignal =
    hasWord("fastapi") ||
    hasWord("spring boot") ||
    hasWord("springboot") ||
    hasWord("express") ||
    hasWord("fastify") ||
    hasWord("koa") ||
    hasWord("nestjs") ||
    hasWord("django") ||
    hasWord("flask") ||
    hasWord("postgresql") ||
    hasWord("mysql") ||
    hasWord("sqlalchemy");

  // 3. 同时具备端侧 UI 与服务端服务信号 -> 全栈
  if (hasClientUiSignal && hasBackendServiceSignal) {
    return "fullstack";
  }

  // 4. 移动端 / 小程序
  if (
    hasWord("uniapp") ||
    hasWord("uni-app") ||
    hasWord("微信小程序") ||
    hasWord("小程序") ||
    hasWord("android") ||
    hasWord("google play") ||
    hasWord("flutter") ||
    hasWord("mumu") ||
    hasWord("ios")
  ) {
    return "mobile";
  }

  // 5. 桌面客户端原生能力（排除纯前端 CSS/Web UX 规范借用 Electron 宿主的情况）
  const hasNativeDesktopSignal =
    hasWord("tauri") ||
    hasWord("win32") ||
    hasWord("wpf") ||
    hasWord("pyqt") ||
    hasWord("clipboard") ||
    hasWord("剪贴板") ||
    hasWord("sqlite") ||
    hasWord("主进程") ||
    hasWord("preload") ||
    hasWord("ipc") ||
    hasWord("powershell") ||
    hasWord("tray") ||
    hasWord("窗口置顶");
  const isPureWebLayoutRule =
    (hasWord("css") || hasWord("web ui") || hasWord("ux design") || hasWord("responsive qa")) &&
    !hasNativeDesktopSignal;

  if (
    hasNativeDesktopSignal ||
    (hasWord("electron") && !isPureWebLayoutRule) ||
    hasWord("桌面端") ||
    hasWord("桌面应用")
  ) {
    return "desktop";
  }

  // 6. AI / Agent / 模型网关（使用精准组合词，避免「Agent 不做某事」类前端/测试规则误入 AI 域）
  if (
    hasWord("llm") ||
    hasWord("magpie") ||
    hasWord("langgraph") ||
    hasWord("model-selection") ||
    hasWord("ai/agent") ||
    hasWord("ai-agent") ||
    hasWord("subagent") ||
    hasWord("模型选型") ||
    hasWord("flash 模型") ||
    hasWord("大模型") ||
    hasWord("多模态") ||
    hasWord("prompt")
  ) {
    return "ai";
  }

  // 7. 前端 UI 与交互
  if (
    hasWord("vue") ||
    hasWord("react") ||
    hasWord("css") ||
    hasWord("tailwind") ||
    hasWord("sidebar") ||
    hasWord("collapsible") ||
    hasWord("sticky") ||
    hasWord("ui-qa") ||
    hasWord("响应式") ||
    hasWord("低心智") ||
    hasWord("前端") ||
    hasWord("web ui") ||
    hasWord("ux design")
  ) {
    return "frontend";
  }

  // 8. 后端 / 文档解析流水线 / 数据库 / 服务端
  if (
    hasBackendServiceSignal ||
    hasWord("node.js") ||
    hasWord("nodejs") ||
    hasWord("mammoth") ||
    hasWord("pdfkit") ||
    hasWord("sheetjs") ||
    hasWord("omml") ||
    hasWord("redis") ||
    hasWord("mongodb") ||
    hasWord("docker") ||
    hasWord("nginx") ||
    hasWord("后端") ||
    hasWord("数据库")
  ) {
    return "backend";
  }

  // 9. 兜底通用工程
  return "engineering";
}

/** 清洗与体裁、端层、项目、技术栈完全重复或口水化的冗余标签 */
export function sanitizeNoteTags(
  tags: string[],
  ctx: {
    topic?: string;
    domain?: NoteDomain;
    stack?: string[];
    projects?: string[];
  } = {}
): string[] {
  if (!Array.isArray(tags)) return [];

  const excludedExact = new Set<string>(REDUNDANT_META_TAGS);
  const excludedCanon = new Set<string>();

  if (ctx.topic) {
    excludedExact.add(ctx.topic.trim().toLowerCase());
  }
  if (ctx.domain) {
    excludedExact.add(ctx.domain.toLowerCase());
    excludedExact.add(NOTE_DOMAIN_LABELS[ctx.domain].toLowerCase());
  }
  for (const s of ctx.stack || []) {
    const clean = String(s || "").trim();
    if (!clean) continue;
    excludedExact.add(clean.toLowerCase());
    const canon = normalizeTokenKey(clean);
    if (canon) excludedCanon.add(canon);
  }
  for (const p of ctx.projects || []) {
    const clean = String(p || "").trim();
    if (!clean) continue;
    excludedExact.add(clean.toLowerCase());
    const canon = normalizeTokenKey(clean);
    if (canon) excludedCanon.add(canon);
  }

  const seenLower = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const trimmed = String(raw ?? "").trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    const canon = normalizeTokenKey(trimmed);
    if (excludedExact.has(lower) || (canon && excludedCanon.has(canon))) {
      continue;
    }
    if (seenLower.has(lower)) continue;
    seenLower.add(lower);
    out.push(trimmed);
  }
  return out;
}
