/**
 * 文件台目录树「展开/收起」状态管理：
 * - 展开集合 `expandedGroupKeys` 的初始化（读取 uiSession 持久化）与回写（最多 200 项，筛选/搜索期间不回写）
 * - 自动展开策略：筛选/搜索时全部展开；首次进入按目录数/文件数决定是否折叠；选中文件时展开其祖先链
 * - 单个/全部展开收起（收起父目录时连带收起子孙）、按 key 展开（含祖先链）
 */
import { computed, ref, watch, type ComputedRef, type Ref } from "vue";
import { getUiSessionState, patchUiSessionState } from "../../utils/uiSessionStore.js";
import type { ActiveFacetValues } from "../common/facetFilterTypes.js";
import { collectSubtreeKeys, findAncestorPathKeys } from "./vaultTreeBuilder.js";
import type { FolderTreeNode } from "./vaultTreeTypes.js";

/** 目录 key 归一化：去首尾空白、统一为正斜杠、去尾部斜杠并转小写（用于大小写/分隔符无关比较） */
export function normalizeFolderKey(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

export interface VaultFolderExpansionOptions {
  searchQuery: () => string;
  selectedId: () => string | null;
  selectedFacets: Ref<ActiveFacetValues>;
  folderTree: ComputedRef<FolderTreeNode[]>;
  allFolderNodesFlat: ComputedRef<FolderTreeNode[]>;
  /** 当前筛选后的文件总数（用于首次进入时决定是否默认折叠） */
  filteredCount: () => number;
}

/**
 * 创建目录展开状态。须在 folderTree 等计算属性定义之后、组件 setup 内调用。
 */
export function useVaultFolderExpansion(options: VaultFolderExpansionOptions) {
  const saved = getUiSessionState().vault;
  const hasStoredExpandedKeys = Array.isArray(saved?.expandedGroupKeys);
  const expandedGroupKeys = ref<Set<string>>(new Set(hasStoredExpandedKeys ? saved!.expandedGroupKeys : []));
  const hasInitializedCollapse = ref(hasStoredExpandedKeys);

  function isFiltering(): boolean {
    const facets = options.selectedFacets.value;
    return (
      Boolean(options.searchQuery().trim()) || (facets.format?.length || 0) > 0 || (facets.folder?.length || 0) > 0
    );
  }

  watch(expandedGroupKeys, (keys) => {
    if (isFiltering() || !hasInitializedCollapse.value) return;
    patchUiSessionState({
      vault: { expandedGroupKeys: [...keys].slice(0, 200) }
    });
  });

  watch(
    [options.folderTree, options.selectedId, options.searchQuery, options.selectedFacets],
    ([roots]) => {
      if (roots.length === 0) return;
      const flatKeys = () => options.allFolderNodesFlat.value.map((g) => g.key);

      if (isFiltering()) {
        expandedGroupKeys.value = new Set(flatKeys());
        return;
      }

      const selectedId = options.selectedId();
      if (!hasInitializedCollapse.value) {
        hasInitializedCollapse.value = true;
        if (roots.length >= 3 && options.filteredCount() > 25) {
          const activePath = selectedId ? findAncestorPathKeys(roots, selectedId) : null;
          expandedGroupKeys.value = new Set(activePath || [roots[0].key]);
        } else {
          expandedGroupKeys.value = new Set(flatKeys());
        }
        return;
      }

      if (selectedId) {
        expandKeys(findAncestorPathKeys(roots, selectedId) || []);
      }
    },
    { immediate: true }
  );

  const allGroupsExpanded = computed(
    () =>
      options.allFolderNodesFlat.value.length > 0 &&
      options.allFolderNodesFlat.value.every((g) => expandedGroupKeys.value.has(g.key))
  );

  /** 将一组 key 加入展开集合（无新增时不触发响应式更新） */
  function expandKeys(keys: string[]) {
    const next = new Set(expandedGroupKeys.value);
    let changed = false;
    for (const k of keys) {
      if (!next.has(k)) {
        next.add(k);
        changed = true;
      }
    }
    if (changed) expandedGroupKeys.value = next;
  }

  function toggleGroupCollapse(node: FolderTreeNode) {
    const next = new Set(expandedGroupKeys.value);
    if (next.has(node.key)) {
      // 根目录/父目录收起时，连带收起下方所有子目录
      for (const k of collectSubtreeKeys(node)) {
        next.delete(k);
      }
    } else {
      next.add(node.key);
    }
    expandedGroupKeys.value = next;
  }

  function toggleAllGroups() {
    expandedGroupKeys.value = allGroupsExpanded.value
      ? new Set()
      : new Set(options.allFolderNodesFlat.value.map((g) => g.key));
  }

  /** 按 key（大小写/分隔符无关）展开目录及其祖先链；找不到节点时直接展开归一化后的 key */
  function expandFolderKey(key: string) {
    const targetNorm = normalizeFolderKey(key);
    if (!targetNorm) return;
    const findChain = (nodes: FolderTreeNode[]): string[] | null => {
      for (const n of nodes) {
        if (normalizeFolderKey(n.key) === targetNorm) return [n.key];
        const sub = findChain(n.children);
        if (sub) return [n.key, ...sub];
      }
      return null;
    };
    expandKeys(findChain(options.folderTree.value) || [targetNorm]);
  }

  return {
    expandedGroupKeys,
    allGroupsExpanded,
    expandKeys,
    toggleGroupCollapse,
    toggleAllGroups,
    expandFolderKey
  };
}
