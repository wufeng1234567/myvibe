import { contextBridge, ipcRenderer, webUtils } from "electron";

const api = {
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  getStatus: () => ipcRenderer.invoke("status:get"),
  checkOutboundSecurity: (includeVaultCompanionNotes = true) =>
    ipcRenderer.invoke("security:checkOutbound", includeVaultCompanionNotes),

  // Vault
  listVaultFiles: (filters?: Record<string, string>) => ipcRenderer.invoke("vault:list", filters),
  searchVault: (opts: { query: string; subKind?: string; tag?: string; limit?: number }) =>
    ipcRenderer.invoke("vault:search", opts),
  getVaultDetail: (id: string) => ipcRenderer.invoke("vault:detail", id),
  readFileChunk: (id: string, chunkIndex: number) =>
    ipcRenderer.invoke("vault:readChunk", id, chunkIndex),
  ingestVaultFiles: (payload: { paths: string[]; sourceMode: "managed" | "linked"; tags?: string[] }) =>
    ipcRenderer.invoke("vault:ingestFiles", payload),
  ingestVaultDir: (payload: {
    dirPath: string;
    sourceMode: "managed" | "linked";
    tags?: string[];
    recursive?: boolean;
  }) => ipcRenderer.invoke("vault:ingestDir", payload),
  saveLightText: (id: string, content: string) => ipcRenderer.invoke("vault:saveInline", id, content),
  getCompanionNote: (id: string) => ipcRenderer.invoke("vault:getCompanion", id),
  saveCompanionNote: (id: string, markdown: string, tags?: string[]) =>
    ipcRenderer.invoke("vault:saveCompanion", id, markdown, tags),
  relocateVaultFile: (id: string, newPath: string) =>
    ipcRenderer.invoke("vault:relocate", id, newPath),
  deleteVaultFile: (id: string) => ipcRenderer.invoke("vault:delete", id),

  // Bricks & Notes
  listBricks: (opts?: { query?: string; category?: string }) => ipcRenderer.invoke("bricks:list", opts),
  getBrick: (id: string, includeFiles = true) => ipcRenderer.invoke("bricks:get", id, includeFiles),
  publishBrick: (payload: Record<string, unknown>) => ipcRenderer.invoke("bricks:publish", payload),
  deleteBrick: (id: string) => ipcRenderer.invoke("bricks:delete", id),

  listNotes: (opts?: { query?: string; topic?: string }) => ipcRenderer.invoke("notes:list", opts),
  getNote: (id: string) => ipcRenderer.invoke("notes:get", id),
  saveNote: (payload: Record<string, unknown>) => ipcRenderer.invoke("notes:save", payload),
  deleteNote: (id: string) => ipcRenderer.invoke("notes:delete", id),

  // Export & Native Shell
  exportBundle: (opts: Record<string, unknown>) => ipcRenderer.invoke("bundle:export", opts),
  importBundle: (srcDir: string) => ipcRenderer.invoke("bundle:import", srcDir),
  openPath: (targetPath: string) => ipcRenderer.invoke("shell:openPath", targetPath),
  showItemInFolder: (targetPath: string) => ipcRenderer.invoke("shell:showItemInFolder", targetPath),
  pickFiles: () => ipcRenderer.invoke("dialog:pickFiles"),
  pickDirectory: (title?: string) => ipcRenderer.invoke("dialog:pickDirectory", title)
};

contextBridge.exposeInMainWorld("myvibe", api);
export type MyVibeBridge = typeof api;
