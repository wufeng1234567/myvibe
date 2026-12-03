import type { VaultAsset, VaultSearchHit } from "@myvibe/core";

export type VaultDisplayItem = (VaultAsset | VaultSearchHit) & {
  snippet?: string;
  matchCount?: number;
  matchedIn?: "title" | "content" | "remark";
  matchedLocator?: string;
};

export interface FolderIdentity {
  key: string;
  label: string;
  leafDirName: string;
  fullHint: string;
  isManaged: boolean;
  /** 新建文件时的目标目录：linked 为真实绝对目录，managed 为虚拟子目录（根为空串） */
  dirPath: string;
}

export interface DecoratedEntry {
  item: VaultDisplayItem;
  shortName: string;
  folder: FolderIdentity;
}

export interface FolderTreeNode extends FolderIdentity {
  items: DecoratedEntry[];
  children: FolderTreeNode[];
  depth: number;
  totalCount: number;
}
