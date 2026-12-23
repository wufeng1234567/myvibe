/**
 * 一键导出错题到 MyVibe 经验笔记（notes/pitfalls/），复用 window.myvibe.saveNote。
 * 处理敏感信息软警告二次确认。
 */
import { toIpcPlain } from "../../utils/ipcPlain.js";
import { buildMistakesMarkdown, type MistakeExportItem } from "./quizRoundHelpers.js";

export async function saveMistakesToPitfallNote(
  bank: { id: string; name: string; sourceFile?: string },
  items: MistakeExportItem[]
): Promise<{ noteId: string; count: number }> {
  if (items.length === 0) throw new Error("没有可导出的错题");
  const safeBank = bank.id.replace(/[^a-z0-9-]/gi, "-").toLowerCase().slice(0, 40) || "bank";
  const id = `pitfalls/quiz-${safeBank}`.slice(0, 100);
  const content = buildMistakesMarkdown(bank.name, bank.sourceFile ?? "", items);
  const basePayload = {
    id,
    title: `刷题错题复盘：${bank.name}`.slice(0, 80),
    summary: `来自题库「${bank.name}」的 ${items.length} 道错题与解析`.slice(0, 140),
    domain: "engineering",
    tags: ["quiz", "错题复盘", ...bank.name.split(/\s+/).slice(0, 1)].slice(0, 8),
    symptoms: [`刷题错题：${bank.name}`],
    content,
    append: false
  };
  let res = await window.myvibe.saveNote(toIpcPlain({ ...basePayload, allowSensitive: false }));
  if (res.requiresConfirmation) {
    const warnText = (res.securityWarnings ?? [])
      .map((w) => (typeof w === "string" ? w : JSON.stringify(w)))
      .slice(0, 3)
      .join("\n");
    const ok = typeof window.confirm === "function"
      ? window.confirm(`笔记包含敏感信息提示，确认继续保存？\n${warnText}`)
      : false;
    if (!ok) throw new Error("已取消保存错题笔记");
    res = await window.myvibe.saveNote(toIpcPlain({ ...basePayload, allowSensitive: true }));
  }
  return { noteId: res.id || id, count: items.length };
}
