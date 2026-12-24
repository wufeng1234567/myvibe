/**
 * 「题库刷题」(`quiz`) Word / PDF 多版本导出主进程 IPC：
 * - 单份导出走系统「另存为」对话框
 * - 多份（多格式/多版本）导出只需选一次目标文件夹，批量写入全部文件
 */
import fs from "node:fs";
import path from "node:path";
import { dialog, shell, type BrowserWindow } from "electron";
import {
  exportQuizDocument,
  type QuizExportBatchPayload,
  type QuizExportBatchResult,
  type QuizExportFormat,
  type QuizExportVariant
} from "@myvibe/core";
import type { HandleIpcFn } from "../../shared/coreIpcHandlers.js";
import { IPC_CHANNELS } from "../../shared/ipcContract.js";

export interface QuizExportIpcDeps {
  root: string;
  getMainWindow: () => BrowserWindow | null;
}

const VALID_FORMATS = new Set<QuizExportFormat>(["docx", "pdf"]);
const VALID_VARIANTS = new Set<QuizExportVariant>(["blank", "with-answers", "answer-only"]);

export function registerQuizExportIpc(handleIpc: HandleIpcFn, deps: QuizExportIpcDeps): void {
  handleIpc(
    IPC_CHANNELS.QUIZ_EXPORT_DOCUMENTS,
    async (payload: QuizExportBatchPayload): Promise<QuizExportBatchResult> => {
      const formats = [...new Set((payload?.formats ?? []).filter((f): f is QuizExportFormat => VALID_FORMATS.has(f)))];
      const variants = [...new Set((payload?.variants ?? []).filter((v): v is QuizExportVariant => VALID_VARIANTS.has(v)))];
      if (formats.length === 0) throw new Error("请至少选择一种导出格式（Word 或 PDF）");
      if (variants.length === 0) throw new Error("请至少选择一个导出版本");

      const tasks: Array<{ format: QuizExportFormat; variant: QuizExportVariant }> = [];
      for (const format of formats) {
        for (const variant of variants) {
          tasks.push({ format, variant });
        }
      }

      const generated = await Promise.all(
        tasks.map((t) =>
          exportQuizDocument(deps.root, {
            bankId: payload.bankId,
            format: t.format,
            variant: t.variant,
            questionIds: payload.questionIds,
            optionKeys: payload.optionKeys,
            orderLabel: payload.orderLabel
          })
        )
      );

      const warnings = [...new Set(generated.flatMap((g) => g.warnings))];
      const win = deps.getMainWindow();

      if (generated.length === 1) {
        const single = generated[0];
        const ext = single.format;
        const saveOpts: Electron.SaveDialogOptions = {
          title: "导出题库文档",
          defaultPath: single.filename,
          filters: [
            ext === "pdf"
              ? { name: "PDF 文档", extensions: ["pdf"] }
              : { name: "Word 文档", extensions: ["docx"] }
          ]
        };
        const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
        if (res.canceled || !res.filePath) {
          return { canceled: true, files: [], warnings };
        }
        fs.writeFileSync(res.filePath, single.buffer);
        shell.showItemInFolder(res.filePath);
        return { canceled: false, files: [res.filePath], dir: path.dirname(res.filePath), warnings };
      }

      const openOpts: Electron.OpenDialogOptions = {
        title: `选择导出文件夹（将生成 ${generated.length} 个文件）`,
        properties: ["openDirectory", "createDirectory"]
      };
      const res = win ? await dialog.showOpenDialog(win, openOpts) : await dialog.showOpenDialog(openOpts);
      if (res.canceled || res.filePaths.length === 0) {
        return { canceled: true, files: [], warnings };
      }

      const dir = res.filePaths[0];
      const files: string[] = [];
      for (const item of generated) {
        const target = path.join(dir, item.filename);
        fs.writeFileSync(target, item.buffer);
        files.push(target);
      }
      if (files[0]) shell.showItemInFolder(files[0]);
      return { canceled: false, files, dir, warnings };
    }
  );
}
