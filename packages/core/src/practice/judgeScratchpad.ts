/**
 * 「古法编程」自由练手台 (`scratchpad`) Gate 1 语法/类型与静态沙箱检查器：
 * - 支持 `auto` 融合模式：通过 AST 自动判断代码是否使用 TS 语法（无 TS 语法走零约束 JS 直出，含 TS 语法走宽容混合 TS 校验）
 * - 兼容混合写法（如 `interface` + `const res = []` 无注解推导出 never[] 不误报），同时保留静态沙箱逃逸拦截
 */
import fs from "node:fs";
import type * as tsTypes from "typescript";
import type {
  PracticeDiagnostic,
  PracticeScratchpadLanguage,
  PracticeScratchpadResolvedLanguage
} from "../schemas/practice.js";
import { collectStaticImportDiagnostics, createVirtualCompilerHost } from "./judgeCompile.js";
import { getTypeScript } from "./tsLoader.js";

const SCRATCHPAD_JS_PATH = "/scratchpad.js";
const SCRATCHPAD_TS_PATH = "/scratchpad.ts";

let cachedTsOnlyModifiers: Set<tsTypes.SyntaxKind> | null = null;
function getTsOnlyModifiers(ts: typeof tsTypes): Set<tsTypes.SyntaxKind> {
  if (cachedTsOnlyModifiers === null) {
    cachedTsOnlyModifiers = new Set<tsTypes.SyntaxKind>([
      ts.SyntaxKind.PublicKeyword,
      ts.SyntaxKind.PrivateKeyword,
      ts.SyntaxKind.ProtectedKeyword,
      ts.SyntaxKind.ReadonlyKeyword,
      ts.SyntaxKind.AbstractKeyword,
      ts.SyntaxKind.DeclareKeyword,
      ts.SyntaxKind.OverrideKeyword
    ]);
  }
  return cachedTsOnlyModifiers;
}

/** 练手台 Gate 1 编译与静态分析输出 */
export interface ScratchpadGate1Result {
  resolvedLanguage: PracticeScratchpadResolvedLanguage;
  diagnostics: PracticeDiagnostic[];
  emitToDisk: (mjsPath: string) => boolean;
}

const normSlash = (f: string): string => f.replace(/\\/g, "/");

/** 探测源码 AST 中是否使用了 TypeScript 专属语法（零正则误判，区分纯 JS 与 TS/混合写法） */
export function hasTypeScriptSyntax(sf: tsTypes.SourceFile): boolean {
  const ts = getTypeScript();
  const tsOnlyModifiers = getTsOnlyModifiers(ts);
  let detected = false;
  const visit = (node: tsTypes.Node): void => {
    if (detected) return;
    if (
      ts.isTypeNode(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isEnumDeclaration(node) ||
      ts.isModuleDeclaration(node) ||
      ts.isImportEqualsDeclaration(node) ||
      ts.isExportAssignment(node) ||
      ts.isTypeParameterDeclaration(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node)
    ) {
      detected = true;
      return;
    }
    if (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly === true) {
      detected = true;
      return;
    }
    if (ts.isImportSpecifier(node) && node.isTypeOnly) {
      detected = true;
      return;
    }
    if (ts.isExportDeclaration(node) && node.isTypeOnly) {
      detected = true;
      return;
    }
    if (ts.isExportSpecifier(node) && node.isTypeOnly) {
      detected = true;
      return;
    }
    if (ts.isParameter(node) && Boolean(node.questionToken || node.type)) {
      detected = true;
      return;
    }
    if (ts.isPropertyDeclaration(node) && Boolean(node.questionToken || node.exclamationToken || node.type)) {
      detected = true;
      return;
    }
    if (ts.isMethodDeclaration(node) && Boolean(node.questionToken || node.type)) {
      detected = true;
      return;
    }
    if (ts.isHeritageClause(node) && node.token === ts.SyntaxKind.ImplementsKeyword) {
      detected = true;
      return;
    }
    if (ts.canHaveModifiers(node)) {
      const mods = ts.getModifiers(node);
      if (mods && mods.some((m) => tsOnlyModifiers.has(m.kind))) {
        detected = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return detected;
}

function toPracticeDiag(d: tsTypes.Diagnostic): PracticeDiagnostic {
  const ts = getTypeScript();
  const severity: PracticeDiagnostic["severity"] =
    d.category === ts.DiagnosticCategory.Warning ? "warning" : "error";
  if (d.file && d.start !== undefined) {
    const s = d.file.getLineAndCharacterOfPosition(d.start);
    const e = d.file.getLineAndCharacterOfPosition(d.start + (d.length ?? 0));
    return {
      line: s.line + 1,
      column: s.character + 1,
      endLine: e.line + 1,
      endColumn: e.character + 1,
      code: d.code,
      severity,
      message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
      source: "typescript"
    };
  }
  return {
    line: 0,
    column: 0,
    code: d.code,
    severity,
    message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
    source: "typescript"
  };
}

/** 执行练手台 Gate 1 检查并准备可落盘执行的 ESM 代码 */
export function runScratchpadGate1(
  code: string,
  language: PracticeScratchpadLanguage,
  strictTypeCheck: boolean
): ScratchpadGate1Result {
  const ts = getTypeScript();
  let resolvedLanguage: PracticeScratchpadResolvedLanguage;
  if (language === "auto") {
    const probeSf = ts.createSourceFile(SCRATCHPAD_TS_PATH, code, ts.ScriptTarget.ES2023, true);
    resolvedLanguage = hasTypeScriptSyntax(probeSf) ? "ts" : "js";
  } else {
    resolvedLanguage = language;
  }

  const virtualPath = resolvedLanguage === "js" ? SCRATCHPAD_JS_PATH : SCRATCHPAD_TS_PATH;
  const useStrictTs = language === "ts" ? strictTypeCheck : false;
  const options: tsTypes.CompilerOptions =
    resolvedLanguage === "js"
      ? {
          target: ts.ScriptTarget.ES2023,
          module: ts.ModuleKind.ESNext,
          moduleResolution: ts.ModuleResolutionKind.Bundler,
          moduleDetection: ts.ModuleDetectionKind.Force,
          allowJs: true,
          checkJs: false,
          strict: false,
          noEmitOnError: false,
          types: []
        }
      : {
          target: ts.ScriptTarget.ES2023,
          module: ts.ModuleKind.ESNext,
          moduleResolution: ts.ModuleResolutionKind.Bundler,
          moduleDetection: ts.ModuleDetectionKind.Force,
          strict: useStrictTs,
          // 显式 `"ts"` + `strictTypeCheck` 与刷题判题区对齐；`auto` 混合模式关闭严格检查防 `const res = []` 误报
          noImplicitAny: useStrictTs,
          strictNullChecks: useStrictTs,
          noUncheckedIndexedAccess: useStrictTs,
          noEmitOnError: true,
          types: []
        };

  let emittedJs: string | null = null;
  const virtualFiles = new Map<string, string>([[virtualPath, code]]);
  const host = createVirtualCompilerHost(options, virtualFiles, (data) => {
    emittedJs = data;
  });
  const program = ts.createProgram([virtualPath], options, host);
  const sf = program.getSourceFile(virtualPath);
  const diagnostics: PracticeDiagnostic[] = [];

  if (resolvedLanguage === "js") {
    if (sf) {
      for (const d of program.getSyntacticDiagnostics(sf)) {
        diagnostics.push(toPracticeDiag(d));
      }
    }
  } else {
    for (const d of ts.getPreEmitDiagnostics(program)) {
      if (d.category !== ts.DiagnosticCategory.Error && d.category !== ts.DiagnosticCategory.Warning) continue;
      if (d.file && normSlash(d.file.fileName) !== virtualPath) continue;
      diagnostics.push(toPracticeDiag(d));
    }
  }

  const checker = program.getTypeChecker();
  if (sf) {
    diagnostics.push(...collectStaticImportDiagnostics(sf, "ts_basics", checker));
  }
  diagnostics.sort((a, b) => a.line - b.line || a.column - b.column || a.code - b.code);

  return {
    resolvedLanguage,
    diagnostics,
    emitToDisk: (mjsPath: string) => {
      if (resolvedLanguage === "js") {
        fs.writeFileSync(mjsPath, code, "utf8");
        return true;
      }
      const res = program.emit();
      if (res.emitSkipped || emittedJs === null) return false;
      fs.writeFileSync(mjsPath, emittedJs, "utf8");
      return true;
    }
  };
}
