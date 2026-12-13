/**
 * 「古法编程」(`practice`) AI 出题生成器纯辅助子模块：
 * - 统一封装模型 Flash 档选型策略、Vault/Note 来源文档预算摘要采集、容错 JSON 提取与真判题器验题反馈格式化
 */
import crypto from "node:crypto";
import { DEFAULT_MAGPIE_MODEL, getAiGatewayConfig } from "../ai/gatewayStore.js";
import { fetchGatewayModels, isFlashTierModel } from "../ai/magpieGateway.js";
import { getNote } from "../bricks/notesStore.js";
import {
  AiGeneratedPracticeProblemSchema,
  type AiGeneratedPracticeProblem,
  type GatewayChatMessage,
  type GeneratePracticePayload,
  type PracticeCategory,
  type PracticeDifficulty,
  type PracticeJudgeMode,
  type PracticeJudgeResult,
  type PracticeProblem,
  type PracticeSettings,
  type PracticeSourceRef
} from "../schemas/index.js";
import { getVaultFileDetail, readFileChunk } from "../vault/vaultStore.js";
import { judgePracticeCode } from "./practiceJudge.js";
import { checkStarterExportParity } from "./practiceSignatureCheck.js";

export const MAX_PER_DOC_CHARS = 4_500;
export const MAX_TOTAL_DIGEST_CHARS = 14_000;
const MAX_PREV_OUTPUT_CHARS = 8_000;

export interface SourceDigestResult {
  digestText: string;
  resolvedRefs: PracticeSourceRef[];
  warnings: string[];
}

export interface VerifyConstraints {
  category?: PracticeCategory;
  difficulty: PracticeDifficulty;
  judgeMode?: PracticeJudgeMode;
}

export type CandidateVerifyOutcome =
  | { ok: true; problem: AiGeneratedPracticeProblem }
  | { ok: false; feedback: string };

/** 纯英文出题系统提示词：强制单对象 JSON 输出、严格 TS/无 any、Worker evalCode 约束与防空壳要求 */
export const PRACTICE_GEN_SYSTEM_PROMPT = [
  "You are a senior TypeScript and Node.js practice problem author.",
  "Output ONLY ONE valid JSON object (no markdown commentary outside the JSON) conforming strictly to AiGeneratedPracticeProblemSchema:",
  "{",
  '  "title": "concise Chinese or bilingual title (2..160 chars)",',
  '  "category": "ts_basics" | "node_engineering" | "algorithm",',
  '  "difficulty": "easy" | "medium" | "hard",',
  '  "judgeMode": "function_cases" | "node_script",',
  '  "summary": "one concise Chinese summary sentence (<= 120 chars)",',
  '  "promptMarkdown": "Chinese problem statement covering all 3 causal sections: (1) 使用场景 (real-world scenario), (2) 要做什么 (plain-language goal, exact exported TypeScript types & signature), (3) 为什么这么做 (why constraints/immutability/edge handling matter), plus 2 examples",',
  '  "hints": ["2 to 3 progressive Chinese hints without giving full solution code"],',
  '  "tags": ["2 to 5 short lowercase tags"],',
  '  "starterCode": "compilable TypeScript skeleton with clean top-level exported types/interfaces, matching exported function signature, helpful 1-line scaffolding where needed, NO any, and NO solution logic (e.g. throw new Error(\\"Not implemented\\"))",',
  '  "entryExport": "valid TypeScript identifier exported by starterCode & referenceSolution (required for function_cases)",',
  '  "forbidAny": true,',
  '  "testCases": [',
  '    { "id": "case-1", "name": "short name", "args": [...], "expected": ..., "hidden": false, "explanation": "clear Chinese explanation" }',
  "  ],",
  '  "referenceSolution": "complete strict TypeScript implementation passing all testCases",',
  '  "solutionNotes": "concise Chinese explanation of key logic and TypeScript pitfalls",',
  '  "slugHint": "lowercase-ascii-slug"',
  "}",
  "",
  "CRITICAL CONSTRAINTS:",
  "1. Pedagogy & Readable Types (Beginner-Friendly):",
  "   - Lead `promptMarkdown` with a clear, everyday Chinese causal framing covering all 3 parts: real-world scenario (使用场景), plain-language goal (要做什么), and why constraints/approach matter (为什么这么做 / what breaks otherwise) BEFORE TS jargon.",
  "   - Extract complex union/intersection/object parameter types into clean top-level `export type` / `export interface` declarations in BOTH `starterCode` and `referenceSolution` (NEVER stuff complex unions/intersections inline inside function parameter parentheses).",
  "   - Use `readonly T[]` / `ReadonlyArray<T>` / `Readonly<...>` whenever mutating inputs is forbidden or tests pass `Object.freeze(...)`.",
  "   - When requiring a specific helper pattern (e.g. `assertNever(value: never): never`), include its exported scaffold in `starterCode` and explain how to use it.",
  "2. Strict TypeScript: both starterCode and referenceSolution compile under strict: true and noUncheckedIndexedAccess: true.",
  "   - `starterCode` and `referenceSolution` MUST export the exact same `entryExport` name and matching parameter signature.",
  "   - Handle indexed lookups (arr[i], record[key]) safely for undefined.",
  "   - ZERO `any`, ZERO `@ts-ignore` / `@ts-expect-error` / `@ts-nocheck`.",
  "   - ZERO `eval`, `Function`, `Reflect`, `globalThis`, `global`, `window`, `self`, `module`, or dynamic imports.",
  "   - For `ts_basics` and `algorithm`: ZERO imports allowed (pure TypeScript only).",
  "   - For `node_engineering`: only safe Node built-ins (`node:path`, `node:crypto`, `node:events`, `node:stream`, `node:stream/promises`, `node:buffer`, `node:util`, `node:url`, `node:assert`, `node:assert/strict`, `node:fs`, `node:fs/promises`, `node:readline`, `node:os`, `node:http`).",
  "3. starterCode MUST NOT already pass all testCases.",
  "4. testCases MUST contain 4 to 6 cases: >= 1 visible (`hidden: false` with `explanation`) and >= 1 hidden (`hidden: true` covering edge/boundary cases).",
  "   - Whenever standard deep equality of arguments and return value suffices in `function_cases`, prefer `{ id, name, args, expected, hidden?, explanation? }` over `evalCode` to avoid syntax errors.",
  "   - If `evalCode` IS used: it MUST ONLY be valid plain JavaScript (NO TypeScript types or import/export), invoked as `async (sol, assert) => { ... }`. Always `await` async assertions (`await assert.rejects(...)`). Prefer `assert.throws(..., Error)` or `await assert.rejects(..., Error)` over brittle message regexes unless exact wording is explicitly required in `promptMarkdown`.",
  "   - Use `node_script` only when the task specifically tests CLI stdin/stdout or filesystem script behavior (`stdin` + `expectedStdout` or JSON `expected`)."
].join("\n");

/** 按性价比优先级解析出题模型：显式入参 > 用户持久设置 > 在线 Flash(DeepSeek 优先) > 本地 Flash 默认 > DEFAULT_MAGPIE_MODEL */
export async function resolveGenerationModel(
  root: string,
  requestedModel: string | undefined,
  settings: PracticeSettings
): Promise<string> {
  const explicit = requestedModel?.trim() || "";
  if (explicit) return explicit;

  const saved = settings.generationModel.trim();
  if (saved) return saved;

  try {
    const catalog = await fetchGatewayModels(root);
    if (catalog.ok && catalog.models.length > 0) {
      const flashModels = catalog.models.filter((m) => isFlashTierModel(m));
      const picked = flashModels.find((m) => m.id.toLowerCase().includes("deepseek")) ?? flashModels[0];
      if (picked) return picked.id;
    }
  } catch {
    // 网关离线或探测超时时安全退回本地 Flash 默认配置
  }

  const gwCfg = getAiGatewayConfig(root);
  const candidate = gwCfg.defaultTextModel?.trim() || "";
  // 禁止在未显式指定时静默回落到 glm-5.4 / opus / pro 等高价模型
  if (candidate && isFlashTierModel({ id: candidate, displayName: candidate })) {
    return candidate;
  }
  return DEFAULT_MAGPIE_MODEL;
}

function clipText(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  const trimmed = String(text || "").trim();
  if (!trimmed || trimmed.length <= maxChars) return trimmed;
  const suffix = "\n...(truncated)";
  if (maxChars <= suffix.length + 10) return trimmed.slice(0, maxChars);
  return `${trimmed.slice(0, maxChars - suffix.length).trimEnd()}${suffix}`;
}

async function readVaultSourceBody(root: string, id: string): Promise<{ title: string; body: string }> {
  const detail = await getVaultFileDetail(root, id);
  const title = (detail.asset.title || id).trim();
  const companion = detail.companionMarkdown?.trim() || "";
  let textBody = detail.inlineContent?.trim() || "";

  if (!textBody && detail.chunks.length > 0) {
    const parts: string[] = [];
    let accChars = 0;
    for (const chunk of detail.chunks) {
      try {
        const piece = readFileChunk(root, id, chunk.chunkIndex).rawText.trim();
        if (!piece) continue;
        parts.push(piece);
        accChars += piece.length + 2;
        if (accChars >= MAX_PER_DOC_CHARS) break;
      } catch {
        // 单个分片读取异常时不阻断其余片段拼接
      }
    }
    textBody = parts.join("\n\n");
  }
  if (!textBody) textBody = detail.preview?.text?.trim() || "";

  const body = [companion ? `[Companion Note]\n${companion}` : "", textBody ? `[Document Content]\n${textBody}` : ""]
    .filter(Boolean)
    .join("\n\n")
    .trim();
  return { title, body };
}

/** 采集并按字符预算裁剪已选 Vault 文档与四层笔记正文摘要，同时收集有效引用与跳过告警 */
export async function collectSourceDigest(
  root: string,
  sourceRefs: NonNullable<GeneratePracticePayload["sourceRefs"]>,
  hasTopicFallback: boolean
): Promise<SourceDigestResult> {
  const warnings: string[] = [];
  const resolvedRefs: PracticeSourceRef[] = [];
  const sections: string[] = [];
  let totalChars = 0;

  // 按 kind:id 前置去重，防止同一篇文档/笔记重复占用字符预算
  const dedupedRefs: typeof sourceRefs = [];
  const seenKeys = new Set<string>();
  for (const ref of sourceRefs) {
    const key = `${ref.kind}:${ref.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    dedupedRefs.push(ref);
    if (dedupedRefs.length >= 5) break;
  }

  const appendBudgetedSection = (
    kind: PracticeSourceRef["kind"],
    id: string,
    title: string,
    body: string,
    remaining: number
  ): boolean => {
    const header = `### [${kind}] ${title}`;
    const bodyBudget = Math.min(MAX_PER_DOC_CHARS, remaining - header.length - 2);
    if (bodyBudget <= 40) {
      warnings.push("Token/char budget reached; remaining sources omitted.");
      return false;
    }
    const clipped = clipText(body, bodyBudget);
    resolvedRefs.push({ kind, id, title });
    const section = `${header}\n${clipped}`;
    sections.push(section);
    totalChars += section.length + 2;
    return true;
  };

  for (const ref of dedupedRefs) {
    const remaining = MAX_TOTAL_DIGEST_CHARS - totalChars;
    if (remaining <= 80) {
      warnings.push("Token/char budget reached; remaining sources omitted.");
      break;
    }

    if (ref.kind === "vault") {
      try {
        const { title: fetchedTitle, body } = await readVaultSourceBody(root, ref.id);
        const title = (ref.title?.trim() || fetchedTitle || ref.id).slice(0, 200);
        if (!body) {
          warnings.push(`文档「${title}」(${ref.id}) 无可用文本内容，已跳过。`);
          continue;
        }
        if (!appendBudgetedSection("vault", ref.id, title, body, remaining)) break;
      } catch (err) {
        warnings.push(`读取文档 (${ref.id}) 失败，已跳过：${err instanceof Error ? err.message : String(err)}`);
      }
      continue;
    }

    try {
      const note = getNote(root, ref.id);
      const noteId = (note.meta.id || ref.id).slice(0, 200);
      if (resolvedRefs.some((r) => r.kind === "note" && r.id === noteId)) continue;
      const title = (note.meta.title?.trim() || ref.title?.trim() || note.meta.id || ref.id).slice(0, 200);
      const summary = note.meta.summary?.trim() || "";
      const content = note.content?.trim() || "";
      const combined = [summary ? `Summary: ${summary}` : "", content].filter(Boolean).join("\n\n").trim();
      if (!combined) {
        warnings.push(`笔记「${title}」(${noteId}) 内容为空，已跳过。`);
        continue;
      }
      if (!appendBudgetedSection("note", noteId, title, combined, remaining)) break;
    } catch (err) {
      warnings.push(`读取笔记 (${ref.id}) 失败，已跳过：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (dedupedRefs.length > 0 && sections.length === 0 && !hasTopicFallback) {
    throw new Error("所选知识文档均缺失或无可用文本内容，且未指定练习主题，无法生成练习题。");
  }

  return { digestText: sections.join("\n\n"), resolvedRefs, warnings };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function hasProblemMarker(obj: Record<string, unknown>, includeStarter = false): boolean {
  return (
    Object.hasOwn(obj, "title") ||
    Object.hasOwn(obj, "referenceSolution") ||
    (includeStarter && Object.hasOwn(obj, "starterCode"))
  );
}

function scanBalancedJsonObject(text: string): Record<string, unknown> | null {
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  let fallback: Record<string, unknown> | null = null;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    // 仅在进入 `{...}` 后切换字符串模式，防止前导散文中的未配对引号屏蔽后续合法 JSON 对象
    if (ch === '"' && depth > 0) {
      inString = true;
    } else if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        const candidateSlice = text.slice(start, i + 1);
        start = -1;
        try {
          const parsed: unknown = JSON.parse(candidateSlice);
          if (isPlainRecord(parsed)) {
            if (hasProblemMarker(parsed)) return parsed;
            fallback ??= parsed;
          }
        } catch {
          // 跳过前导散文中的非 JSON 花括号片段，继续扫描后续完整对象
        }
      }
    }
  }
  return fallback;
}

/** 剥离 `<think>` 推理块并容错提取单个 JSON 对象（优先命中带题目特征字段的平衡对象或代码块围栏，避免前导 `{}` 截胡） */
export function extractPracticeJsonObject(rawText: string): unknown {
  const cleaned = String(rawText || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  if (!cleaned) throw new Error("Model returned empty content without JSON.");

  try {
    const direct: unknown = JSON.parse(cleaned);
    if (isPlainRecord(direct)) return direct;
  } catch {
    // 非纯 JSON 响应时转入全文本字符串感知平衡扫描
  }

  const balanced = scanBalancedJsonObject(cleaned);
  if (balanced && hasProblemMarker(balanced, true)) return balanced;

  // 若全文本扫描仅命中无题目特征字段的 `{}` 片段且存在代码块围栏，先从围栏中寻找题面 JSON 再退回无标记片段
  let fenceFallback: Record<string, unknown> | null = null;
  if (!balanced || /```/.test(cleaned)) {
    for (const match of cleaned.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)) {
      const inner = match[1]?.trim() ?? "";
      if (!inner) continue;
      let candidate: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = JSON.parse(inner);
        if (isPlainRecord(parsed)) candidate = parsed;
      } catch {
        candidate = scanBalancedJsonObject(inner);
      }
      if (candidate) {
        if (hasProblemMarker(candidate, true)) return candidate;
        fenceFallback ??= candidate;
      }
    }
  }
  if (balanced) return balanced;
  if (fenceFallback) return fenceFallback;

  throw new Error("Unable to extract a valid JSON object from model output.");
}

function formatJudgeFailure(targetLabel: string, res: PracticeJudgeResult): string {
  const lines = [
    `${targetLabel} failed real judgePracticeCode verification (status=${res.status}, passed=${res.passedCount}/${res.totalCount}).`
  ];
  if (res.errorMessage) lines.push(`Error summary: ${res.errorMessage}`);
  if (res.diagnostics.length > 0) {
    lines.push("Diagnostics:");
    for (const d of res.diagnostics.slice(0, 15)) {
      lines.push(`- [${d.line}:${d.column}] ${d.code} ${d.message}`);
    }
  }
  const failedCases = res.caseResults.filter((c) => !c.passed);
  if (failedCases.length > 0) {
    lines.push("Failed testCases:");
    for (const c of failedCases.slice(0, 8)) {
      const parts = [`- ${c.caseId} (${c.name}):`];
      if (c.errorMessage) parts.push(`error=${c.errorMessage}`);
      if (c.actual !== undefined) parts.push(`actual=${String(c.actual)}`);
      if (c.expected !== undefined) parts.push(`expected=${String(c.expected)}`);
      lines.push(parts.join(" "));
    }
  }
  return lines.join("\n");
}

/** 校验 AI 候选题目 JSON、严格 TS 编译与沙箱全量测试通过性，并拦截编译失败、超时或已通过测试的 starterCode */
export async function verifyPracticeCandidate(
  root: string,
  rawContent: string,
  resolvedRefs: PracticeSourceRef[],
  constraints: VerifyConstraints
): Promise<CandidateVerifyOutcome> {
  let rawObj: unknown;
  try {
    rawObj = extractPracticeJsonObject(rawContent);
  } catch (err) {
    return { ok: false, feedback: `JSON extraction error: ${err instanceof Error ? err.message : String(err)}` };
  }

  const parsedRes = AiGeneratedPracticeProblemSchema.safeParse(rawObj);
  if (!parsedRes.success) {
    const issues = parsedRes.error.issues
      .slice(0, 12)
      .map((i) => `- ${i.path.length > 0 ? i.path.join(".") : "(root)"}: ${i.message}`)
      .join("\n");
    return { ok: false, feedback: `Zod schema validation failed for AiGeneratedPracticeProblemSchema:\n${issues}` };
  }

  const parsed = parsedRes.data;
  if (constraints.judgeMode && parsed.judgeMode !== constraints.judgeMode) {
    return {
      ok: false,
      feedback: `Constraint mismatch: judgeMode must be "${constraints.judgeMode}", got "${parsed.judgeMode}".`
    };
  }
  const hasVisibleCase = parsed.testCases.some((tc) => !tc.hidden);
  const hasHiddenCase = parsed.testCases.some((tc) => tc.hidden === true);
  if (!hasVisibleCase || !hasHiddenCase) {
    return {
      ok: false,
      feedback: "testCases must include at least 1 visible case (hidden: false) and 1 hidden case (hidden: true)."
    };
  }

  const normalized: AiGeneratedPracticeProblem = {
    ...parsed,
    category: constraints.category ?? parsed.category,
    difficulty: constraints.difficulty ?? parsed.difficulty,
    forbidAny: true
  };
  const tempProblem: PracticeProblem = {
    id: "ai-verify-candidate",
    title: normalized.title,
    category: normalized.category,
    difficulty: normalized.difficulty,
    judgeMode: normalized.judgeMode,
    sourceType: "ai_generated",
    sourceRefs: resolvedRefs,
    summary: normalized.summary,
    promptMarkdown: normalized.promptMarkdown,
    hints: normalized.hints,
    tags: normalized.tags,
    starterCode: normalized.starterCode,
    ...(normalized.entryExport ? { entryExport: normalized.entryExport } : {}),
    forbidAny: true,
    ...(normalized.timeoutMs !== undefined ? { timeoutMs: normalized.timeoutMs } : {}),
    testCases: normalized.testCases,
    referenceSolution: normalized.referenceSolution,
    solutionNotes: normalized.solutionNotes,
    createdAt: "",
    updatedAt: ""
  };

  if (normalized.judgeMode === "function_cases" && normalized.entryExport) {
    const parityErr = checkStarterExportParity(
      normalized.starterCode,
      normalized.referenceSolution,
      normalized.entryExport
    );
    if (parityErr) {
      return { ok: false, feedback: parityErr };
    }
  }

  const refJudge = await judgePracticeCode(root, { problem: tempProblem, code: normalized.referenceSolution, strictTypeCheck: true });
  if (!refJudge.passed) {
    return { ok: false, feedback: formatJudgeFailure("referenceSolution", refJudge) };
  }

  const starterJudge = await judgePracticeCode(root, { problem: tempProblem, code: normalized.starterCode, strictTypeCheck: true });
  if (starterJudge.status === "compile_error" || starterJudge.status === "timeout") {
    return { ok: false, feedback: formatJudgeFailure("starterCode", starterJudge) };
  }
  const missingStarterExport = starterJudge.caseResults.some((c) => c.errorMessage?.includes("未找到导出函数"));
  if (missingStarterExport) {
    return {
      ok: false,
      feedback: `starterCode failed runtime export check for "${normalized.entryExport ?? ""}": make sure starterCode exports that function cleanly and throws Error("Not implemented").`
    };
  }
  if (starterJudge.passed) {
    return {
      ok: false,
      feedback:
        "starterCode must NOT already pass all testCases without user implementation. Keep starterCode strictly typed and exported, but throw new Error(\"Not implemented\") or return an incomplete placeholder."
    };
  }

  return { ok: true, problem: normalized };
}

/** 生成符合 `PRACTICE_ID_RE` 且不与已有题库冲突的 AI 题目 ID */
export function buildUniquePracticeId(slugHint: string | undefined, title: string, existingIds: Set<string>): string {
  const rawBase = (slugHint || title || "problem").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const slug = (rawBase || "problem").slice(0, 56).replace(/-+$/g, "") || "problem";
  const baseId = `ai-${slug}-${crypto.randomBytes(2).toString("hex")}`.slice(0, 72);
  let candidate = baseId;
  let suffix = 2;
  while (existingIds.has(candidate)) {
    const tag = `-${suffix}`;
    candidate = `${baseId.slice(0, 72 - tag.length).replace(/-+$/g, "")}${tag}`;
    suffix += 1;
  }
  existingIds.add(candidate);
  return candidate;
}

export function buildGenerationUserPrompt(params: {
  idx: number;
  count: number;
  focusTopic: string;
  topicPrompt: string;
  category?: PracticeCategory;
  difficulty: PracticeDifficulty;
  judgeMode?: PracticeJudgeMode;
  digestText: string;
  usedTitles: string[];
}): string {
  const parts = [
    `Generate practice problem ${params.idx + 1} of ${params.count}.`,
    `Required difficulty: "${params.difficulty}".`,
    params.category
      ? `Required category: "${params.category}".`
      : 'Category: infer the best fit among "ts_basics", "node_engineering", or "algorithm" from the materials.',
    params.judgeMode
      ? `Required judgeMode: "${params.judgeMode}".`
      : 'JudgeMode: use "function_cases" unless the problem specifically tests CLI stdin/stdout/fs script execution ("node_script").'
  ];
  if (params.focusTopic) parts.push(`Focus topic: ${params.focusTopic}`);
  if (params.topicPrompt) parts.push(`Additional instructions: ${params.topicPrompt}`);
  if (params.usedTitles.length > 0) {
    parts.push(`Do NOT repeat or closely duplicate these already-generated titles: ${params.usedTitles.join(" | ")}`);
  }
  if (params.digestText) parts.push("", "Source materials:", params.digestText);
  return parts.join("\n");
}

export function buildRepairMessages(
  baseMessages: GatewayChatMessage[],
  prevOutput: string,
  feedback: string
): GatewayChatMessage[] {
  const clippedPrev =
    prevOutput.length > MAX_PREV_OUTPUT_CHARS ? `${prevOutput.slice(0, MAX_PREV_OUTPUT_CHARS)}\n...(truncated)` : prevOutput;
  return [
    ...baseMessages,
    { role: "assistant", content: clippedPrev },
    {
      role: "user",
      content: [
        "Your previous JSON failed verification. Fix the issues below and return ONLY one corrected JSON object conforming to AiGeneratedPracticeProblemSchema:",
        "",
        feedback
      ].join("\n")
    }
  ];
}
