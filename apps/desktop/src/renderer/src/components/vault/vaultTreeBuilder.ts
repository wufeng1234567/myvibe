/**
 * 文件台目录树纯函数构建器与置顶/筛选计算内核：
 * 从 VaultListPane.vue 抽离，供桌面端左侧树与单元测试共同复用。
 */
import type { CreatedFolder } from "../../../../shared/ipcContract.js";
import type { FacetScopeItem } from "../common/facetFilterTypes.js";
import type { DecoratedEntry, FolderTreeNode, VaultDisplayItem } from "./vaultTreeTypes.js";

const SYSTEM_CONTAINER_NAMES = new Set(["users", "home", "desktop", "downloads", "documents"]);
const NATURAL_COLLATOR = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

export function compareNaturalText(a: string, b: string): number {
  return NATURAL_COLLATOR.compare(a, b);
}

/** 按「词干优先 + 扩展名次之」做中文自然数字排序，确保未命名.txt 排在 未命名 (2).txt 之前 */
export function compareNaturalFileName(a: string, b: string): number {
  const splitName = (name: string): [string, string] => {
    const lastDot = name.lastIndexOf(".");
    return lastDot > 0 ? [name.slice(0, lastDot), name.slice(lastDot)] : [name, ""];
  };
  const [stemA, extA] = splitName(a);
  const [stemB, extB] = splitName(b);
  return (
    compareNaturalText(stemA, stemB) ||
    compareNaturalText(extA, extB) ||
    compareNaturalText(a, b)
  );
}

export function comparePinnedEntries(a: DecoratedEntry, b: DecoratedEntry): number {
  const pinDiff = Number(Boolean(b.item.pinned)) - Number(Boolean(a.item.pinned));
  if (pinDiff !== 0) return pinDiff;
  if (a.item.pinned && b.item.pinned) {
    return (b.item.pinnedAt || "").localeCompare(a.item.pinnedAt || "");
  }
  return 0;
}

export function compareVaultFileEntries(a: DecoratedEntry, b: DecoratedEntry): number {
  return (
    comparePinnedEntries(a, b) ||
    compareNaturalFileName(a.shortName, b.shortName) ||
    compareNaturalText(a.folder.label, b.folder.label) ||
    (b.item.updatedAt || "").localeCompare(a.item.updatedAt || "") ||
    a.item.id.localeCompare(b.item.id)
  );
}

function compareFolderNodes(a: FolderTreeNode, b: FolderTreeNode): number {
  return (
    compareNaturalText(a.label, b.label) ||
    compareNaturalText(a.dirPath, b.dirPath) ||
    a.key.localeCompare(b.key)
  );
}

export function extractFolderAndShortName(item: VaultDisplayItem): DecoratedEntry {
  if (item.sourceMode === "managed") {
    const slashIdx = item.title.lastIndexOf("/");
    if (slashIdx > 0) {
      const subDir = item.title.slice(0, slashIdx);
      const shortName = item.title.slice(slashIdx + 1);
      return {
        item,
        shortName,
        folder: {
          key: `managed:${subDir.toLowerCase()}`,
          label: subDir,
          leafDirName: subDir.split("/").pop() || subDir,
          fullHint: `本地托管库 / ${subDir}`,
          isManaged: true,
          dirPath: subDir
        }
      };
    }
    return {
      item,
      shortName: item.title,
      folder: {
        key: "managed:__root",
        label: "本地托管库",
        leafDirName: "",
        fullHint: "拾叶本地托管目录（已保存独立副本）",
        isManaged: true,
        dirPath: ""
      }
    };
  }

  const normalized = (item.resolvedPath || "").replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  const parentDir = lastSlash > 0 ? normalized.slice(0, lastSlash) : normalized;
  const segments = parentDir.split("/").filter(Boolean);
  const leafDirName = segments[segments.length - 1] || parentDir;
  const compactLabel =
    segments.length <= 2
      ? parentDir.replace(/\//g, "\\")
      : `${segments[segments.length - 2]} / ${leafDirName}`;

  let shortName = item.title;
  const slashIdx = shortName.lastIndexOf("/");
  if (slashIdx > 0) {
    shortName = shortName.slice(slashIdx + 1);
  }

  return {
    item,
    shortName,
    folder: {
      key: `linked:${parentDir.toLowerCase()}`,
      label: compactLabel || "外部目录",
      leafDirName,
      fullHint: `外部目录：${(item.resolvedPath || "").replace(/[^\\/]+$/, "")}`,
      isManaged: false,
      dirPath: parentDir
    }
  };
}

export function computeVaultScopeItems(
  allDecorated: DecoratedEntry[],
  activeScope: string
): FacetScopeItem[] {
  let managed = 0;
  let linked = 0;
  let missing = 0;
  for (const d of allDecorated) {
    if (d.item.sourceMode === "managed") managed += 1;
    else linked += 1;
    if (d.item.indexStatus === "missing_source") missing += 1;
  }
  const scopes: FacetScopeItem[] = [
    { value: "all", label: "全部", count: allDecorated.length },
    { value: "managed", label: "本地", count: managed },
    { value: "linked", label: "外链", count: linked }
  ];
  if (missing > 0 || activeScope === "missing") {
    scopes.push({ value: "missing", label: "断链", count: missing, tone: "danger" });
  }
  return scopes;
}

export function filterVaultDecorated(
  allDecorated: DecoratedEntry[],
  opts: { activeScope: string; formats?: string[]; folders?: string[] }
): DecoratedEntry[] {
  const fmts = opts.formats || [];
  const dirs = opts.folders || [];
  return allDecorated.filter((entry) => {
    if (opts.activeScope === "managed" && entry.item.sourceMode !== "managed") return false;
    if (opts.activeScope === "linked" && entry.item.sourceMode !== "linked") return false;
    if (opts.activeScope === "missing" && entry.item.indexStatus !== "missing_source") return false;
    if (fmts.length > 0 && !fmts.includes(entry.item.category || "other")) return false;
    if (dirs.length > 0 && !dirs.includes(entry.folder.key)) return false;
    return true;
  });
}

export function getPinnedDecoratedItems(filteredDecorated: DecoratedEntry[]): DecoratedEntry[] {
  return filteredDecorated
    .filter((entry) => Boolean(entry.item.pinned))
    .sort(
      (a, b) =>
        comparePinnedEntries(a, b) ||
        compareNaturalFileName(a.shortName, b.shortName) ||
        a.item.id.localeCompare(b.item.id)
    );
}

function isGenericSystemContainer(normDir: string): boolean {
  const clean = normDir.replace(/\\/g, "/").replace(/\/+$/, "");
  const segs = clean.split("/").filter(Boolean);
  if (segs.length <= 1) return true;
  if (/^[a-z]:\/users\/[^/]+$/i.test(clean) || /^\/home\/[^/]+$/i.test(clean)) return true;
  const tail = segs[segs.length - 1].toLowerCase();
  return SYSTEM_CONTAINER_NAMES.has(tail);
}

function makeLinkedContainerBucket(dirRaw: string): FolderTreeNode {
  const normDir = dirRaw.replace(/\\/g, "/").replace(/\/+$/, "");
  const segs = normDir.split("/").filter(Boolean);
  const leaf = segs[segs.length - 1] || normDir;
  const label = segs.length <= 2 ? normDir.replace(/\//g, "\\") : `${segs[segs.length - 2]} / ${leaf}`;
  return {
    key: `linked:${normDir.toLowerCase()}`,
    label,
    leafDirName: leaf,
    fullHint: `外部目录：${normDir}`,
    isManaged: false,
    dirPath: normDir,
    items: [],
    children: [],
    depth: 0,
    totalCount: 0
  };
}

function normalizeCustomFolderKey(f: CreatedFolder): string {
  if (f.sourceMode === "managed") {
    const clean = String(f.dirPath || "")
      .replace(/\\/g, "/")
      .replace(/^\/+|\/+$/g, "");
    return clean ? `managed:${clean.toLowerCase()}` : "managed:__root";
  }
  const clean = String(f.dirPath || "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");
  if (clean) return `linked:${clean.toLowerCase()}`;
  return String(f.key || "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

export function buildVaultFolderTree(
  filteredDecorated: DecoratedEntry[],
  createdFolders: CreatedFolder[],
  opts: { isFiltering: boolean; preserveItemOrder?: boolean; activeScope?: string }
): FolderTreeNode[] {
  const buckets = new Map<string, FolderTreeNode>();
  for (const entry of filteredDecorated) {
    let bucket = buckets.get(entry.folder.key);
    if (!bucket) {
      bucket = { ...entry.folder, items: [], children: [], depth: 0, totalCount: 0 };
      buckets.set(entry.folder.key, bucket);
    }
    bucket.items.push(entry);
  }

  // 合并当前范围下的「已创建空文件夹」（搜索/维度筛选及断链视图不掺入跨源空目录）
  const activeScope = opts.activeScope || "all";
  if (!opts.isFiltering && activeScope !== "missing") {
    for (const f of createdFolders) {
      if (activeScope === "managed" && f.sourceMode !== "managed") continue;
      if (activeScope === "linked" && f.sourceMode !== "linked") continue;
      const normKey = normalizeCustomFolderKey(f);
      if (buckets.has(normKey)) continue;
      const cleanDir =
        f.sourceMode === "managed"
          ? String(f.dirPath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")
          : f.dirPath;
      buckets.set(normKey, {
        key: normKey,
        label: f.name,
        leafDirName: f.name,
        fullHint:
          f.sourceMode === "managed"
            ? cleanDir
              ? `本地托管库 / ${cleanDir}`
              : "拾叶本地托管目录（已保存独立副本）"
            : f.dirPath,
        isManaged: f.sourceMode === "managed",
        dirPath: cleanDir,
        items: [],
        children: [],
        depth: 0,
        totalCount: 0
      });
    }
  }

  // 若存在本地托管目录或子文件夹，确保托管根节点及中间层级节点完整
  const managedNodes = [...buckets.values()].filter((n) => n.isManaged);
  if (managedNodes.length > 0 && !buckets.has("managed:__root")) {
    buckets.set("managed:__root", {
      key: "managed:__root",
      label: "本地托管库",
      leafDirName: "",
      fullHint: "拾叶本地托管目录（已保存独立副本）",
      isManaged: true,
      dirPath: "",
      items: [],
      children: [],
      depth: 0,
      totalCount: 0
    });
  }
  for (const mn of [...buckets.values()].filter((n) => n.isManaged && n.dirPath)) {
    const segs = mn.dirPath.replace(/\\/g, "/").split("/").filter(Boolean);
    for (let i = 1; i < segs.length; i += 1) {
      const sub = segs.slice(0, i).join("/");
      const k = `managed:${sub.toLowerCase()}`;
      if (!buckets.has(k)) {
        buckets.set(k, {
          key: k,
          label: sub,
          leafDirName: segs[i - 1],
          fullHint: `本地托管库 / ${sub}`,
          isManaged: true,
          dirPath: sub,
          items: [],
          children: [],
          depth: 0,
          totalCount: 0
        });
      }
    }
  }

  // 外链同父目录聚合：当 >= 2 个外链目录共享同一非系统父级目录时，自动合成父目录节点以便整组展开/收起
  for (let pass = 0; pass < 2; pass += 1) {
    const linkedList = [...buckets.values()].filter((n) => !n.isManaged);
    const parentGroups = new Map<string, string>();
    const counts = new Map<string, number>();

    for (const ln of linkedList) {
      const clean = ln.dirPath.replace(/\\/g, "/").replace(/\/+$/, "");
      const idx = clean.lastIndexOf("/");
      if (idx <= 0) continue;
      const pDir = clean.slice(0, idx);
      if (isGenericSystemContainer(pDir)) continue;
      const hasHigherAncestor = linkedList.some((other) => {
        if (other === ln) return false;
        const oc = other.dirPath.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
        return oc !== clean.toLowerCase() && pDir.toLowerCase().startsWith(`${oc}/`);
      });
      if (hasHigherAncestor) continue;
      const pk = `linked:${pDir.toLowerCase()}`;
      parentGroups.set(pk, pDir);
      counts.set(pk, (counts.get(pk) || 0) + 1);
    }

    let created = false;
    for (const [pk, count] of counts.entries()) {
      if (count >= 2 && !buckets.has(pk)) {
        buckets.set(pk, makeLinkedContainerBucket(parentGroups.get(pk)!));
        created = true;
      }
    }
    if (!created) break;
  }

  // 将每个节点挂载至其最近的父目录节点（无父节点则作为顶层根节点）
  const roots: FolderTreeNode[] = [];
  for (const node of buckets.values()) {
    let parent: FolderTreeNode | undefined;
    if (node.isManaged) {
      if (node.key !== "managed:__root") {
        const segs = node.dirPath.replace(/\\/g, "/").split("/").filter(Boolean);
        parent =
          segs.length > 1
            ? buckets.get(`managed:${segs.slice(0, -1).join("/").toLowerCase()}`)
            : buckets.get("managed:__root");
      }
    } else {
      let cur = node.dirPath.replace(/\\/g, "/").replace(/\/+$/, "");
      while (cur.includes("/")) {
        const idx = cur.lastIndexOf("/");
        if (idx <= 0) break;
        cur = cur.slice(0, idx);
        const candidate = buckets.get(`linked:${cur.toLowerCase()}`);
        if (candidate && candidate !== node) {
          parent = candidate;
          break;
        }
      }
    }

    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const finalizeNode = (node: FolderTreeNode, depth: number): number => {
    node.depth = depth;
    if (depth > 0 && node.leafDirName) {
      node.label = node.leafDirName;
    }
    // 必须先递归规范化子目录的 leafDirName，再按统一标签做自然排序
    let sum = 0;
    for (const child of node.children) {
      sum += finalizeNode(child, depth + 1);
    }
    node.children.sort(compareFolderNodes);
    node.items.sort(opts.preserveItemOrder ? comparePinnedEntries : compareVaultFileEntries);
    node.totalCount = node.items.length + sum;
    return node.totalCount;
  };

  roots.sort((a, b) => {
    if (a.isManaged !== b.isManaged) return a.isManaged ? -1 : 1;
    if (a.key === "managed:__root") return -1;
    if (b.key === "managed:__root") return 1;
    return compareFolderNodes(a, b);
  });

  for (const root of roots) {
    finalizeNode(root, 0);
  }
  return roots;
}

export function flattenFolderTree(roots: FolderTreeNode[]): FolderTreeNode[] {
  const flat: FolderTreeNode[] = [];
  const walk = (nodes: FolderTreeNode[]) => {
    for (const n of nodes) {
      flat.push(n);
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(roots);
  return flat;
}

export function findAncestorPathKeys(nodes: FolderTreeNode[], targetFileId: string): string[] | null {
  for (const n of nodes) {
    if (n.items.some((e) => e.item.id === targetFileId)) {
      return [n.key];
    }
    const childPath = findAncestorPathKeys(n.children, targetFileId);
    if (childPath) {
      return [n.key, ...childPath];
    }
  }
  return null;
}

export function collectSubtreeKeys(node: FolderTreeNode, out: string[] = []): string[] {
  out.push(node.key);
  for (const child of node.children) {
    collectSubtreeKeys(child, out);
  }
  return out;
}
