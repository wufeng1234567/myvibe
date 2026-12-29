/**
 * 「古法编程」(`practice`) AI 出题起手代码与参考实现签名一致性校验：
 * - 基于 TypeScript AST 校验 `starterCode` 是否显式导出 `entryExport`
 * - 比对 `starterCode` 与 `referenceSolution` 导出函数的必选/总参数个数及剩余参数形态，拦截签名漂移
 */
import type * as tsTypes from "typescript";
import { getTypeScript } from "./tsLoader.js";

interface FunctionParamShape {
  requiredCount: number;
  totalCount: number;
  hasRest: boolean;
}

interface ExportedSymbolInfo {
  exported: boolean;
  signature: FunctionParamShape | null;
  hasUnresolvedTypeAnnotation: boolean;
}

function unwrapParens(expr: tsTypes.Expression): tsTypes.Expression {
  const ts = getTypeScript();
  let cur = expr;
  while (ts.isParenthesizedExpression(cur)) cur = cur.expression;
  return cur;
}

function toParamShape(params: readonly tsTypes.ParameterDeclaration[]): FunctionParamShape {
  const ts = getTypeScript();
  const effective = params.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === "this"));
  const hasRest = effective.some((p) => Boolean(p.dotDotDotToken));
  const nonRest = effective.filter((p) => !p.dotDotDotToken);
  const requiredCount = nonRest.filter((p) => !p.questionToken && !p.initializer).length;
  return { requiredCount, totalCount: nonRest.length, hasRest };
}

function hasExportModifier(node: tsTypes.Node): boolean {
  const ts = getTypeScript();
  if (!ts.canHaveModifiers(node)) return false;
  return (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
}

function extractVarShape(decl: tsTypes.VariableDeclaration): {
  shape: FunctionParamShape | null;
  hasUnresolvedTypeAnnotation: boolean;
} {
  const ts = getTypeScript();
  if (decl.type && ts.isFunctionTypeNode(decl.type)) {
    return { shape: toParamShape(decl.type.parameters), hasUnresolvedTypeAnnotation: false };
  }
  if (decl.initializer) {
    const inner = unwrapParens(decl.initializer);
    if (ts.isArrowFunction(inner) || ts.isFunctionExpression(inner)) {
      if (decl.type && inner.parameters.length === 0) {
        return { shape: null, hasUnresolvedTypeAnnotation: true };
      }
      return { shape: toParamShape(inner.parameters), hasUnresolvedTypeAnnotation: Boolean(decl.type) };
    }
  }
  return { shape: null, hasUnresolvedTypeAnnotation: Boolean(decl.type) };
}

function inspectExportedSymbol(code: string, targetName: string): ExportedSymbolInfo {
  const ts = getTypeScript();
  const sf = ts.createSourceFile("/check.ts", code, ts.ScriptTarget.ES2023, true, ts.ScriptKind.TS);
  const localFns = new Map<string, { shape: FunctionParamShape | null; unresolvedType: boolean }>();
  let exported = false;
  let exportedShape: FunctionParamShape | null = null;
  let unresolvedType = false;

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      const name = stmt.name.text;
      const shape = toParamShape(stmt.parameters);
      localFns.set(name, { shape, unresolvedType: false });
      if (name === targetName && hasExportModifier(stmt)) {
        exported = true;
        exportedShape = shape;
      }
      continue;
    }
    if (ts.isClassDeclaration(stmt) && stmt.name) {
      const name = stmt.name.text;
      localFns.set(name, { shape: null, unresolvedType: false });
      if (name === targetName && hasExportModifier(stmt)) {
        exported = true;
      }
      continue;
    }
    if (ts.isVariableStatement(stmt)) {
      const isExp = hasExportModifier(stmt);
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue;
        const name = decl.name.text;
        const { shape, hasUnresolvedTypeAnnotation } = extractVarShape(decl);
        localFns.set(name, { shape, unresolvedType: hasUnresolvedTypeAnnotation });
        if (name === targetName && isExp) {
          exported = true;
          exportedShape = shape;
          unresolvedType = hasUnresolvedTypeAnnotation;
        }
      }
      continue;
    }
    if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const spec of stmt.exportClause.elements) {
        if (spec.isTypeOnly || spec.name.text !== targetName) continue;
        exported = true;
        const localName = (spec.propertyName ?? spec.name).text;
        const localInfo = localFns.get(localName);
        if (localInfo) {
          exportedShape = localInfo.shape;
          unresolvedType = localInfo.unresolvedType;
        }
      }
    }
  }

  return { exported, signature: exportedShape, hasUnresolvedTypeAnnotation: unresolvedType };
}

function formatParamShape(shape: FunctionParamShape): string {
  const req = shape.requiredCount === shape.totalCount
    ? `${shape.totalCount}`
    : `${shape.requiredCount}..${shape.totalCount}`;
  return `${req}${shape.hasRest ? " + ...rest" : ""} param(s)`;
}

/** 校验 `starterCode` 与 `referenceSolution` 在 `entryExport` 的导出与参数形态上是否一致 */
export function checkStarterExportParity(
  starterCode: string,
  referenceSolution: string,
  entryExport: string
): string | null {
  const name = entryExport.trim();
  if (!name) return null;

  const starter = inspectExportedSymbol(starterCode, name);
  if (!starter.exported) {
    return `starterCode must export "${name}" matching entryExport.`;
  }

  const ref = inspectExportedSymbol(referenceSolution, name);
  if (!ref.exported) {
    return `referenceSolution must export "${name}" matching entryExport.`;
  }

  if (starter.signature && ref.signature) {
    const mismatch =
      starter.signature.requiredCount !== ref.signature.requiredCount ||
      starter.signature.totalCount !== ref.signature.totalCount ||
      starter.signature.hasRest !== ref.signature.hasRest;
    if (mismatch) {
      return `starterCode signature parameter mismatch for "${name}": starterCode has ${formatParamShape(starter.signature)}, while referenceSolution has ${formatParamShape(ref.signature)}.`;
    }
  } else if (ref.signature && !starter.signature && !starter.hasUnresolvedTypeAnnotation) {
    return `starterCode export "${name}" must be a callable function matching referenceSolution's signature.`;
  }

  return null;
}
