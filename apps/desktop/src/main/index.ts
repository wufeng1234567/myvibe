import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import {
  CORE_VERSION,
  checkOutboundRedLight,
  closeAllDatabases,
  deleteBrick,
  deleteNote,
  deleteVaultFile,
  ensureNotesInitialized,
  ensureRepoInitialized,
  exportMyVibeBundle,
  getBrick,
  getCompanionNote,
  getNote,
  getNotesStats,
  getStatus,
  getVaultFileDetail,
  importMyVibeBundle,
  ingestVaultDirectory,
  ingestVaultFile,
  listBricks,
  listNotes,
  listVaultFiles,
  publishBrick,
  readFileChunk,
  relocateVaultFile,
  saveCompanionNote,
  saveLightTextContent,
  saveNote,
  searchVault,
  type SourceMode
} from "@myvibe/core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveDataRoot(): string {
  if (process.env.MYVIBE_HOME) return path.resolve(process.env.MYVIBE_HOME);
  if (process.env.BRICKS_ROOT) return path.resolve(process.env.BRICKS_ROOT);

  let cursor = __dirname;
  for (let i = 0; i < 6; i += 1) {
    if (fs.existsSync(path.join(cursor, "pnpm-workspace.yaml"))) {
      return path.resolve(cursor, "..", "myvibe-data");
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return path.join(app.getPath("userData"), "myvibe-data");
}

const MYVIBE_HOME = resolveDataRoot();

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 640,
    title: "拾叶 · MyVibe",
    backgroundColor: "#f7f8fa",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      sandbox: false,
      contextIsolation: true
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}

function registerIpcHandlers(): void {
  ensureRepoInitialized(MYVIBE_HOME);
  ensureNotesInitialized(MYVIBE_HOME);

  ipcMain.handle("status:get", () => {
    const brickStatus = getStatus(MYVIBE_HOME);
    const noteStatus = getNotesStats(MYVIBE_HOME);
    const vaultStatus = listVaultFiles(MYVIBE_HOME);
    return {
      ...brickStatus,
      ...noteStatus,
      totalVaultFiles: vaultStatus.allTotal,
      version: CORE_VERSION
    };
  });

  ipcMain.handle("security:checkOutbound", (_e, includeVaultCompanionNotes = true) =>
    checkOutboundRedLight(MYVIBE_HOME, { includeVaultCompanionNotes: Boolean(includeVaultCompanionNotes) })
  );

  // --- Module 2: Vault ---
  ipcMain.handle("vault:list", (_e, filters) => listVaultFiles(MYVIBE_HOME, filters || {}));
  ipcMain.handle("vault:search", (_e, opts) => searchVault(MYVIBE_HOME, opts));
  ipcMain.handle("vault:detail", (_e, id: string) => getVaultFileDetail(MYVIBE_HOME, id));
  ipcMain.handle("vault:readChunk", (_e, id: string, chunkIndex: number) =>
    readFileChunk(MYVIBE_HOME, id, chunkIndex)
  );
  ipcMain.handle(
    "vault:ingestFiles",
    async (_e, payload: { paths: string[]; sourceMode: SourceMode; tags?: string[] }) => {
      const results = [];
      for (const filePath of payload.paths) {
        results.push(
          await ingestVaultFile(MYVIBE_HOME, {
            sourcePath: filePath,
            sourceMode: payload.sourceMode,
            tags: payload.tags
          })
        );
      }
      return results;
    }
  );
  ipcMain.handle(
    "vault:ingestDir",
    async (_e, payload: { dirPath: string; sourceMode: SourceMode; tags?: string[]; recursive?: boolean }) =>
      ingestVaultDirectory(MYVIBE_HOME, payload)
  );
  ipcMain.handle("vault:saveInline", (_e, id: string, content: string) =>
    saveLightTextContent(MYVIBE_HOME, id, content)
  );
  ipcMain.handle("vault:getCompanion", (_e, id: string) => getCompanionNote(MYVIBE_HOME, id));
  ipcMain.handle("vault:saveCompanion", (_e, id: string, markdown: string, tags?: string[]) =>
    saveCompanionNote(MYVIBE_HOME, id, markdown, tags)
  );
  ipcMain.handle("vault:relocate", (_e, id: string, newPath: string) =>
    relocateVaultFile(MYVIBE_HOME, id, newPath)
  );
  ipcMain.handle("vault:delete", (_e, id: string) => deleteVaultFile(MYVIBE_HOME, id));

  // --- Module 1: Bricks & Notes ---
  ipcMain.handle("bricks:list", (_e, opts) => listBricks(MYVIBE_HOME, opts || {}));
  ipcMain.handle("bricks:get", (_e, id: string, includeFiles = true) =>
    getBrick(MYVIBE_HOME, id, { includeFiles })
  );
  ipcMain.handle("bricks:publish", (_e, payload) => publishBrick(MYVIBE_HOME, payload));
  ipcMain.handle("bricks:delete", (_e, id: string) => deleteBrick(MYVIBE_HOME, id));

  ipcMain.handle("notes:list", (_e, opts) => listNotes(MYVIBE_HOME, opts || {}));
  ipcMain.handle("notes:get", (_e, id: string) => getNote(MYVIBE_HOME, id));
  ipcMain.handle("notes:save", (_e, payload) => saveNote(MYVIBE_HOME, payload));
  ipcMain.handle("notes:delete", (_e, id: string) => deleteNote(MYVIBE_HOME, id));

  // --- Bundle Export / Import & Native Shell ---
  ipcMain.handle("bundle:export", (_e, opts) => exportMyVibeBundle(MYVIBE_HOME, opts));
  ipcMain.handle("bundle:import", (_e, srcDir: string) => importMyVibeBundle(MYVIBE_HOME, srcDir));

  ipcMain.handle("shell:openPath", async (_e, targetPath: string) => shell.openPath(targetPath));
  ipcMain.handle("shell:showItemInFolder", (_e, targetPath: string) => {
    shell.showItemInFolder(targetPath);
    return true;
  });

  ipcMain.handle("dialog:pickFiles", async () => {
    const res = await dialog.showOpenDialog({
      title: "选择要纳管或链接的文件",
      properties: ["openFile", "multiSelections"]
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle("dialog:pickDirectory", async (_e, title?: string) => {
    const res = await dialog.showOpenDialog({
      title: title || "选择文件夹",
      properties: ["openDirectory", "createDirectory"]
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });
}

void app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  closeAllDatabases();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
