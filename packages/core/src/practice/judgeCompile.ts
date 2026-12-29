/**
 * 「古法编程」(`practice`) Gate 1 编译与静态安全沙箱校验器：
 * - 纯 `node:*` + `typescript` 实现，零 `@myvibe/core` 运行时与数据库依赖
 * - 构造全内存虚拟 `CompilerHost`（仅从 `tsLibDir` 读取 `lib.*.d.ts`）并注入安全 Node 模块环境声明
 * - 强制执行 `forbidAny`、`@ts-*` 指令注释扫描与静态 AST 导入/逃逸沙箱拦截
 */
import fs from "node:fs";
import path from "node:path";
import type * as tsTypes from "typescript";
import type { PracticeDiagnostic, PracticeProblem } from "../schemas/practice.js";
import { getTsLibDir, getTypeScript } from "./tsLoader.js";

const SOLUTION_VIRTUAL_PATH = "/solution.ts";
const NODE_ENV_VIRTUAL_PATH = "/practice-node-env.d.ts";
const TS_DIRECTIVE_RE = /@ts-(?:ignore|expect-error|nocheck)\b/i;

const SAFE_NODE_MODULES = new Set([
  "path", "crypto", "events", "stream", "stream/promises", "buffer", "util", "url",
  "assert", "assert/strict", "fs", "fs/promises", "readline", "os", "http"
]);

const FORBIDDEN_SANDBOX_PROPS = new Set([
  "getBuiltinModule", "binding", "_linkedBinding", "dlopen", "mainModule", "createRequire",
  "getOwnPropertyDescriptor", "getOwnPropertyDescriptors"
]);
const FORBIDDEN_GLOBAL_IDS = new Set(["eval", "Function", "Reflect", "createRequire"]);
const FORBIDDEN_GLOBAL_ALIASES = new Set(["globalThis", "global", "window", "self", "module"]);
const SENSITIVE_GLOBAL_NAMES = new Set([
  "process", "globalThis", "global", "window", "self", "Reflect", "module", "Function"
]);
let cachedConstructorSafeBinops: Set<tsTypes.SyntaxKind> | null = null;
function getConstructorSafeBinops(ts: typeof tsTypes): Set<tsTypes.SyntaxKind> {
  if (cachedConstructorSafeBinops === null) {
    cachedConstructorSafeBinops = new Set([
      ts.SyntaxKind.EqualsEqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsEqualsToken,
      ts.SyntaxKind.EqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsToken
    ]);
  }
  return cachedConstructorSafeBinops;
}

// 为 node_engineering 题型生成裸模块名与 node:* 前缀的完整映射声明（含 assert 与 assert/strict）
const BARE_NODE_ALIASES = [...SAFE_NODE_MODULES]
  .map((m) => `declare module "${m}" { export * from "node:${m}"; export { default } from "node:${m}"; }`)
  .join("\n");

const PRACTICE_NODE_ENV_DTS = [
  `interface Buffer extends Uint8Array { toString(enc?: string, start?: number, end?: number): string; equals(other: Uint8Array): boolean; }`,
  `interface BufferConstructor { new (size: number): Buffer; from(d: string | ArrayLike<number> | ArrayBufferLike | Uint8Array, enc?: string): Buffer; alloc(n: number, fill?: string | number | Uint8Array): Buffer; allocUnsafe(n: number): Buffer; concat(list: ReadonlyArray<Uint8Array>, len?: number): Buffer; isBuffer(o: unknown): o is Buffer; byteLength(s: string | ArrayBufferView | ArrayBufferLike, enc?: string): number; }`,
  `declare const Buffer: BufferConstructor;`,
  `declare const process: { argv: string[]; env: Record<string, string | undefined>; platform: string; version: string; pid: number; cwd(): string; exit(code?: number): never; nextTick(cb: (...args: unknown[]) => void, ...args: unknown[]): void; hrtime: { bigint(): bigint; (t?: [number, number]): [number, number] }; stdin: AsyncIterable<Buffer | string> & { on(e: string, l: (...a: unknown[]) => void): unknown; once(e: string, l: (...a: unknown[]) => void): unknown; setEncoding(enc: string): unknown; read(size?: number): Buffer | string | null }; stdout: { write(c: string | Uint8Array): boolean }; stderr: { write(c: string | Uint8Array): boolean }; };`,
  `declare module "node:path" { export interface ParsedPath { root: string; dir: string; base: string; ext: string; name: string; } export function join(...p: string[]): string; export function resolve(...p: string[]): string; export function dirname(p: string): string; export function basename(p: string, s?: string): string; export function extname(p: string): string; export function relative(a: string, b: string): string; export function normalize(p: string): string; export function isAbsolute(p: string): boolean; export function parse(p: string): ParsedPath; export function format(o: Partial<ParsedPath>): string; export const sep: "/" | "\\\\"; export const delimiter: ":" | ";"; const d: { join: typeof join; resolve: typeof resolve; dirname: typeof dirname; basename: typeof basename; extname: typeof extname; relative: typeof relative; normalize: typeof normalize; isAbsolute: typeof isAbsolute; parse: typeof parse; format: typeof format; sep: "/" | "\\\\"; delimiter: ":" | ";" }; export default d; }`,
  `declare module "node:crypto" { export interface Hash { update(d: string | Uint8Array): Hash; digest(): Buffer; digest(e: "hex" | "base64" | "base64url"): string; } export function createHash(a: string): Hash; export function createHmac(a: string, k: string | Uint8Array): Hash; export function randomBytes(n: number): Buffer; export function randomUUID(): string; export function randomInt(min: number, max?: number): number; export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean; const d: { createHash: typeof createHash; createHmac: typeof createHmac; randomBytes: typeof randomBytes; randomUUID: typeof randomUUID; randomInt: typeof randomInt; timingSafeEqual: typeof timingSafeEqual }; export default d; }`,
  `declare module "node:events" { export class EventEmitter { on(e: string | symbol, l: (...a: unknown[]) => void): this; once(e: string | symbol, l: (...a: unknown[]) => void): this; off(e: string | symbol, l: (...a: unknown[]) => void): this; emit(e: string | symbol, ...a: unknown[]): boolean; removeListener(e: string | symbol, l: (...a: unknown[]) => void): this; removeAllListeners(e?: string | symbol): this; listenerCount(e: string | symbol): number; } export function once(emitter: EventEmitter, eventName: string | symbol): Promise<unknown[]>; export default EventEmitter; }`,
  `declare module "node:stream" { import { EventEmitter } from "node:events"; export class Stream extends EventEmitter {} export class Readable extends Stream implements AsyncIterable<Buffer | string> { static from(it: Iterable<unknown> | AsyncIterable<unknown>): Readable; read(n?: number): Buffer | string | null; push(chunk: unknown): boolean; pipe<T extends Writable>(dest: T): T; destroy(err?: Error): this; [Symbol.asyncIterator](): AsyncIterableIterator<Buffer | string>; } export class Writable extends Stream { write(c: string | Uint8Array, cb?: (e?: Error | null) => void): boolean; end(cb?: () => void): this; end(c: string | Uint8Array, cb?: () => void): this; destroy(err?: Error): this; } export class Duplex extends Readable { write(c: string | Uint8Array, cb?: (e?: Error | null) => void): boolean; end(cb?: () => void): this; } export class Transform extends Duplex {} export class PassThrough extends Transform {} export function pipeline(...s: unknown[]): void; export function finished(s: unknown, cb: (e?: Error | null) => void): () => void; const d: { Stream: typeof Stream; Readable: typeof Readable; Writable: typeof Writable; Duplex: typeof Duplex; Transform: typeof Transform; PassThrough: typeof PassThrough; pipeline: typeof pipeline; finished: typeof finished }; export default d; }`,
  `declare module "node:stream/promises" { export function pipeline(...s: unknown[]): Promise<void>; export function finished(s: unknown): Promise<void>; const d: { pipeline: typeof pipeline; finished: typeof finished }; export default d; }`,
  `declare module "node:buffer" { const _Buffer: BufferConstructor; export { _Buffer as Buffer }; export const kMaxLength: number; const d: { Buffer: BufferConstructor; kMaxLength: number }; export default d; }`,
  `declare module "node:util" { export function promisify<TArgs extends unknown[], TRes>(fn: (...args: [...TArgs, (err: unknown, res: TRes) => void]) => void): (...args: TArgs) => Promise<TRes>; export function inspect(v: unknown, opts?: Record<string, unknown>): string; export function isDeepStrictEqual(a: unknown, b: unknown): boolean; export function format(f?: unknown, ...p: unknown[]): string; const d: { promisify: typeof promisify; inspect: typeof inspect; isDeepStrictEqual: typeof isDeepStrictEqual; format: typeof format }; export default d; }`,
  `declare module "node:url" { export const URL: typeof globalThis.URL; export const URLSearchParams: typeof globalThis.URLSearchParams; export function fileURLToPath(u: string | globalThis.URL): string; export function pathToFileURL(p: string): globalThis.URL; const d: { URL: typeof URL; URLSearchParams: typeof URLSearchParams; fileURLToPath: typeof fileURLToPath; pathToFileURL: typeof pathToFileURL }; export default d; }`,
  `declare module "node:assert/strict" { export class AssertionError extends Error {} export function ok(v: unknown, m?: string | Error): asserts v; export function equal<T>(a: unknown, e: T, m?: string | Error): asserts a is T; export function notEqual(a: unknown, e: unknown, m?: string | Error): void; export function strictEqual<T>(a: unknown, e: T, m?: string | Error): asserts a is T; export function deepEqual<T>(a: unknown, e: T, m?: string | Error): asserts a is T; export function deepStrictEqual<T>(a: unknown, e: T, m?: string | Error): asserts a is T; export function throws(fn: () => unknown, err?: unknown, m?: string | Error): void; export function rejects(b: (() => Promise<unknown>) | Promise<unknown>, err?: unknown, m?: string | Error): Promise<void>; export function fail(m?: string | Error): never; const d: typeof ok & { AssertionError: typeof AssertionError; ok: typeof ok; equal: typeof equal; notEqual: typeof notEqual; strictEqual: typeof strictEqual; deepEqual: typeof deepEqual; deepStrictEqual: typeof deepStrictEqual; throws: typeof throws; rejects: typeof rejects; fail: typeof fail }; export default d; }`,
  `declare module "node:assert" { export * from "node:assert/strict"; export { default } from "node:assert/strict"; }`,
  `declare module "node:fs" { import * as _fsPromises from "node:fs/promises"; export interface Stats { isFile(): boolean; isDirectory(): boolean; size: number; mtimeMs: number; } export interface Dirent { name: string; isFile(): boolean; isDirectory(): boolean; } export function existsSync(p: string | URL): boolean; export function readFileSync(p: string | URL | number, e: string): string; export function readFileSync(p: string | URL | number): Buffer; export function writeFileSync(p: string | URL | number, d: string | Uint8Array, o?: string | { encoding?: string }): void; export function mkdirSync(p: string | URL, o?: { recursive?: boolean }): string | undefined; export function rmSync(p: string | URL, o?: { recursive?: boolean; force?: boolean }): void; export function readdirSync(p: string | URL): string[]; export function statSync(p: string | URL): Stats; export { _fsPromises as promises }; const d: { existsSync: typeof existsSync; readFileSync: typeof readFileSync; writeFileSync: typeof writeFileSync; mkdirSync: typeof mkdirSync; rmSync: typeof rmSync; readdirSync: typeof readdirSync; statSync: typeof statSync; promises: typeof _fsPromises }; export default d; }`,
  `declare module "node:fs/promises" { export function readFile(p: string | URL, e: string): Promise<string>; export function readFile(p: string | URL): Promise<Buffer>; export function writeFile(p: string | URL, d: string | Uint8Array, o?: string | { encoding?: string }): Promise<void>; export function mkdir(p: string | URL, o?: { recursive?: boolean }): Promise<string | undefined>; export function rm(p: string | URL, o?: { recursive?: boolean; force?: boolean }): Promise<void>; export function readdir(p: string | URL): Promise<string[]>; export function stat(p: string | URL): Promise<{ isFile(): boolean; isDirectory(): boolean; size: number }>; const d: { readFile: typeof readFile; writeFile: typeof writeFile; mkdir: typeof mkdir; rm: typeof rm; readdir: typeof readdir; stat: typeof stat }; export default d; }`,
  `declare module "node:readline" { import { EventEmitter } from "node:events"; export interface Interface extends EventEmitter, AsyncIterable<string> { close(): void; question(q: string, cb: (a: string) => void): void; } export function createInterface(o: { input: unknown; output?: unknown; crlfDelay?: number }): Interface; const d: { createInterface: typeof createInterface }; export default d; }`,
  `declare module "node:os" { export const EOL: string; export function tmpdir(): string; export function homedir(): string; export function platform(): string; export function arch(): string; export function cpus(): Array<{ model: string; speed: number }>; const d: { EOL: string; tmpdir: typeof tmpdir; homedir: typeof homedir; platform: typeof platform; arch: typeof arch; cpus: typeof cpus }; export default d; }`,
  `declare module "node:http" { import { EventEmitter } from "node:events"; import { Readable, Writable } from "node:stream"; export class IncomingMessage extends Readable { method?: string; url?: string; headers: Record<string, string | string[] | undefined>; statusCode?: number; } export class ServerResponse extends Writable { statusCode: number; setHeader(n: string, v: string | string[]): this; } export class Server extends EventEmitter { listen(p?: number, cb?: () => void): this; close(cb?: (e?: Error) => void): this; } export function createServer(l?: (req: IncomingMessage, res: ServerResponse) => void): Server; const d: { createServer: typeof createServer; Server: typeof Server; IncomingMessage: typeof IncomingMessage; ServerResponse: typeof ServerResponse }; export default d; }`,
  BARE_NODE_ALIASES
].join("\n");

/** Gate 1 编译与静态分析输出 */
export interface Gate1Result {
  diagnostics: PracticeDiagnostic[];
  forbidAnyViolations: PracticeDiagnostic[];
  emitToDisk: (mjsPath: string) => boolean;
}

const normSlash = (f: string): string => f.replace(/\\/g, "/");

function spanDiag(
  sf: tsTypes.SourceFile, startPos: number, endPos: number, code: number, message: string, source: PracticeDiagnostic["source"]
): PracticeDiagnostic {
  const s = sf.getLineAndCharacterOfPosition(startPos);
  const e = sf.getLineAndCharacterOfPosition(Math.max(startPos, endPos));
  return { line: s.line + 1, column: s.character + 1, endLine: e.line + 1, endColumn: e.character + 1, code, severity: "error", message, source };
}

export function createVirtualCompilerHost(
  options: tsTypes.CompilerOptions, virtualFiles: Map<string, string>, onEmitJs: (data: string) => void
): tsTypes.CompilerHost {
  const ts = getTypeScript();
  const tsLibDir = getTsLibDir();
  const host = ts.createCompilerHost(options);
  const normLibDir = `${normSlash(tsLibDir).toLowerCase()}/`;
  const isLib = (f: string): boolean => {
    const l = normSlash(f).toLowerCase();
    return l.startsWith(normLibDir) && path.posix.basename(l).startsWith("lib.") && l.endsWith(".d.ts");
  };
  const readVirtualOrLib = (f: string): string | undefined => {
    const v = virtualFiles.get(normSlash(f));
    if (v !== undefined) return v;
    return isLib(f) && fs.existsSync(f) ? fs.readFileSync(f, "utf8") : undefined;
  };
  host.getCurrentDirectory = () => "/";
  host.getDefaultLibLocation = () => tsLibDir;
  host.getDefaultLibFileName = (opts) => path.join(tsLibDir, ts.getDefaultLibFileName(opts));
  host.fileExists = (f) => virtualFiles.has(normSlash(f)) || (isLib(f) && fs.existsSync(f));
  host.readFile = readVirtualOrLib;
  host.directoryExists = (d) => normSlash(d).toLowerCase() === "/" || normSlash(d).toLowerCase() === normSlash(tsLibDir).toLowerCase();
  host.getDirectories = () => [];
  host.realpath = (p) => p;
  host.getSourceFile = (f, lang) => {
    const text = readVirtualOrLib(f);
    return text === undefined ? undefined : ts.createSourceFile(normSlash(f), text, lang, true);
  };
  host.writeFile = (f, data) => { if (normSlash(f).endsWith(".js")) onEmitJs(data); };
  return host;
}

function isWrapperExpr(node: tsTypes.Node): node is
  | tsTypes.ParenthesizedExpression
  | tsTypes.AsExpression
  | tsTypes.SatisfiesExpression
  | tsTypes.TypeAssertion
  | tsTypes.NonNullExpression {
  const ts = getTypeScript();
  return (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node)
  );
}

/** 剥离括号、类型断言、satisfies 与非空断言包裹节点，防止沙箱检测被类型语法绕过 */
function unwrapExpr(expr: tsTypes.Expression): tsTypes.Expression {
  let cur = expr;
  while (isWrapperExpr(cur)) {
    cur = cur.expression;
  }
  return cur;
}

/** 进一步剥离逗号表达式 `(0, fn)` 的左侧丢弃项，还原真实被调用目标 */
function unwrapCallee(expr: tsTypes.Expression): tsTypes.Expression {
  const ts = getTypeScript();
  let cur = unwrapExpr(expr);
  while (ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.CommaToken) {
    cur = unwrapExpr(cur.right);
  }
  return cur;
}

function getStaticString(expr: tsTypes.Expression): string | null {
  const ts = getTypeScript();
  const inner = unwrapExpr(expr);
  if (ts.isStringLiteralLike(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) return inner.text;
  if (ts.isTemplateExpression(inner)) {
    let text = inner.head.text;
    for (const span of inner.templateSpans) {
      const part = getStaticString(span.expression);
      if (part === null) return null;
      text += part + span.literal.text;
    }
    return text;
  }
  if (ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = getStaticString(inner.left);
    const right = getStaticString(inner.right);
    return left !== null && right !== null ? left + right : null;
  }
  return null;
}

/** 仅允许读取 `.constructor.name` 或用 `===`/`!==` 判等，拦截 `(() => {}).constructor(...)` 与别名赋值 */
function isSafeConstructorInspect(propNode: tsTypes.PropertyAccessExpression, base: tsTypes.Expression): boolean {
  const ts = getTypeScript();
  if (ts.isArrowFunction(base) || ts.isFunctionExpression(base)) return false;
  let cur: tsTypes.Node = propNode;
  while (cur.parent && isWrapperExpr(cur.parent)) {
    cur = cur.parent;
  }
  const parent = cur.parent;
  if (!parent) return false;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === cur && parent.name.text === "name") {
    return true;
  }
  return ts.isBinaryExpression(parent) && getConstructorSafeBinops(ts).has(parent.operatorToken.kind);
}

function isInsideTypeNode(node: tsTypes.Node): boolean {
  const ts = getTypeScript();
  let cur: tsTypes.Node | undefined = node.parent;
  while (cur) {
    if (ts.isTypeNode(cur)) return true;
    if (ts.isStatement(cur) || ts.isBlock(cur)) return false;
    cur = cur.parent;
  }
  return false;
}

/** 判断标识符是否为运行时求值引用（跳过声明名、纯类型注释与普通对象属性名） */
function isRuntimeIdentifierReference(id: tsTypes.Identifier): boolean {
  const ts = getTypeScript();
  if (isInsideTypeNode(id)) return false;
  const p = id.parent;
  if (!p) return true;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if (ts.isQualifiedName(p) && p.right === id) return false;
  if (ts.isPropertyAssignment(p) && p.name === id) return false;
  if (ts.isBindingElement(p) && (p.name === id || p.propertyName === id)) return false;
  if ((ts.isPropertySignature(p) || ts.isMethodSignature(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isParameter(p) || ts.isVariableDeclaration(p)) && p.name === id) {
    return false;
  }
  if ((ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p) || ts.isTypeParameterDeclaration(p) || ts.isEnumMember(p)) && p.name === id) {
    return false;
  }
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isLabeledStatement(p) || ts.isBreakStatement(p) || ts.isContinueStatement(p)) {
    return false;
  }
  if (id.text === "Function" && ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && p.right === id) {
    return false;
  }
  return true;
}

/** 收集指向 `process` / `globalThis` 等敏感全局对象的简单变量别名，阻止通过中间变量索引逃逸 */
function collectSensitiveAliases(sf: tsTypes.SourceFile): Set<string> {
  const ts = getTypeScript();
  const aliases = new Set<string>();
  const isSensitiveBase = (expr: tsTypes.Expression): boolean => {
    const u = unwrapCallee(expr);
    if (ts.isIdentifier(u)) return SENSITIVE_GLOBAL_NAMES.has(u.text) || aliases.has(u.text);
    if (ts.isPropertyAccessExpression(u)) {
      return (u.name.text === "process" || u.name.text === "globalThis" || u.name.text === "global") && isSensitiveBase(u.expression);
    }
    return false;
  };
  for (let pass = 0; pass < 4; pass += 1) {
    const before = aliases.size;
    const scan = (node: tsTypes.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isSensitiveBase(node.initializer)) {
        aliases.add(node.name.text);
      } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left) && isSensitiveBase(node.right)) {
        aliases.add(node.left.text);
      }
      ts.forEachChild(node, scan);
    };
    scan(sf);
    if (aliases.size === before) break;
  }
  return aliases;
}

/**
 * 扫描 `forbidAny` 与抑制性类型检查注释：
 * - `checkAny`: 禁用 `any` 关键字（`-9001`）
 * - `checkDirectives`: 禁用 `@ts-ignore` / `@ts-expect-error` / `@ts-nocheck`（`-9002`）
 */
export function collectForbidAnyDiagnostics(
  sf: tsTypes.SourceFile, code: string, opts: { checkAny?: boolean; checkDirectives?: boolean } = {}
): PracticeDiagnostic[] {
  const checkAny = opts.checkAny !== false;
  const checkDirectives = opts.checkDirectives !== false;
  if (!checkAny && !checkDirectives) return [];

  const ts = getTypeScript();
  const out: PracticeDiagnostic[] = [];
  // 记录模板插值尾部与正则字面量区间，防止 scanner 遇到引号或 // 时失步误判
  const resyncEndByStart = new Map<number, number>();
  const walkAst = (node: tsTypes.Node): void => {
    if (checkAny && node.kind === ts.SyntaxKind.AnyKeyword) {
      out.push(spanDiag(sf, node.getStart(sf), node.getEnd(), -9001, "禁用 any 类型：请使用具体类型、泛型或 unknown 进行类型收窄。", "forbid_any"));
    }
    if (checkDirectives && (ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isRegularExpressionLiteral(node))) {
      resyncEndByStart.set(node.getStart(sf), node.getEnd());
    }
    ts.forEachChild(node, walkAst);
  };
  walkAst(sf);

  if (!checkDirectives) return out;
  const scanner = ts.createScanner(ts.ScriptTarget.ES2023, false, ts.LanguageVariant.Standard, code);
  while (true) {
    const kind = scanner.scan();
    if (kind === ts.SyntaxKind.EndOfFileToken) break;
    const pos = scanner.getTokenPos();
    const resyncEnd = resyncEndByStart.get(pos);
    if (resyncEnd !== undefined) { scanner.setTextPos(resyncEnd); continue; }
    if (kind === ts.SyntaxKind.SingleLineCommentTrivia || kind === ts.SyntaxKind.MultiLineCommentTrivia) {
      const text = scanner.getTokenText();
      if (TS_DIRECTIVE_RE.test(text)) {
        out.push(spanDiag(sf, pos, pos + text.length, -9002, "禁止使用 @ts-ignore / @ts-expect-error / @ts-nocheck 抑制类型检查。", "forbid_any"));
      }
    }
  }
  return out;
}

function hasCallableSignature(type: tsTypes.Type): boolean {
  if (type.isUnionOrIntersection()) {
    return type.types.some((t) => hasCallableSignature(t));
  }
  return type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0;
}

/** 静态 AST 导入白名单与沙箱逃逸拦截（诊断 `source` 保持 `"typescript"`） */
export function collectStaticImportDiagnostics(
  sf: tsTypes.SourceFile, category: PracticeProblem["category"], checker?: tsTypes.TypeChecker
): PracticeDiagnostic[] {
  const ts = getTypeScript();
  const out: PracticeDiagnostic[] = [];
  const seen = new Set<string>();
  const allowSafeNode = category === "node_engineering";
  const sensitiveAliases = collectSensitiveAliases(sf);

  const pushSandboxErr = (startPos: number, endPos: number, message: string): void => {
    const key = `${startPos}:${endPos}:${message}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(spanDiag(sf, startPos, endPos, -9003, message, "typescript"));
  };
  const isSensitiveExpr = (expr: tsTypes.Expression): boolean => {
    const u = unwrapCallee(expr);
    if (ts.isIdentifier(u)) return SENSITIVE_GLOBAL_NAMES.has(u.text) || sensitiveAliases.has(u.text);
    if (ts.isPropertyAccessExpression(u)) {
      return (u.name.text === "process" || u.name.text === "globalThis" || u.name.text === "global") && isSensitiveExpr(u.expression);
    }
    return false;
  };
  const isCallableExpr = (expr: tsTypes.Expression): boolean => {
    const u = unwrapCallee(expr);
    if (ts.isArrowFunction(u) || ts.isFunctionExpression(u)) return true;
    // 兜底 strictTypeCheck=false 时 Function.prototype.bind 返回 any 导致无签名的问题
    if (ts.isCallExpression(u) && ts.isPropertyAccessExpression(u.expression) && u.expression.name.text === "bind") {
      if (isCallableExpr(u.expression.expression)) return true;
    }
    return checker ? hasCallableSignature(checker.getTypeAtLocation(u)) : false;
  };
  const isForbiddenDestructureProp = (propName: string): boolean =>
    FORBIDDEN_SANDBOX_PROPS.has(propName) || FORBIDDEN_GLOBAL_IDS.has(propName) || propName === "constructor";
  const readDestructureKey = (nameNode: tsTypes.PropertyName): { propName: string | null; isDyn: boolean } => {
    if (ts.isIdentifier(nameNode) || ts.isStringLiteralLike(nameNode) || ts.isNoSubstitutionTemplateLiteral(nameNode)) {
      return { propName: nameNode.text, isDyn: false };
    }
    if (ts.isComputedPropertyName(nameNode)) {
      const propName = getStaticString(nameNode.expression);
      return { propName, isDyn: propName === null };
    }
    return { propName: null, isDyn: false };
  };
  const readLiteralPropExpr = (obj: tsTypes.ObjectLiteralExpression, key: string): tsTypes.Expression | null => {
    for (const prop of obj.properties) {
      if (ts.isPropertyAssignment(prop) && readDestructureKey(prop.name).propName === key) return prop.initializer;
      if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === key) return prop.name;
    }
    return null;
  };
  const readLiteralArrayElement = (arr: tsTypes.ArrayLiteralExpression, idx: number): tsTypes.Expression | null => {
    if (idx < 0 || idx >= arr.elements.length) return null;
    for (let i = 0; i <= idx; i += 1) {
      const el = arr.elements[i];
      if (!el || ts.isSpreadElement(el)) return null;
    }
    return arr.elements[idx] ?? null;
  };
  const hasSensitiveObjectSpread = (obj: tsTypes.ObjectLiteralExpression): boolean =>
    obj.properties.some((p) => ts.isSpreadAssignment(p) && (isSensitiveExpr(p.expression) || isCallableExpr(p.expression)));
  const hasSensitiveArraySpreadBefore = (arr: tsTypes.ArrayLiteralExpression, idx: number): boolean => {
    for (let i = 0; i <= idx && i < arr.elements.length; i += 1) {
      const el = arr.elements[i];
      if (el && ts.isSpreadElement(el) && (isSensitiveExpr(el.expression) || isCallableExpr(el.expression))) return true;
    }
    return false;
  };
  const hasSensitiveLiteralSpread = (expr: tsTypes.Expression): boolean => {
    const u = unwrapCallee(expr);
    if (ts.isObjectLiteralExpression(u)) return hasSensitiveObjectSpread(u);
    if (ts.isArrayLiteralExpression(u)) return hasSensitiveArraySpreadBefore(u, u.elements.length - 1);
    return false;
  };
  const isSensitiveOrCallableValue = (expr: tsTypes.Expression): boolean =>
    isSensitiveExpr(expr) || isCallableExpr(expr) || hasSensitiveLiteralSpread(expr);
  const findBindingTargetExpr = (pattern: tsTypes.BindingPattern): tsTypes.Expression | null => {
    const parent = pattern.parent;
    if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent)) && parent.initializer) return parent.initializer;
    if (ts.isBindingElement(parent)) {
      const containerExpr = findBindingTargetExpr(parent.parent);
      if (!containerExpr) return null;
      const u = unwrapCallee(containerExpr);
      if (ts.isArrayBindingPattern(parent.parent) && ts.isArrayLiteralExpression(u)) {
        return readLiteralArrayElement(u, parent.parent.elements.indexOf(parent));
      }
      if (ts.isObjectBindingPattern(parent.parent) && ts.isObjectLiteralExpression(u)) {
        const key = parent.propertyName
          ? readDestructureKey(parent.propertyName).propName
          : (ts.isIdentifier(parent.name) ? parent.name.text : null);
        return key ? readLiteralPropExpr(u, key) : null;
      }
    }
    return null;
  };
  const isSensitiveOrCallableBindingPattern = (pattern: tsTypes.BindingPattern): boolean => {
    if (checker && hasCallableSignature(checker.getTypeAtLocation(pattern))) return true;
    if (ts.isBindingElement(pattern.parent) && pattern.parent.initializer && isSensitiveOrCallableValue(pattern.parent.initializer)) return true;
    const targetExpr = findBindingTargetExpr(pattern);
    if (targetExpr) return isSensitiveOrCallableValue(targetExpr);
    // 嵌套绑定未能精确命中字面量属性时向上继承外层非字面量目标（如 globalThis/process）的敏感上下文
    if (ts.isBindingElement(pattern.parent)) {
      const parentPattern = pattern.parent.parent;
      const parentExpr = findBindingTargetExpr(parentPattern);
      if (parentExpr) {
        const u = unwrapCallee(parentExpr);
        if (ts.isObjectLiteralExpression(u)) return hasSensitiveObjectSpread(u);
        if (ts.isArrayLiteralExpression(u) && ts.isArrayBindingPattern(parentPattern)) {
          return hasSensitiveArraySpreadBefore(u, parentPattern.elements.indexOf(pattern.parent));
        }
      }
      return isSensitiveOrCallableBindingPattern(parentPattern);
    }
    return false;
  };
  const isSensitiveOrCallableBindingTarget = (node: tsTypes.BindingElement): boolean =>
    isSensitiveOrCallableBindingPattern(node.parent);
  const checkDestructureAssignment = (
    lhs: tsTypes.Expression, rhs: tsTypes.Expression | null, inheritedSensitive = false, rhsType?: tsTypes.Type
  ): void => {
    const u = unwrapExpr(lhs);
    if (ts.isBinaryExpression(u) && u.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      checkDestructureAssignment(u.left, rhs, inheritedSensitive || isSensitiveOrCallableValue(u.right), rhsType);
      return;
    }
    const curType = rhs && checker ? checker.getTypeAtLocation(unwrapCallee(rhs)) : rhsType;
    const rhsUnwrapped = rhs ? unwrapCallee(rhs) : null;
    const rhsSensitive = inheritedSensitive || (rhs ? isSensitiveOrCallableValue(rhs) : false) || (curType ? hasCallableSignature(curType) : false);
    if (ts.isArrayLiteralExpression(u)) {
      const arrRhs = rhsUnwrapped && ts.isArrayLiteralExpression(rhsUnwrapped) ? rhsUnwrapped : null;
      for (const [idx, el] of u.elements.entries()) {
        const nextEl = arrRhs ? readLiteralArrayElement(arrRhs, idx) : null;
        const spreadSensitive = arrRhs && !nextEl ? hasSensitiveArraySpreadBefore(arrRhs, idx) : false;
        let nextType: tsTypes.Type | undefined;
        if (!nextEl && curType && checker) {
          const sym = curType.getProperty(String(idx));
          nextType = sym ? checker.getTypeOfSymbolAtLocation(sym, el) : checker.getIndexTypeOfType(curType, ts.IndexKind.Number);
        }
        checkDestructureAssignment(el, nextEl, nextEl ? false : (rhsSensitive || spreadSensitive), nextType);
      }
      return;
    }
    if (!ts.isObjectLiteralExpression(u)) return;
    const objRhs = rhsUnwrapped && ts.isObjectLiteralExpression(rhsUnwrapped) ? rhsUnwrapped : null;
    for (const prop of u.properties) {
      if (ts.isShorthandPropertyAssignment(prop)) {
        if (isForbiddenDestructureProp(prop.name.text)) {
          pushSandboxErr(prop.getStart(sf), prop.getEnd(), `沙箱禁止解构敏感属性 "${prop.name.text}"。`);
        }
      } else if (ts.isPropertyAssignment(prop)) {
        const { propName, isDyn } = readDestructureKey(prop.name);
        if (propName && isForbiddenDestructureProp(propName)) {
          pushSandboxErr(prop.getStart(sf), prop.getEnd(), `沙箱禁止解构敏感属性 "${propName}"。`);
        } else if (isDyn && rhsSensitive) {
          pushSandboxErr(prop.getStart(sf), prop.getEnd(), "沙箱禁止对敏感或可调用对象执行动态属性解构。");
        }
        const nextProp = objRhs && propName ? readLiteralPropExpr(objRhs, propName) : null;
        const spreadSensitive = objRhs && !nextProp ? hasSensitiveObjectSpread(objRhs) : false;
        let nextType: tsTypes.Type | undefined;
        if (!nextProp && curType && checker && propName) {
          const sym = curType.getProperty(propName);
          if (sym) nextType = checker.getTypeOfSymbolAtLocation(sym, prop);
        }
        checkDestructureAssignment(prop.initializer, nextProp, nextProp ? false : (rhsSensitive || spreadSensitive), nextType);
      }
    }
  };
  const checkSpec = (spec: string | null, startPos: number, endPos: number): void => {
    if (spec === null) { pushSandboxErr(startPos, endPos, "禁止动态计算模块导入路径。"); return; }
    if (!allowSafeNode) { pushSandboxErr(startPos, endPos, `当前题型禁止导入模块 "${spec}"。`); return; }
    const trimmed = spec.trim();
    const bare = trimmed.startsWith("node:") ? trimmed.slice(5) : trimmed;
    if (!SAFE_NODE_MODULES.has(bare)) pushSandboxErr(startPos, endPos, `沙箱禁止导入非白名单模块 "${spec}"。`);
  };

  const walk = (node: tsTypes.Node): void => {
    if (ts.isImportDeclaration(node)) {
      checkSpec(ts.isExpression(node.moduleSpecifier) ? getStaticString(node.moduleSpecifier) : null, node.getStart(sf), node.getEnd());
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      checkSpec(ts.isExpression(node.moduleSpecifier) ? getStaticString(node.moduleSpecifier) : null, node.getStart(sf), node.getEnd());
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      checkSpec(getStaticString(node.moduleReference.expression), node.getStart(sf), node.getEnd());
    } else if (ts.isImportTypeNode(node)) {
      const spec = ts.isLiteralTypeNode(node.argument) ? getStaticString(node.argument.literal) : null;
      checkSpec(spec, node.getStart(sf), node.getEnd());
    } else if (ts.isCallExpression(node)) {
      const callee = unwrapCallee(node.expression);
      const arg0 = node.arguments[0];
      const staticArg = arg0 ? getStaticString(arg0) : null;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require")) {
        checkSpec(staticArg, node.getStart(sf), node.getEnd());
      } else if (ts.isPropertyAccessExpression(callee) && callee.name.text === "require") {
        checkSpec(staticArg, node.getStart(sf), node.getEnd());
      } else if (ts.isElementAccessExpression(callee) && getStaticString(callee.argumentExpression) === "require") {
        checkSpec(staticArg, node.getStart(sf), node.getEnd());
      }
    } else if (ts.isPropertyAccessExpression(node)) {
      const prop = node.name.text;
      const base = unwrapCallee(node.expression);
      if (FORBIDDEN_SANDBOX_PROPS.has(prop)) {
        pushSandboxErr(node.getStart(sf), node.getEnd(), `沙箱禁止访问 "${prop}"。`);
      } else if ((prop === "eval" || prop === "Function" || prop === "Reflect" || prop === "require") && isSensitiveExpr(base)) {
        pushSandboxErr(node.getStart(sf), node.getEnd(), `沙箱禁止访问 "${prop}"。`);
      } else if (prop === "constructor" && !isSafeConstructorInspect(node, base)) {
        pushSandboxErr(node.getStart(sf), node.getEnd(), '沙箱禁止访问或调用 ".constructor"。');
      }
    } else if (ts.isElementAccessExpression(node)) {
      const base = unwrapCallee(node.expression);
      const staticKey = getStaticString(node.argumentExpression);
      if (staticKey !== null) {
        if (FORBIDDEN_SANDBOX_PROPS.has(staticKey) || staticKey === "constructor") {
          pushSandboxErr(node.getStart(sf), node.getEnd(), `沙箱禁止通过下标访问 "${staticKey}"。`);
        } else if ((staticKey === "eval" || staticKey === "Function" || staticKey === "Reflect" || staticKey === "require") && isSensitiveExpr(base)) {
          pushSandboxErr(node.getStart(sf), node.getEnd(), `沙箱禁止通过下标访问 "${staticKey}"。`);
        }
      } else if (isSensitiveExpr(base) || isCallableExpr(base)) {
        pushSandboxErr(node.getStart(sf), node.getEnd(), "沙箱禁止对全局、敏感或可调用对象执行动态属性索引。");
      }
    } else if (ts.isBindingElement(node)) {
      const { propName, isDyn } = node.propertyName
        ? readDestructureKey(node.propertyName)
        : { propName: ts.isIdentifier(node.name) ? node.name.text : null, isDyn: false };
      if (propName && isForbiddenDestructureProp(propName)) {
        pushSandboxErr(node.getStart(sf), node.getEnd(), `沙箱禁止解构敏感属性 "${propName}"。`);
      } else if (isDyn && isSensitiveOrCallableBindingTarget(node)) {
        pushSandboxErr(node.getStart(sf), node.getEnd(), "沙箱禁止对敏感或可调用对象执行动态属性解构。");
      }
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = unwrapExpr(node.left);
      if (ts.isObjectLiteralExpression(left) || ts.isArrayLiteralExpression(left)) {
        checkDestructureAssignment(left, node.right);
      }
    } else if (
      ts.isIdentifier(node) &&
      (FORBIDDEN_GLOBAL_IDS.has(node.text) || FORBIDDEN_GLOBAL_ALIASES.has(node.text)) &&
      isRuntimeIdentifierReference(node)
    ) {
      pushSandboxErr(node.getStart(sf), node.getEnd(), `沙箱禁止使用 "${node.text}"。`);
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return out;
}

/** 执行 Gate 1：虚拟文件系统 TS 编译、严格类型检查、`forbidAny`/指令扫描与 AST 沙箱检查 */
export function runGate1(problem: PracticeProblem, code: string, strictTypeCheck: boolean): Gate1Result {
  const ts = getTypeScript();
  const options: tsTypes.CompilerOptions = {
    target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    moduleDetection: ts.ModuleDetectionKind.Force, strict: strictTypeCheck, noUncheckedIndexedAccess: strictTypeCheck,
    noEmitOnError: true, types: []
  };
  const virtualFiles = new Map<string, string>([[SOLUTION_VIRTUAL_PATH, code]]);
  const rootNames: string[] = [];
  if (problem.category === "node_engineering") {
    virtualFiles.set(NODE_ENV_VIRTUAL_PATH, PRACTICE_NODE_ENV_DTS);
    rootNames.push(NODE_ENV_VIRTUAL_PATH);
  }
  rootNames.push(SOLUTION_VIRTUAL_PATH);

  let emittedJs: string | null = null;
  const host = createVirtualCompilerHost(options, virtualFiles, (data) => { emittedJs = data; });
  const program = ts.createProgram(rootNames, options, host);
  const diagnostics: PracticeDiagnostic[] = [];
  for (const d of ts.getPreEmitDiagnostics(program)) {
    if (d.category !== ts.DiagnosticCategory.Error && d.category !== ts.DiagnosticCategory.Warning) continue;
    const severity: PracticeDiagnostic["severity"] = d.category === ts.DiagnosticCategory.Warning ? "warning" : "error";
    if (d.file && d.start !== undefined) {
      if (normSlash(d.file.fileName) !== SOLUTION_VIRTUAL_PATH) continue;
      const s = d.file.getLineAndCharacterOfPosition(d.start);
      const e = d.file.getLineAndCharacterOfPosition(d.start + (d.length ?? 0));
      diagnostics.push({
        line: s.line + 1, column: s.character + 1, endLine: e.line + 1, endColumn: e.character + 1,
        code: d.code, severity, message: ts.flattenDiagnosticMessageText(d.messageText, "\n"), source: "typescript"
      });
    } else {
      diagnostics.push({ line: 0, column: 0, code: d.code, severity, message: ts.flattenDiagnosticMessageText(d.messageText, "\n"), source: "typescript" });
    }
  }

  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(SOLUTION_VIRTUAL_PATH);
  const checkAny = problem.forbidAny !== false;
  const checkDirectives = checkAny || strictTypeCheck;
  const ruleDiags = sf ? collectForbidAnyDiagnostics(sf, code, { checkAny, checkDirectives }) : [];
  const forbidAnyViolations = checkAny ? ruleDiags : [];
  diagnostics.push(...ruleDiags, ...(sf ? collectStaticImportDiagnostics(sf, problem.category, checker) : []));
  diagnostics.sort((a, b) => a.line - b.line || a.column - b.column || a.code - b.code);

  return {
    diagnostics,
    forbidAnyViolations,
    emitToDisk: (mjsPath: string) => {
      const res = program.emit();
      if (res.emitSkipped || emittedJs === null) return false;
      fs.writeFileSync(mjsPath, emittedJs, "utf8");
      return true;
    }
  };
}
