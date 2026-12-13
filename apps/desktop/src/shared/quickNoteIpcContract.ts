/**
 * 随手记（独立置顶小窗）与文件台重命名/导出 IPC 通信契约子模块：
 * - 拆分独立契约文件，避免 `ipcContract.ts` 膨胀超限
 * - 仅允许 `import type` 引入 `@myvibe/core` 类型，保持与预加载脚本隔离兼容
 */
import type {
  ApplyQuickNoteOrganizePayload,
  ApplyQuickNoteOrganizeResult,
  ArchiveQuickNoteResult,
  CreateQuickNotePayload,
  ExportVaultFilePayload,
  ExportVaultFileResult,
  ExportVaultFolderPayload,
  ExportVaultFolderResult,
  ListQuickNotesOptions,
  OrganizeQuickNotesPreviewPayload,
  QuickNoteOrganizePreviewResult,
  QuickNotesListResult,
  RenameVaultFilePayload,
  RenameVaultFileResult,
  RenameVaultFolderPayload,
  RenameVaultFolderResult,
  UpdateVaultTextFilePayload,
  VaultAsset
} from "@myvibe/core";

export interface WinContextMenuStatus {
  supported: boolean;
  enabled: boolean;
  command?: string;
  error?: string;
}

export interface QuickNoteWindowState {
  visible: boolean;
  alwaysOnTop: boolean;
}

export const QUICK_NOTE_SAVED_EVENT = "quickNote:saved";
export const QUICK_NOTE_ORGANIZE_PROGRESS_EVENT = "quickNote:organizeProgress";

/** 判断命令行参数中是否包含 Windows 桌面右键/快捷呼出的 `--quick-note` 标记 */
export function hasQuickNoteArg(argv: ReadonlyArray<string>): boolean {
  return argv.some((arg) => arg === "--quick-note");
}

export const QUICK_NOTE_IPC_CHANNELS = {
  VAULT_RENAME_FILE: "vault:renameFile",
  VAULT_RENAME_FOLDER: "vault:renameFolder",
  VAULT_EXPORT_FILE: "vault:exportFile",
  VAULT_EXPORT_FOLDER: "vault:exportFolder",
  QUICK_NOTE_CREATE: "quickNote:create",
  QUICK_NOTE_LIST: "quickNote:list",
  QUICK_NOTE_ARCHIVE: "quickNote:archive",
  QUICK_NOTE_ORGANIZE_PREVIEW: "quickNote:organizePreview",
  QUICK_NOTE_ORGANIZE_APPLY: "quickNote:organizeApply",
  VAULT_UPDATE_TEXT: "vault:updateTextFile",
  QUICK_NOTE_OPEN_WINDOW: "quickNote:openWindow",
  QUICK_NOTE_CLOSE_WINDOW: "quickNote:closeWindow",
  QUICK_NOTE_SET_ALWAYS_ON_TOP: "quickNote:setAlwaysOnTop",
  QUICK_NOTE_GET_WINDOW_STATE: "quickNote:getWindowState",
  DIALOG_PICK_SAVE_FILE: "dialog:pickSaveFile",
  WIN_CONTEXT_MENU_STATUS: "system:winContextMenuStatus",
  WIN_CONTEXT_MENU_TOGGLE: "system:winContextMenuToggle"
} as const;

export interface QuickNoteIpcContract {
  [QUICK_NOTE_IPC_CHANNELS.VAULT_RENAME_FILE]: {
    args: [payload: RenameVaultFilePayload];
    result: RenameVaultFileResult;
  };
  [QUICK_NOTE_IPC_CHANNELS.VAULT_RENAME_FOLDER]: {
    args: [payload: RenameVaultFolderPayload];
    result: RenameVaultFolderResult;
  };
  [QUICK_NOTE_IPC_CHANNELS.VAULT_EXPORT_FILE]: {
    args: [payload: ExportVaultFilePayload];
    result: ExportVaultFileResult;
  };
  [QUICK_NOTE_IPC_CHANNELS.VAULT_EXPORT_FOLDER]: {
    args: [payload: ExportVaultFolderPayload];
    result: ExportVaultFolderResult;
  };
  [QUICK_NOTE_IPC_CHANNELS.QUICK_NOTE_CREATE]: {
    args: [payload: CreateQuickNotePayload];
    result: VaultAsset;
  };
  [QUICK_NOTE_IPC_CHANNELS.QUICK_NOTE_LIST]: {
    args: [opts?: ListQuickNotesOptions];
    result: QuickNotesListResult;
  };
  [QUICK_NOTE_IPC_CHANNELS.QUICK_NOTE_ARCHIVE]: {
    args: [id: string, opts?: { noteSummary?: string }];
    result: ArchiveQuickNoteResult;
  };
  [QUICK_NOTE_IPC_CHANNELS.QUICK_NOTE_ORGANIZE_PREVIEW]: {
    args: [payload?: OrganizeQuickNotesPreviewPayload];
    result: QuickNoteOrganizePreviewResult;
  };
  [QUICK_NOTE_IPC_CHANNELS.QUICK_NOTE_ORGANIZE_APPLY]: {
    args: [payload: ApplyQuickNoteOrganizePayload];
    result: ApplyQuickNoteOrganizeResult;
  };
  [QUICK_NOTE_IPC_CHANNELS.VAULT_UPDATE_TEXT]: {
    args: [payload: UpdateVaultTextFilePayload];
    result: VaultAsset;
  };
  [QUICK_NOTE_IPC_CHANNELS.QUICK_NOTE_OPEN_WINDOW]: {
    args: [];
    result: QuickNoteWindowState;
  };
  [QUICK_NOTE_IPC_CHANNELS.QUICK_NOTE_CLOSE_WINDOW]: {
    args: [];
    result: boolean;
  };
  [QUICK_NOTE_IPC_CHANNELS.QUICK_NOTE_SET_ALWAYS_ON_TOP]: {
    args: [alwaysOnTop: boolean];
    result: QuickNoteWindowState;
  };
  [QUICK_NOTE_IPC_CHANNELS.QUICK_NOTE_GET_WINDOW_STATE]: {
    args: [];
    result: QuickNoteWindowState;
  };
  [QUICK_NOTE_IPC_CHANNELS.DIALOG_PICK_SAVE_FILE]: {
    args: [opts?: { defaultPath?: string; title?: string }];
    result: string | null;
  };
  [QUICK_NOTE_IPC_CHANNELS.WIN_CONTEXT_MENU_STATUS]: {
    args: [];
    result: WinContextMenuStatus;
  };
  [QUICK_NOTE_IPC_CHANNELS.WIN_CONTEXT_MENU_TOGGLE]: {
    args: [enabled: boolean];
    result: WinContextMenuStatus;
  };
}
