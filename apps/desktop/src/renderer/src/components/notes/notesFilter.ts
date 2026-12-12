/**
 * 经验笔记「四维正交筛选 + 分组」纯函数模块（体裁 topic × 端层 domain × 项目 projects × 技术栈/标签）。
 *
 * 约束：零 vue / electron / DOM 运行时依赖，仅使用 `import type`，相对导入显式 `.js` 后缀，
 * 可在 NodeNext + 纯 Node 环境（desktop 单测）下直接运行。
 * 需要运行时数据（端层顺序、端层中文名）一律通过参数注入，避免引入 `@myvibe/core/browser` 与 i18n 模块。
 */
import type { NoteDomain, NoteMeta } from "@myvibe/core";
import type { ActiveFacetValues, FacetDimension, FacetOptionItem } from "../common/facetFilterTypes.js";

/** 「跨项目通用」在项目维度里的特殊取值（对应 projects 为空的笔记） */
export const GLOBAL_PROJECT_KEY = "__global__";

/** 笔记列表分组后的单个分区（供 CollapsibleFolderSection 渲染） */
export interface NoteGroupSection {
  key: string;
  title: string;
  hint?: string;
  badgeText?: string;
  badgeTone?: "solid" | "muted";
  items: NoteMeta[];
}

/** 端层格式化函数（注入，避免依赖 i18n 模块） */
export type DomainLabelFormatter = (domain: string) => string;

/** 空的四维筛选值 */
export function createEmptyFacets(): ActiveFacetValues {
  return { domain: [], project: [], stack: [], tag: [] };
}

/** 从任意持久化数据还原四维筛选值（容错：非数组一律视为空） */
export function restoreFacets(saved: object | undefined | null): ActiveFacetValues {
  const pick = (key: string): string[] => {
    const v = (saved as Record<string, unknown> | undefined | null)?.[key];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  };
  return { domain: pick("domain"), project: pick("project"), stack: pick("stack"), tag: pick("tag") };
}

/** 逗号（含全角逗号）分隔文本 → 去空白字符串数组 */
export function splitList(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 笔记的端层（缺省按 engineering 处理） */
function domainOf(n: NoteMeta): NoteDomain {
  return (n.domain as NoteDomain) || "engineering";
}

/** 体裁一级过滤：topic 为空返回原数组 */
export function filterByTopic(notes: NoteMeta[], topic: string): NoteMeta[] {
  const t = topic.trim().toLowerCase();
  if (!t) return notes;
  return notes.filter((n) => String(n.topic || "").toLowerCase() === t);
}

/** 是否启用了搜索词或任一维度 facet（用于强制展开分组） */
export function isFilteringActive(query: string, facets: ActiveFacetValues): boolean {
  return (
    Boolean(query.trim()) ||
    (facets.domain?.length || 0) > 0 ||
    (facets.project?.length || 0) > 0 ||
    (facets.stack?.length || 0) > 0 ||
    (facets.tag?.length || 0) > 0
  );
}

/** 多维正交交叉过滤（维度间 AND，维度内 OR） */
export function filterNotesByFacets(base: NoteMeta[], facets: ActiveFacetValues): NoteMeta[] {
  const domSet = new Set(facets.domain || []);
  const projList = (facets.project || []).map((p) => p.toLowerCase());
  const stackSet = new Set((facets.stack || []).map((s) => s.toLowerCase()));
  const tagSet = new Set((facets.tag || []).map((t) => t.toLowerCase()));

  return base.filter((n) => {
    if (domSet.size > 0 && !domSet.has(domainOf(n))) return false;
    if (projList.length > 0) {
      const noteProjs = (n.projects || []).map((p) => p.toLowerCase());
      const wantGlobal = projList.includes(GLOBAL_PROJECT_KEY);
      const matched =
        (wantGlobal && noteProjs.length === 0) ||
        projList.some((p) => p !== GLOBAL_PROJECT_KEY && noteProjs.includes(p));
      if (!matched) return false;
    }
    if (stackSet.size > 0) {
      const noteStack = (n.stack || []).map((s) => s.toLowerCase());
      if (!noteStack.some((s) => stackSet.has(s))) return false;
    }
    if (tagSet.size > 0) {
      const noteTags = (n.tags || []).map((t) => t.toLowerCase());
      if (!noteTags.some((t) => tagSet.has(t))) return false;
    }
    return true;
  });
}

type CountedLabel = { label: string; count: number };

/** 按（大小写不敏感）键累计计数，保留首次出现的原始写法 */
function bumpCount(map: Map<string, CountedLabel>, raw: string): void {
  const lower = raw.toLowerCase();
  const hit = map.get(lower);
  if (hit) hit.count += 1;
  else map.set(lower, { label: raw, count: 1 });
}

/** 计数降序、同数按名称排序，并补上「已选中但当前 0 命中」的选项避免选中项消失 */
function toSortedOptions(
  counts: Map<string, CountedLabel>,
  selected: Iterable<string>
): FacetOptionItem[] {
  const options: FacetOptionItem[] = [...counts.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
    .map(([lower, item]) => ({ value: lower, label: item.label, count: item.count }));
  for (const sel of selected) {
    if (!counts.has(sel)) options.push({ value: sel, label: sel, count: 0 });
  }
  return options;
}

/**
 * 多维统计，构建 FacetFilterBar 的端层 / 项目 / 技术栈 / 标签四维候选项。
 * @param base 已做体裁过滤的笔记集合
 * @param domainOrder 端层显示顺序（通常为 NOTE_DOMAINS）
 */
export function buildNoteFacets(
  base: NoteMeta[],
  selected: ActiveFacetValues,
  domainOrder: readonly NoteDomain[],
  formatDomain: DomainLabelFormatter
): FacetDimension[] {
  const selDomain = selected.domain || [];
  const selProject = selected.project || [];
  const selStack = new Set((selected.stack || []).map((v) => v.toLowerCase()));
  const selTag = new Set((selected.tag || []).map((v) => v.toLowerCase()));

  const domainCounts = new Map<NoteDomain, number>();
  let globalCount = 0;
  const projectCounts = new Map<string, CountedLabel>();
  const stackCounts = new Map<string, CountedLabel>();
  const tagCounts = new Map<string, CountedLabel>();

  for (const n of base) {
    const dom = domainOf(n);
    domainCounts.set(dom, (domainCounts.get(dom) || 0) + 1);
    const projs = n.projects || [];
    if (projs.length === 0) globalCount += 1;
    else for (const p of projs) bumpCount(projectCounts, p);
    for (const st of n.stack || []) bumpCount(stackCounts, st);
    for (const tg of n.tags || []) bumpCount(tagCounts, tg);
  }

  const domainOptions: FacetOptionItem[] = domainOrder
    .filter((dom) => (domainCounts.get(dom) || 0) > 0 || selDomain.includes(dom))
    .map((dom) => ({ value: dom, label: formatDomain(dom), count: domainCounts.get(dom) || 0 }));

  const projectOptions: FacetOptionItem[] = [];
  if (globalCount > 0 || selProject.includes(GLOBAL_PROJECT_KEY)) {
    projectOptions.push({
      value: GLOBAL_PROJECT_KEY,
      label: "跨项目通用",
      count: globalCount,
      group: "适用范围"
    });
  }
  const dedicated = [...projectCounts.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
    .map(([lower, item]) => ({ lower, opt: { value: item.label, label: item.label, count: item.count, group: "专属项目" } }));
  for (const sel of selProject) {
    if (sel === GLOBAL_PROJECT_KEY) continue;
    const lower = sel.toLowerCase();
    if (!dedicated.some((d) => d.lower === lower)) {
      dedicated.push({ lower, opt: { value: sel, label: sel, count: 0, group: "专属项目" } });
    }
  }
  for (const d of dedicated) projectOptions.push(d.opt);

  const stackOptions = toSortedOptions(stackCounts, selStack);
  const tagOptions = toSortedOptions(tagCounts, selTag);

  return [
    { key: "domain", label: "端层", multiple: true, searchable: false, options: domainOptions },
    {
      key: "project",
      label: "项目",
      multiple: true,
      searchable: projectOptions.length > 6,
      searchPlaceholder: "搜索项目名...",
      options: projectOptions
    },
    {
      key: "stack",
      label: "技术栈",
      multiple: true,
      searchable: stackOptions.length > 6,
      searchPlaceholder: "搜索技术栈...",
      options: stackOptions
    },
    {
      key: "tag",
      label: "标签",
      multiple: true,
      searchable: tagOptions.length > 5,
      searchPlaceholder: "搜索场景标签...",
      options: tagOptions
    }
  ];
}

/** 按端层（domain）分组：只输出非空分区，顺序遵循 domainOrder */
function groupByDomain(
  notes: NoteMeta[],
  domainOrder: readonly NoteDomain[],
  formatDomain: DomainLabelFormatter
): NoteGroupSection[] {
  const bucket = new Map<NoteDomain, NoteMeta[]>();
  for (const n of notes) {
    const dom = domainOf(n);
    const list = bucket.get(dom);
    if (list) list.push(n);
    else bucket.set(dom, [n]);
  }
  const sections: NoteGroupSection[] = [];
  for (const dom of domainOrder) {
    const list = bucket.get(dom);
    if (list && list.length > 0) {
      sections.push({ key: `domain:${dom}`, title: formatDomain(dom), items: list });
    }
  }
  return sections;
}

/** 按项目分组：「跨项目通用」置顶，其余项目按名称排序；多项目笔记会出现在多个分区 */
function groupByProject(notes: NoteMeta[]): NoteGroupSection[] {
  const globalList: NoteMeta[] = [];
  const projectMap = new Map<string, { label: string; items: NoteMeta[] }>();
  for (const n of notes) {
    const projs = n.projects || [];
    if (projs.length === 0) {
      globalList.push(n);
      continue;
    }
    for (const p of projs) {
      const lower = p.toLowerCase();
      const existing = projectMap.get(lower);
      if (existing) existing.items.push(n);
      else projectMap.set(lower, { label: p, items: [n] });
    }
  }

  const sections: NoteGroupSection[] = [];
  if (globalList.length > 0) {
    sections.push({
      key: `project:${GLOBAL_PROJECT_KEY}`,
      title: "跨项目通用",
      hint: "适用多个工程的通用原则、方案与踩坑",
      badgeTone: "muted",
      items: globalList
    });
  }
  const sorted = [...projectMap.entries()].sort((a, b) => a[1].label.localeCompare(b[1].label));
  for (const [lower, item] of sorted) {
    sections.push({
      key: `project:${lower}`,
      title: item.label,
      badgeText: "专项",
      badgeTone: "solid",
      items: item.items
    });
  }
  return sections;
}

/** 按分组模式组织列表；`flat` 返回空数组（由调用方直接平铺） */
export function groupNotes(
  filtered: NoteMeta[],
  mode: "domain" | "project" | "flat",
  domainOrder: readonly NoteDomain[],
  formatDomain: DomainLabelFormatter
): NoteGroupSection[] {
  if (mode === "flat") return [];
  if (mode === "domain") return groupByDomain(filtered, domainOrder, formatDomain);
  return groupByProject(filtered);
}

/** 找出包含指定笔记的所有分区 key（选中笔记时自动展开其所在分组） */
export function findGroupKeysForNote(sections: NoteGroupSection[], id: string): string[] {
  return sections.filter((sec) => sec.items.some((n) => n.id === id)).map((sec) => sec.key);
}

/** 汇总本机 Git 仓库名、现有笔记项目名与当前表单已选项目，去重（大小写不敏感）作为候选胶囊 */
export function collectProjectCandidates(
  notes: NoteMeta[],
  repoNames: string[],
  formProjects: string[]
): string[] {
  const seen = new Map<string, string>();
  const addName = (raw?: string | null) => {
    const val = String(raw || "").trim();
    if (!val) return;
    const lower = val.toLowerCase();
    if (!seen.has(lower)) seen.set(lower, val);
  };
  for (const n of notes) for (const p of n.projects || []) addName(p);
  for (const name of repoNames) addName(name);
  for (const p of formProjects) addName(p);
  return [...seen.values()];
}
