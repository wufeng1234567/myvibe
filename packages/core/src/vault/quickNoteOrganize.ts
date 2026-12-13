/**
 * 随手记（速记/）AI 流式整理、预览转化与一键归档引擎：
 * - 严格只读提炼流式预览方案，用户确认后才写入托管文件库或四层经验笔记，并自动归档原始速记至「速记/已整理」
 * - 选模优先尊重显式指定与持久化 `quickNoteModel`，缺省自动选 Flash 低成本档，严禁静默落入高价旗舰模型
 */
import { DEFAULT_MAGPIE_MODEL, getAiGatewayConfig } from "../ai/gatewayStore.js";
import { fetchGatewayModels, invokeGatewayChat, isFlashTierModel } from "../ai/magpieGateway.js";
import { listNotes, saveNote } from "../bricks/notesStore.js";
import { normalizeNoteDomain, sanitizeNoteTags } from "../bricks/noteTaxonomy.js";
import { extractJsonObject } from "../persona/personaReflectPrompt.js";
import type { GatewayChatMessage, GatewayChatResponse, NoteTopic } from "../schemas/index.js";
import { normalizeManagedSubDir, sanitizePhysicalFileName } from "./managedPaths.js";
import {
  QUICK_NOTE_ARCHIVE_DIR,
  QUICK_NOTE_DIR,
  archiveQuickNote,
  listQuickNotes,
  type ArchiveQuickNoteResult
} from "./quickNotes.js";
import { getVaultFileDetail, saveCompanionNote } from "./vaultCrudAndHealth.js";
import { listVaultCustomFolders } from "./vaultFolders.js";
import { createVaultTextFile } from "./vaultTransferOps.js";

export type QuickNoteOrganizeTarget = "auto" | "vault" | "note";
export type QuickNoteOrganizePhase = "reading" | "thinking" | "generating" | "parsing" | "done" | "error";

export interface OrganizeQuickNotesPreviewPayload {
  noteIds?: string[];
  targetMode?: QuickNoteOrganizeTarget;
  instruction?: string;
  model?: string;
  requestId?: string;
}

export interface QuickNoteOrganizeProgress {
  requestId?: string;
  phase: QuickNoteOrganizePhase;
  model: string;
  noteCount: number;
  reasoningContent: string;
  partialContent: string;
  elapsedMs: number;
  errorMessage?: string;
}

export interface QuickNoteOrganizeDraftItem {
  draftId: string;
  destination: "vault" | "note";
  title: string;
  summary: string;
  tags: string[];
  content: string;
  sourceIds: string[];
  vaultFolder: string;
  vaultFileName: string;
  noteTopic: NoteTopic;
  noteSlug: string;
  noteStack: string[];
  noteDomain?: string;
  archiveSummary: string;
}

export interface QuickNoteOrganizePreviewResult {
  model: string;
  latencyMs: number;
  summary: string;
  sourceNotes: Array<{ id: string; title: string; name: string }>;
  items: QuickNoteOrganizeDraftItem[];
  reasoningContent?: string;
  fallbackUsed?: boolean;
  usage?: GatewayChatResponse["usage"];
}

export interface ApplyQuickNoteOrganizePayload {
  items: QuickNoteOrganizeDraftItem[];
  archiveSourceIds?: string[];
  autoArchive?: boolean;
}

export interface AppliedOrganizeOutput {
  destination: "vault" | "note";
  id: string;
  title: string;
}

export interface ApplyQuickNoteOrganizeResult {
  created: AppliedOrganizeOutput[];
  archived: ArchiveQuickNoteResult[];
  archiveErrors: Array<{ id: string; error: string }>;
}

interface QuickNoteSourceDoc {
  id: string;
  title: string;
  name: string;
  tags: string[];
  updatedAt: string;
  content: string;
}

const VALID_TOPICS = new Set<NoteTopic>(["prefs", "pitfalls", "patterns", "refs"]);
const STREAM_EMIT_INTERVAL_MS = 80;
const SINGLE_NOTE_CHAR_LIMIT = 3000;
const TOTAL_NOTES_CHAR_LIMIT = 24000;

const ORGANIZE_SYSTEM_PROMPT = [
  "You are a concise personal knowledge organizer.",
  "Convert raw scratchpad quick notes into structured, reusable Chinese Markdown outputs.",
  "Output ONLY one valid JSON object with no markdown fences or extra prose outside JSON.",
  "JSON schema:",
  '{ "summary": "brief overview in Chinese", "items": [{ "draftId": "d1", "destination": "vault|note", "title": "concise Chinese title", "summary": "one-sentence conclusion", "tags": ["tag1"], "sourceIds": ["doc_id"], "vaultFolder": "target managed folder name (never 速记)", "vaultFileName": "filename.md", "noteTopic": "prefs|pitfalls|patterns|refs", "noteSlug": "lowercase-ascii-slug", "noteStack": ["ts"], "noteDomain": "backend|frontend|general", "content": "# Title\\n\\n...", "archiveSummary": "1-line archive remark" }] }',
  "Rules:",
  "1. Preserve every factual detail, number, URL, CLI command, and code snippet accurately; never fabricate facts.",
  "2. Merge strongly related notes; split unrelated topics into separate items.",
  "3. Use destination='note' for reusable rules (prefs), troubleshooting fixes (pitfalls), architecture patterns (patterns), or factual references (refs). Use destination='vault' for project docs, meeting records, plans, or checklists.",
  "4. For destination='vault', vaultFolder MUST NOT be 速记 or 速记/已整理; vaultFileName must end with .md.",
  "5. For destination='note', noteSlug MUST be lowercase ASCII [a-z0-9-] only (3-36 chars)."
].join("\n");

function clipText(raw: string, maxChars: number): string {
  const s = String(raw || "").trim();
  if (!s || s.length <= maxChars) return s;
  return `${s.slice(0, Math.max(0, maxChars - 16)).trimEnd()}\n...(truncated)`;
}

function normalizeSlug(raw: string, index: number): string {
  const clean = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  if (clean.length >= 3) return clean;
  return `quick-note-${Date.now().toString(36).slice(-5)}-${index + 1}`;
}

function normalizeVaultMdFileName(rawName: string, fallbackTitle: string): string {
  const base = String(rawName || "").trim() || String(fallbackTitle || "").trim() || "整理笔记";
  const cleaned = sanitizePhysicalFileName(base, ".md");
  return cleaned.toLowerCase().endsWith(".md") ? cleaned : `${cleaned}.md`;
}

/** 规范化输出目标目录，严禁写回「速记」或其子目录以免循环整理 */
export function sanitizeOrganizeVaultFolder(raw: string): string {
  const trimmed = String(raw || "").replace(/\\/g, "/").trim();
  if (!trimmed) return "整理笔记";
  try {
    const norm = normalizeManagedSubDir(trimmed);
    if (!norm || norm === QUICK_NOTE_DIR || norm.startsWith(`${QUICK_NOTE_DIR}/`)) {
      return "整理笔记";
    }
    return norm;
  } catch {
    return "整理笔记";
  }
}

/**
 * 解析随手记 AI 整理模型：
 * 显式指定 > `ai-gateway.json` 持久化 `quickNoteModel` > 在线 Flash（DeepSeek 优先）> 本地 Flash 默认，
 * 严禁未显式指定时静默回退到 glm-5.4 / pro / opus / ultra 等高价模型。
 */
export async function resolveQuickNoteOrganizeModel(
  root: string,
  requestedModel?: string
): Promise<string> {
  const explicit = requestedModel?.trim() || "";
  if (explicit) return explicit;

  const cfg = getAiGatewayConfig(root);
  const persisted = cfg.quickNoteModel?.trim() || "";
  if (persisted) return persisted;

  try {
    const catalog = await fetchGatewayModels(root);
    if (catalog.ok && catalog.models.length > 0) {
      const flashModels = catalog.models.filter((m) => isFlashTierModel(m));
      const picked = flashModels.find((m) => m.id.toLowerCase().includes("deepseek")) ?? flashModels[0];
      if (picked) return picked.id;
    }
  } catch {
    // 网关离线或拉取失败时安全回落到本地 Flash 配置
  }

  const textDefault = cfg.defaultTextModel?.trim() || "";
  if (textDefault && isFlashTierModel({ id: textDefault, displayName: textDefault })) {
    return textDefault;
  }
  return DEFAULT_MAGPIE_MODEL;
}

/** 解析大模型输出并归一化为安全可预览/落盘的整理草案 */
export function parseQuickNoteOrganizePlan(
  rawContent: string,
  ctx: {
    sourceNotes: Array<{ id: string; title: string; name: string; tags?: string[] }>;
    targetMode: QuickNoteOrganizeTarget;
  }
): { summary: string; items: QuickNoteOrganizeDraftItem[]; fallbackUsed: boolean } {
  const text = String(rawContent || "").trim();
  if (!text) {
    throw new Error("模型未返回有效的整理方案，请重试或切换模型");
  }

  const validIdSet = new Set(ctx.sourceNotes.map((n) => n.id));
  const fallbackAllIds = ctx.sourceNotes.map((n) => n.id);
  const resolveForcedDest = (rawDest: unknown): "vault" | "note" => {
    if (ctx.targetMode === "vault" || ctx.targetMode === "note") return ctx.targetMode;
    return String(rawDest || "").trim().toLowerCase() === "note" ? "note" : "vault";
  };

  let parsedObj: Record<string, unknown> | null = null;
  try {
    const candidate = extractJsonObject(text);
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      parsedObj = candidate as Record<string, unknown>;
    }
  } catch {
    parsedObj = null;
  }

  const rawItems = Array.isArray(parsedObj?.items) ? parsedObj.items : [];
  if (parsedObj && rawItems.length > 0) {
    const seenDraftIds = new Set<string>();
    const items: QuickNoteOrganizeDraftItem[] = [];

    for (let idx = 0; idx < rawItems.length; idx += 1) {
      const entry = rawItems[idx];
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;

      const destination = resolveForcedDest(rec.destination);
      const title =
        (typeof rec.title === "string" && rec.title.trim()) ||
        ctx.sourceNotes[idx]?.name.replace(/\.md$/i, "") ||
        `整理笔记 ${idx + 1}`;
      const body = typeof rec.content === "string" ? rec.content.trim() : "";
      if (!body) continue;

      let draftId =
        (typeof rec.draftId === "string" && rec.draftId.trim().replace(/[^a-zA-Z0-9_-]/g, "")) ||
        `draft-${idx + 1}`;
      while (seenDraftIds.has(draftId)) {
        draftId = `${draftId}-${idx + 1}`;
      }
      seenDraftIds.add(draftId);

      const rawSources = Array.isArray(rec.sourceIds)
        ? rec.sourceIds.map((s) => String(s || "").trim()).filter((id) => validIdSet.has(id))
        : [];
      const sourceIds =
        rawSources.length > 0
          ? [...new Set(rawSources)]
          : rawItems.length === 1
            ? [...fallbackAllIds]
            : fallbackAllIds[idx]
              ? [fallbackAllIds[idx]]
              : [...fallbackAllIds];

      const summary =
        (typeof rec.summary === "string" && rec.summary.trim()) ||
        body.replace(/^#+\s*/gm, "").replace(/\s+/g, " ").trim().slice(0, 120) ||
        title;

      const rawTags = Array.isArray(rec.tags) ? rec.tags.map((t) => String(t)) : [];
      const inheritedTags = sourceIds.flatMap(
        (id) => ctx.sourceNotes.find((n) => n.id === id)?.tags || []
      );
      const tags = sanitizeNoteTags(rawTags.length > 0 ? rawTags : inheritedTags);

      const rawTopic = String(rec.noteTopic || "").trim().toLowerCase() as NoteTopic;
      const noteTopic: NoteTopic = VALID_TOPICS.has(rawTopic) ? rawTopic : "refs";
      const noteSlug = normalizeSlug(String(rec.noteSlug || ""), idx);
      const noteStack = Array.isArray(rec.noteStack)
        ? [...new Set(rec.noteStack.map((s) => String(s || "").trim().toLowerCase()).filter(Boolean))].slice(0, 6)
        : [];
      const noteDomain =
        typeof rec.noteDomain === "string" && rec.noteDomain.trim()
          ? normalizeNoteDomain(rec.noteDomain)
          : undefined;

      items.push({
        draftId,
        destination,
        title,
        summary,
        tags,
        content: body.endsWith("\n") ? body : `${body}\n`,
        sourceIds,
        vaultFolder: sanitizeOrganizeVaultFolder(String(rec.vaultFolder || "")),
        vaultFileName: normalizeVaultMdFileName(String(rec.vaultFileName || ""), title),
        noteTopic,
        noteSlug,
        noteStack,
        ...(noteDomain ? { noteDomain } : {}),
        archiveSummary:
          (typeof rec.archiveSummary === "string" && rec.archiveSummary.trim()) ||
          `已整理为「${title}」`
      });
    }

    if (items.length > 0) {
      const overallSummary =
        (typeof parsedObj.summary === "string" && parsedObj.summary.trim()) ||
        `已生成 ${items.length} 份整理方案`;
      return { summary: overallSummary, items, fallbackUsed: false };
    }
  }

  // 非 JSON 兜底：保留原始结构化文本供用户在预览区手工修订后再写入，绝不强行丢弃结果
  const fallbackDest = resolveForcedDest("vault");
  const firstTitle =
    text.match(/^#\s+(.+)$/m)?.[1]?.trim() ||
    ctx.sourceNotes[0]?.name.replace(/\.md$/i, "") ||
    "随手记整理";
  const allTags = sanitizeNoteTags(ctx.sourceNotes.flatMap((n) => n.tags || []));
  return {
    summary: "已保留模型文本草案，请确认结构后写入",
    fallbackUsed: true,
    items: [
      {
        draftId: "draft-fallback-1",
        destination: fallbackDest,
        title: firstTitle,
        summary: `整合 ${ctx.sourceNotes.length} 条速记`,
        tags: allTags,
        content: text.endsWith("\n") ? text : `${text}\n`,
        sourceIds: [...fallbackAllIds],
        vaultFolder: "整理笔记",
        vaultFileName: normalizeVaultMdFileName(firstTitle, "随手记整理"),
        noteTopic: "refs",
        noteSlug: normalizeSlug("", 0),
        noteStack: [],
        archiveSummary: `已整理为「${firstTitle}」`
      }
    ]
  };
}

async function loadPendingSourceDocs(
  root: string,
  noteIds?: string[]
): Promise<QuickNoteSourceDoc[]> {
  const listRes = listQuickNotes(root, { includeArchived: false, limit: 50 });
  const wanted =
    Array.isArray(noteIds) && noteIds.length > 0
      ? new Set(noteIds.map((id) => String(id).trim()).filter(Boolean))
      : null;

  const picked = wanted
    ? listRes.items.filter((item) => wanted.has(item.id))
    : listRes.items.slice(0, 20);

  if (picked.length === 0) {
    throw new Error("当前「速记/」暂无待整理笔记");
  }

  const docs: QuickNoteSourceDoc[] = [];
  for (const item of picked) {
    const detail = await getVaultFileDetail(root, item.id);
    const body =
      detail.inlineContent?.trim() ||
      detail.chunks.map((c) => c.preview).join("\n\n").trim() ||
      item.summary;
    docs.push({
      id: item.id,
      title: item.title,
      name: item.name,
      tags: item.tags,
      updatedAt: item.updatedAt,
      content: clipText(body, SINGLE_NOTE_CHAR_LIMIT)
    });
  }
  return docs;
}

function buildOrganizeUserPrompt(
  root: string,
  docs: QuickNoteSourceDoc[],
  targetMode: QuickNoteOrganizeTarget,
  instruction: string
): string {
  const customFolders = listVaultCustomFolders(root)
    .filter(
      (f) =>
        f.sourceMode === "managed" &&
        f.dirPath &&
        f.dirPath !== QUICK_NOTE_DIR &&
        !f.dirPath.startsWith(`${QUICK_NOTE_ARCHIVE_DIR}`) &&
        !f.dirPath.startsWith(`${QUICK_NOTE_DIR}/`)
    )
    .map((f) => f.dirPath)
    .slice(0, 20);

  const existingNotes = listNotes(root)
    .slice(0, 20)
    .map((n) => `${n.id}: ${n.title}`);

  const lines: string[] = [
    `Target mode: ${targetMode}`,
    customFolders.length > 0 ? `Existing managed vault folders: ${customFolders.join(", ")}` : "",
    existingNotes.length > 0 ? `Existing experience notes (for naming/dedup reference): ${existingNotes.join(" | ")}` : "",
    instruction ? `User instruction: ${instruction}` : "",
    "",
    `Quick notes (${docs.length}):`
  ].filter((x) => x !== undefined);

  let budget = TOTAL_NOTES_CHAR_LIMIT;
  for (const doc of docs) {
    const slice = clipText(doc.content, Math.min(SINGLE_NOTE_CHAR_LIMIT, Math.max(300, budget)));
    budget = Math.max(0, budget - slice.length);
    lines.push(
      `---`,
      `id: ${doc.id}`,
      `file: ${doc.title}`,
      doc.tags.length > 0 ? `tags: ${doc.tags.join(", ")}` : "tags: (none)",
      `updatedAt: ${doc.updatedAt}`,
      `content:\n${slice}`
    );
  }
  return lines.join("\n");
}

/** 只读流式调用网关对「速记/」待整理笔记做结构化提炼预览，不写入任何磁盘状态 */
export async function organizeQuickNotesPreview(
  root: string,
  payload: OrganizeQuickNotesPreviewPayload = {},
  onProgress?: (progress: QuickNoteOrganizeProgress) => void
): Promise<QuickNoteOrganizePreviewResult> {
  const startedAt = performance.now();
  const targetMode: QuickNoteOrganizeTarget =
    payload.targetMode === "vault" || payload.targetMode === "note" ? payload.targetMode : "auto";
  const instruction = String(payload.instruction || "").trim().slice(0, 500);
  const requestId = payload.requestId?.trim() || undefined;
  let resolvedModel = payload.model?.trim() || DEFAULT_MAGPIE_MODEL;
  let noteCount = 0;

  const emit = (patch: {
    phase: QuickNoteOrganizePhase;
    reasoningContent?: string;
    partialContent?: string;
    errorMessage?: string;
  }) => {
    if (!onProgress) return;
    onProgress({
      ...(requestId ? { requestId } : {}),
      phase: patch.phase,
      model: resolvedModel,
      noteCount,
      reasoningContent: patch.reasoningContent ?? "",
      partialContent: patch.partialContent ?? "",
      elapsedMs: Math.max(1, Math.round(performance.now() - startedAt)),
      ...(patch.errorMessage ? { errorMessage: patch.errorMessage } : {})
    });
  };

  try {
    emit({ phase: "reading" });
    const [docs, model] = await Promise.all([
      loadPendingSourceDocs(root, payload.noteIds),
      resolveQuickNoteOrganizeModel(root, payload.model)
    ]);
    resolvedModel = model;
    noteCount = docs.length;

    const messages: GatewayChatMessage[] = [
      { role: "system", content: ORGANIZE_SYSTEM_PROMPT },
      { role: "user", content: buildOrganizeUserPrompt(root, docs, targetMode, instruction) }
    ];

    let lastEmitAt = 0;
    let lastPhase: QuickNoteOrganizePhase = "reading";
    const chatRes = await invokeGatewayChat(root, {
      model: resolvedModel,
      messages,
      temperature: 0.2,
      onStream: (chunk) => {
        const now = performance.now();
        const phase: QuickNoteOrganizePhase = chunk.phase === "thinking" ? "thinking" : "generating";
        if (phase === lastPhase && now - lastEmitAt < STREAM_EMIT_INTERVAL_MS) return;
        lastPhase = phase;
        lastEmitAt = now;
        resolvedModel = chunk.model || resolvedModel;
        emit({
          phase,
          reasoningContent: chunk.reasoningContent,
          partialContent: chunk.content
        });
      }
    });

    resolvedModel = chatRes.model || resolvedModel;
    emit({
      phase: "parsing",
      reasoningContent: chatRes.reasoningContent,
      partialContent: chatRes.content
    });

    const parsed = parseQuickNoteOrganizePlan(chatRes.content, {
      sourceNotes: docs.map((d) => ({ id: d.id, title: d.title, name: d.name, tags: d.tags })),
      targetMode
    });

    emit({
      phase: "done",
      reasoningContent: chatRes.reasoningContent,
      partialContent: chatRes.content
    });

    return {
      model: chatRes.model,
      latencyMs: chatRes.latencyMs,
      summary: parsed.summary,
      sourceNotes: docs.map((d) => ({ id: d.id, title: d.title, name: d.name })),
      items: parsed.items,
      ...(chatRes.reasoningContent ? { reasoningContent: chatRes.reasoningContent } : {}),
      ...(parsed.fallbackUsed ? { fallbackUsed: true } : {}),
      ...(chatRes.usage ? { usage: chatRes.usage } : {})
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    emit({ phase: "error", errorMessage });
    throw err;
  }
}

function allocateUniqueNoteId(root: string, topic: NoteTopic, baseSlug: string): string {
  const cleanSlug = normalizeSlug(baseSlug, 0);
  const existingIds = new Set(listNotes(root, { topic }).map((n) => n.id));
  const candidate = `${topic}/${cleanSlug}`;
  if (!existingIds.has(candidate)) return candidate;
  for (let i = 2; i < 100; i += 1) {
    const suffix = `-${i}`;
    const trimmed = cleanSlug.slice(0, Math.max(3, 36 - suffix.length));
    const nextId = `${topic}/${trimmed}${suffix}`;
    if (!existingIds.has(nextId)) return nextId;
  }
  return `${topic}/${cleanSlug.slice(0, 26)}-${Date.now().toString(36).slice(-5)}`;
}

/** 将用户确认后的预览草案真实落盘至文件台或四层经验笔记，并按需归档原始速记至「速记/已整理」 */
export async function applyQuickNoteOrganizePlan(
  root: string,
  payload: ApplyQuickNoteOrganizePayload
): Promise<ApplyQuickNoteOrganizeResult> {
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) {
    throw new Error("请至少保留一条要写入的整理条目");
  }

  const created: AppliedOrganizeOutput[] = [];
  const sourceOutputRefs = new Map<string, string[]>();

  const linkSources = (sourceIds: string[], label: string) => {
    for (const srcId of sourceIds) {
      const list = sourceOutputRefs.get(srcId) || [];
      list.push(label);
      sourceOutputRefs.set(srcId, list);
    }
  };

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    const body = String(item.content || "").trim();
    if (!body) continue;

    const cleanTags = sanitizeNoteTags(item.tags || []);
    const normalizedBody = body.endsWith("\n") ? body : `${body}\n`;

    if (item.destination === "note") {
      const topic: NoteTopic = VALID_TOPICS.has(item.noteTopic) ? item.noteTopic : "refs";
      const noteId = allocateUniqueNoteId(root, topic, item.noteSlug || item.title);
      const title = String(item.title || "").trim() || noteId;
      const summary = String(item.summary || "").trim() || title;
      const saved = saveNote(root, {
        id: noteId,
        title,
        summary,
        tags: cleanTags,
        stack: Array.isArray(item.noteStack) ? item.noteStack.filter(Boolean) : [],
        domain: item.noteDomain ? normalizeNoteDomain(item.noteDomain) : undefined,
        content: normalizedBody,
        commitMessage: `notes: 整理速记生成 ${noteId}`
      });
      const finalId = saved.id || noteId;
      const finalTitle = saved.title || title;
      created.push({ destination: "note", id: finalId, title: finalTitle });
      linkSources(item.sourceIds || [], `经验笔记「${finalTitle}」(${finalId})`);
      continue;
    }

    const targetDir = sanitizeOrganizeVaultFolder(item.vaultFolder);
    const leafName = normalizeVaultMdFileName(item.vaultFileName, item.title);
    const asset = await createVaultTextFile(root, {
      sourceMode: "managed",
      dirPath: targetDir,
      name: leafName,
      content: normalizedBody
    });
    const summaryText = String(item.summary || "").trim();
    if (cleanTags.length > 0 || summaryText) {
      const companion = summaryText ? `> AI 整理摘要：${summaryText}` : "";
      saveCompanionNote(root, asset.id, companion, cleanTags);
    }
    created.push({ destination: "vault", id: asset.id, title: asset.title });
    linkSources(item.sourceIds || [], `文件台「${asset.title}」`);
  }

  if (created.length === 0) {
    throw new Error("整理内容为空，未写入任何条目");
  }

  const archived: ArchiveQuickNoteResult[] = [];
  const archiveErrors: Array<{ id: string; error: string }> = [];

  if (payload.autoArchive !== false) {
    const rawIds =
      Array.isArray(payload.archiveSourceIds) && payload.archiveSourceIds.length > 0
        ? payload.archiveSourceIds
        : items.flatMap((it) => it.sourceIds || []);
    const uniqueSourceIds = [...new Set(rawIds.map((id) => String(id || "").trim()).filter(Boolean))];

    for (const srcId of uniqueSourceIds) {
      const refs = sourceOutputRefs.get(srcId);
      const summaryLine = refs?.length
        ? `已转化：${refs.join("、")}`
        : items.map((it) => it.archiveSummary || it.title).filter(Boolean).join("；");
      try {
        const res = await archiveQuickNote(root, srcId, {
          ...(summaryLine ? { noteSummary: summaryLine } : {})
        });
        archived.push(res);
      } catch (err) {
        archiveErrors.push({
          id: srcId,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
  }

  return { created, archived, archiveErrors };
}
