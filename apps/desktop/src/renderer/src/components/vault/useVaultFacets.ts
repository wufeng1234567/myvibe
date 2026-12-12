/**
 * 文件台筛选面板的「格式 / 目录」维度计算：
 * - 格式维度按固定 CATEGORY_ORDER 排序，仅展示有数据或已选中的类别
 * - 目录维度按「托管优先 → 托管根目录 → 数量降序 → 自然序」排序，分组为「本地托管 / 外部文件夹」
 * - 两个维度互相联动：计数基于另一维度当前的选择（facet 交叉计数）
 */
import type { FileCategory } from "@myvibe/core";
import { computed, type ComputedRef, type Ref } from "vue";
import type { ActiveFacetValues, FacetDimension } from "../common/facetFilterTypes.js";
import { formatFileCategory } from "../../utils/i18nLabels.js";
import { compareNaturalText } from "./vaultTreeBuilder.js";
import type { DecoratedEntry, FolderIdentity } from "./vaultTreeTypes.js";

const CATEGORY_ORDER: FileCategory[] = [
  "pdf",
  "word",
  "excel",
  "presentation",
  "markdown",
  "text",
  "code",
  "html",
  "xml",
  "image",
  "archive",
  "other"
];

/**
 * @param scopeFiltered 已按「范围」过滤（尚未应用格式/目录筛选）的条目
 * @param selectedFacets 当前已选的格式/目录
 */
export function useVaultFacetDimensions(
  scopeFiltered: ComputedRef<DecoratedEntry[]>,
  selectedFacets: Ref<ActiveFacetValues>
) {
  return computed<FacetDimension[]>(() => {
    const formatCounts = new Map<FileCategory, number>();
    const folderMap = new Map<string, { folder: FolderIdentity; count: number }>();

    const selectedFolders = selectedFacets.value.folder || [];
    const selectedFormats = selectedFacets.value.format || [];

    for (const entry of scopeFiltered.value) {
      if (selectedFolders.length === 0 || selectedFolders.includes(entry.folder.key)) {
        const cat = entry.item.category || "other";
        formatCounts.set(cat, (formatCounts.get(cat) || 0) + 1);
      }
      if (selectedFormats.length === 0 || selectedFormats.includes(entry.item.category || "other")) {
        const prev = folderMap.get(entry.folder.key);
        if (prev) prev.count += 1;
        else folderMap.set(entry.folder.key, { folder: entry.folder, count: 1 });
      }
    }

    const formatOptions = CATEGORY_ORDER.filter(
      (cat) => (formatCounts.get(cat) || 0) > 0 || selectedFormats.includes(cat)
    ).map((cat) => ({
      value: cat,
      label: formatFileCategory(cat),
      count: formatCounts.get(cat) || 0
    }));

    const folderOptions = [...folderMap.values()]
      .sort((a, b) => {
        if (a.folder.isManaged !== b.folder.isManaged) return a.folder.isManaged ? -1 : 1;
        if (a.folder.key === "managed:__root") return -1;
        if (b.folder.key === "managed:__root") return 1;
        return b.count - a.count || compareNaturalText(a.folder.label, b.folder.label);
      })
      .map(({ folder, count }) => ({
        value: folder.key,
        label: folder.label,
        hint: folder.fullHint,
        count,
        group: folder.isManaged ? "本地托管" : "外部文件夹"
      }));

    return [
      {
        key: "format",
        label: "格式",
        multiple: true,
        searchable: false,
        options: formatOptions
      },
      {
        key: "folder",
        label: "目录",
        multiple: true,
        searchable: folderOptions.length > 6,
        searchPlaceholder: "搜索目录名...",
        options: folderOptions
      }
    ];
  });
}
