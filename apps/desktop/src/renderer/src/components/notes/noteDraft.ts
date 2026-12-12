/**
 * 经验笔记编辑草稿：表单类型、体裁模板骨架，以及「新建 / 编辑 / AI 提炼种子」三种草稿的构造函数。
 * 均为纯函数（仅依赖 @myvibe/core 的端层推断），由 NotesView 外壳写入响应式 form，由 NoteEditorPane 编辑。
 */
import type { NoteDomain, NoteMeta, NoteTopic } from "@myvibe/core";
import { inferNoteDomain } from "@myvibe/core/browser";
import { GLOBAL_PROJECT_KEY } from "./notesFilter.js";

/** 编辑器视图模式：仅编辑 / 分屏实时预览 / 全宽预览 */
export type NoteEditorMode = "edit" | "split" | "preview";

/** 笔记编辑表单（逗号分隔字段以文本形式保存，提交时再拆分） */
export interface NoteFormState {
  id: string;
  title: string;
  summary: string;
  domain: NoteDomain;
  /** 用户是否手动点选过端层（点选后不再自动推断） */
  domainTouched: boolean;
  projects: string[];
  customProjectDraft: string;
  tagsText: string;
  stackText: string;
  aliasesText: string;
  symptomsText: string;
  relatedBricksText: string;
  content: string;
}

/** 来自文件台「AI 提炼为笔记」的草稿种子（与 VaultView 的 NoteDraftSeed 结构一致） */
export interface NoteSeedLike {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  stack?: string[];
  content: string;
}

/** 四种体裁的专题模板（新建笔记时按体裁预填正文骨架） */
export const NOTE_TOPIC_TEMPLATES: ReadonlyArray<{ topic: NoteTopic; label: string; skeleton: string }> = [
  {
    topic: "prefs",
    label: "偏好",
    skeleton: "# 标题\n\n## 核心原则\n- \n\n## 推荐做法\n- \n\n## 禁止事项\n- \n"
  },
  {
    topic: "pitfalls",
    label: "避坑",
    skeleton: "# 标题\n\n## 触发症状\n- \n\n## 根因分析\n- \n\n## 已验证解法\n- \n"
  },
  {
    topic: "patterns",
    label: "方案",
    skeleton: "# 标题\n\n## 适用场景\n- \n\n## 核心架构与状态\n- \n\n## 边界约束\n- \n"
  },
  {
    topic: "refs",
    label: "档案",
    skeleton: "# 标题\n\n## 事实与关键指标\n- \n\n## 可复用片段\n- \n\n## 适用边界\n- \n"
  }
];

/** 视为「尚未真正书写」的起始骨架正文集合（切换模板时允许直接覆盖） */
export const STARTER_SKELETONS = new Set<string>([
  "# 标题\n\n## 核心内容\n",
  ...NOTE_TOPIC_TEMPLATES.map((t) => t.skeleton.trim())
]);

/** 创建一份空白表单 */
export function createEmptyNoteForm(): NoteFormState {
  return {
    id: "",
    title: "",
    summary: "",
    domain: "engineering",
    domainTouched: false,
    projects: [],
    customProjectDraft: "",
    tagsText: "",
    stackText: "",
    aliasesText: "",
    symptomsText: "",
    relatedBricksText: "",
    content: ""
  };
}

/** 新建笔记草稿：体裁取当前筛选体裁（无效则「避坑」），端层/项目预置为当前筛选的首个端层与专属项目 */
export function buildNewNoteDraft(
  currentTopic: string,
  facetDomains: string[] | undefined,
  facetProjects: string[] | undefined
): NoteFormState {
  const initTopic = (NOTE_TOPIC_TEMPLATES.some((t) => t.topic === currentTopic)
    ? currentTopic
    : "pitfalls") as NoteTopic;
  const tpl = NOTE_TOPIC_TEMPLATES.find((t) => t.topic === initTopic) || NOTE_TOPIC_TEMPLATES[1];
  const presetDom = facetDomains?.[0] as NoteDomain | undefined;
  const presetProjs = (facetProjects || []).filter((p) => p !== GLOBAL_PROJECT_KEY);
  return {
    ...createEmptyNoteForm(),
    id: `${initTopic}/`,
    domain: presetDom || inferNoteDomain({ id: `${initTopic}/` }),
    domainTouched: Boolean(presetDom),
    projects: presetProjs,
    content: tpl.skeleton
  };
}

/** 编辑已有笔记：由元数据与正文还原表单（端层视为已手动确认） */
export function buildEditNoteDraft(m: NoteMeta, content: string): NoteFormState {
  return {
    ...createEmptyNoteForm(),
    id: m.id,
    title: m.title || "",
    summary: m.summary || "",
    domain: (m.domain as NoteDomain) || inferNoteDomain(m),
    domainTouched: true,
    projects: [...(m.projects || [])],
    tagsText: (m.tags || []).join(", "),
    stackText: (m.stack || []).join(", "),
    aliasesText: (m.aliases || []).join(", "),
    symptomsText: (m.symptoms || []).join(", "),
    relatedBricksText: (m.relatedBricks || []).join(", "),
    content
  };
}

/** AI 提炼种子草稿：端层按种子内容自动推断，用户后续仍可手动改选 */
export function buildSeedNoteDraft(seed: NoteSeedLike): NoteFormState {
  return {
    ...createEmptyNoteForm(),
    id: seed.id,
    title: seed.title,
    summary: seed.summary,
    domain: inferNoteDomain({
      id: seed.id,
      title: seed.title,
      summary: seed.summary,
      stack: seed.stack || [],
      tags: seed.tags || []
    }),
    tagsText: (seed.tags || []).join(", "),
    stackText: (seed.stack || []).join(", "),
    content: seed.content
  };
}
