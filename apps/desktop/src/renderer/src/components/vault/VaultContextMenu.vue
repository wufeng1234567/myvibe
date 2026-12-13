<template>
  <!-- 右键气泡菜单：挂载至 body 并限制视口边界，按文件/文件夹/空白区分上下文操作 -->
  <Teleport to="body">
    <div v-if="menu" class="ctx-overlay" @mousedown.self="$emit('close')" @contextmenu.prevent>
      <div class="ctx-menu" :style="{ left: menu.x + 'px', top: menu.y + 'px' }">
        <template v-if="menu.kind === 'file'">
          <button type="button" class="action-menu-item" @click="fire('copy-file', menu.file.id)">
            <LineIcon name="clipboard" :size="14" />
            <span>复制文件</span>
          </button>
          <button type="button" class="action-menu-item" @click="fire('toggle-pin', menu.file.id)">
            <LineIcon name="pin" :size="14" />
            <span>{{ menu.file.pinned ? "取消置顶" : "置顶文件" }}</span>
          </button>
          <button type="button" class="action-menu-item" @click="fire('rename-item', menu.file.id)">
            <LineIcon name="edit" :size="14" />
            <span>重命名</span>
          </button>
          <button
            v-if="menu.file.isPendingQuickNote"
            type="button"
            class="action-menu-item"
            @click="triggerOrganizeQuickNotes(menu.file.id)"
          >
            <LineIcon name="sparkles" :size="14" />
            <span>AI 整理此速记</span>
          </button>
          <div class="action-menu-sep" />
          <template v-if="menu.file.indexStatus !== 'missing_source'">
            <button type="button" class="action-menu-item" @click="fire('open-item', menu.file.id)">
              <LineIcon name="external" :size="14" />
              <span>默认程序打开</span>
            </button>
            <button type="button" class="action-menu-item" @click="fire('reveal-item', menu.file.id)">
              <LineIcon name="folder-open" :size="14" />
              <span>打开所在文件夹</span>
            </button>
          </template>
          <button v-else type="button" class="action-menu-item" @click="fire('relocate-item', menu.file.id)">
            <LineIcon name="wrench" :size="14" />
            <span>重新关联原件</span>
          </button>
          <button type="button" class="action-menu-item" @click="copyPath(menu.file.resolvedPath, '已复制文件路径')">
            <LineIcon name="clipboard" :size="14" />
            <span>复制文件路径</span>
          </button>
          <button
            v-if="menu.file.indexStatus !== 'missing_source'"
            type="button"
            class="action-menu-item"
            @click="fire('export-item', menu.file.id)"
          >
            <LineIcon name="external" :size="14" />
            <span>导出到本机</span>
          </button>
          <div class="action-menu-sep" />
          <button type="button" class="action-menu-item" @click="fire('create-text', menu.target)">
            <LineIcon name="file-text" :size="14" />
            <span>在此目录新建文本</span>
          </button>
          <button type="button" class="action-menu-item" @click="fire('new-folder', menu.target)">
            <LineIcon name="folder-plus" :size="14" />
            <span>在此目录新建文件夹</span>
          </button>
          <div class="action-menu-sep" />
          <button type="button" class="action-menu-item is-danger" @click="fire('delete-item', menu.file.id)">
            <LineIcon name="trash" :size="14" />
            <span>移除文件</span>
          </button>
        </template>

        <!-- 文件夹 / 空白区：共用「粘贴 + 新建 + 打开/复制资源目录」，文件夹额外有删除空目录 -->
        <template v-else>
          <button type="button" class="action-menu-item" @click="fire('paste-to-folder', menu.pasteTarget)">
            <LineIcon name="clipboard" :size="14" />
            <span>粘贴到此目录</span>
          </button>
          <button type="button" class="action-menu-item" @click="triggerQuickNote">
            <LineIcon name="edit" :size="14" />
            <span>记一条随手记</span>
          </button>
          <button
            v-if="menu.kind === 'folder' && menu.target.isManaged && menu.target.dirPath === '速记'"
            type="button"
            class="action-menu-item"
            @click="triggerOrganizeQuickNotes()"
          >
            <LineIcon name="sparkles" :size="14" />
            <span>AI 整理速记</span>
          </button>
          <div class="action-menu-sep" />
          <button type="button" class="action-menu-item" @click="fire('create-text', menu.target)">
            <LineIcon name="file-text" :size="14" />
            <span>新建文本文件</span>
          </button>
          <button type="button" class="action-menu-item" @click="fire('new-folder', menu.target)">
            <LineIcon name="folder-plus" :size="14" />
            <span>新建文件夹</span>
          </button>
          <button
            v-if="menu.kind === 'folder' && Boolean(menu.target.dirPath)"
            type="button"
            class="action-menu-item"
            @click="fire('rename-folder', menu.target)"
          >
            <LineIcon name="edit" :size="14" />
            <span>重命名文件夹</span>
          </button>
          <template v-if="menu.target.isManaged || Boolean(menu.target.dirPath)">
            <div class="action-menu-sep" />
            <button type="button" class="action-menu-item" @click="fire('export-folder', toFolderTarget(menu.target))">
              <LineIcon name="external" :size="14" />
              <span>导出文件夹</span>
            </button>
            <button type="button" class="action-menu-item" @click="fire('open-dir', toFolderTarget(menu.target))">
              <LineIcon name="folder-open" :size="14" />
              <span>打开资源文件夹</span>
            </button>
            <button type="button" class="action-menu-item" @click="fire('copy-dir-path', toFolderTarget(menu.target))">
              <LineIcon name="clipboard" :size="14" />
              <span>复制目录路径</span>
            </button>
          </template>
          <template v-if="menu.kind === 'folder' && menu.canDeleteEmpty">
            <div class="action-menu-sep" />
            <button type="button" class="action-menu-item is-danger" @click="fire('delete-folder', menu.folderKey)">
              <LineIcon name="trash" :size="14" />
              <span>移除此空文件夹</span>
            </button>
          </template>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts">
import type { VaultAsset, VaultTargetFolder } from "@myvibe/core";
import type { VaultFolderTarget } from "./vaultTransferRules.js";
import type { DecoratedEntry, FolderTreeNode } from "./vaultTreeTypes.js";

/** 右键菜单“新建”类操作的目标目录 */
export type CtxCreateTarget = { isManaged: boolean; dirPath: string; label: string };

/** 右键菜单状态：按点击对象区分 文件 / 文件夹 / 空白区 */
export type CtxMenuState =
  | {
      x: number;
      y: number;
      kind: "file";
      target: CtxCreateTarget;
      file: {
        id: string;
        resolvedPath: string;
        indexStatus: VaultAsset["indexStatus"];
        pinned: boolean;
        isPendingQuickNote?: boolean;
      };
    }
  | {
      x: number;
      y: number;
      kind: "folder";
      target: CtxCreateTarget;
      pasteTarget: VaultFolderTarget;
      folderKey: string;
      canDeleteEmpty: boolean;
    }
  | {
      x: number;
      y: number;
      kind: "root";
      target: CtxCreateTarget;
      pasteTarget: VaultFolderTarget;
    };

/** 将菜单位置限制在视口内（宽度按菜单约 196px，高度按调用方估算） */
function clampCtxPos(clientX: number, clientY: number, menuHeight = 140): { x: number; y: number } {
  const w = typeof window !== "undefined" ? window.innerWidth : 1280;
  const h = typeof window !== "undefined" ? window.innerHeight : 800;
  return {
    x: Math.max(8, Math.min(clientX, w - 196)),
    y: Math.max(8, Math.min(clientY, h - menuHeight))
  };
}

/** 构建「文件」右键菜单状态 */
export function buildFileCtxMenu(e: MouseEvent, entry: DecoratedEntry): CtxMenuState {
  const pos = clampCtxPos(e.clientX, e.clientY, 420);
  const normDir = entry.folder.dirPath.replace(/\\/g, "/");
  const isPendingQuickNote = entry.folder.isManaged && normDir === "速记";
  return {
    x: pos.x,
    y: pos.y,
    kind: "file",
    target: { isManaged: entry.folder.isManaged, dirPath: entry.folder.dirPath, label: entry.folder.label },
    file: {
      id: entry.item.id,
      resolvedPath: entry.item.resolvedPath,
      indexStatus: entry.item.indexStatus,
      pinned: Boolean(entry.item.pinned),
      isPendingQuickNote
    }
  };
}

/** 构建「文件夹」右键菜单状态；canDeleteEmpty 表示该目录为空且是用户新建的（可移除） */
export function buildFolderCtxMenu(e: MouseEvent, grp: FolderTreeNode, canDeleteEmpty: boolean): CtxMenuState {
  const estHeight = 200 + (grp.isManaged || grp.dirPath ? 110 : 0) + (canDeleteEmpty ? 42 : 0);
  const pos = clampCtxPos(e.clientX, e.clientY, estHeight);
  return {
    x: pos.x,
    y: pos.y,
    kind: "folder",
    target: { isManaged: grp.isManaged, dirPath: grp.dirPath, label: grp.label },
    pasteTarget: { key: grp.key, isManaged: grp.isManaged, dirPath: grp.dirPath, label: grp.label },
    folderKey: grp.key,
    canDeleteEmpty
  };
}

/** 构建「列表空白区」右键菜单状态（目标为本地托管库根目录） */
export function buildRootCtxMenu(e: MouseEvent): CtxMenuState {
  const pos = clampCtxPos(e.clientX, e.clientY, 270);
  return {
    x: pos.x,
    y: pos.y,
    kind: "root",
    target: { isManaged: true, dirPath: "", label: "本地托管库" },
    pasteTarget: { key: "managed:__root", isManaged: true, dirPath: "", label: "本地托管库" }
  };
}
</script>

<script setup lang="ts">
/**
 * 文件台右键气泡菜单（Teleport 到 body）：
 * - 仅负责渲染与事件上抛；点击任一菜单项先发出 `close`，再发出对应业务事件
 * - 事件名与 VaultListPane 的 emits 一一对应，宿主直接转发即可
 * - 复制路径在本组件内完成（剪贴板写入），结果通过 `notify` 上抛
 */
import LineIcon from "../icons/LineIcon.vue";

defineProps<{
  menu: CtxMenuState | null;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "copy-file", id: string): void;
  (e: "toggle-pin", id: string): void;
  (e: "rename-item", id: string): void;
  (e: "open-item", id: string): void;
  (e: "reveal-item", id: string): void;
  (e: "relocate-item", id: string): void;
  (e: "export-item", id: string): void;
  (e: "delete-item", id: string): void;
  (e: "paste-to-folder", target: VaultFolderTarget): void;
  (e: "open-quick-note"): void;
  (e: "organize-quick-notes", noteId?: string): void;
  (e: "create-text", target: CtxCreateTarget): void;
  (e: "new-folder", target: CtxCreateTarget): void;
  (e: "rename-folder", target: CtxCreateTarget): void;
  (e: "export-folder", target: VaultTargetFolder): void;
  (e: "open-dir", target: VaultTargetFolder): void;
  (e: "copy-dir-path", target: VaultTargetFolder): void;
  (e: "delete-folder", key: string): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

type ActionEvents =
  | "copy-file"
  | "toggle-pin"
  | "rename-item"
  | "open-item"
  | "reveal-item"
  | "relocate-item"
  | "export-item"
  | "delete-item"
  | "paste-to-folder"
  | "create-text"
  | "new-folder"
  | "rename-folder"
  | "export-folder"
  | "open-dir"
  | "copy-dir-path"
  | "delete-folder";

function triggerQuickNote(): void {
  emit("close");
  emit("open-quick-note");
}

function triggerOrganizeQuickNotes(noteId?: string): void {
  emit("close");
  emit("organize-quick-notes", noteId);
}

function toFolderTarget(target: CtxCreateTarget): VaultTargetFolder {
  return {
    sourceMode: target.isManaged ? "managed" : "linked",
    dirPath: target.dirPath
  };
}

/** 关闭菜单并触发业务事件 */
function fire(
  name: ActionEvents,
  payload: string | CtxCreateTarget | VaultFolderTarget | VaultTargetFolder
): void {
  emit("close");
  (emit as (n: string, p: unknown) => void)(name, payload);
}

async function copyPath(text: string, okMsg: string): Promise<void> {
  emit("close");
  try {
    await navigator.clipboard.writeText(text);
    emit("notify", okMsg);
  } catch {
    emit("notify", "剪贴板写入失败", true);
  }
}
</script>
