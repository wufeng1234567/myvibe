/**
 * 重型依赖懒加载层（mammoth / xlsx / pdfkit）：
 * - 仅在真正执行文档提取或文件生成时通过 `createRequire` 同步加载并记忆化，避免冷启动阶段静态加载（约 605ms / +36MB）
 * - 顶层仅使用类型查询 `typeof import(...)`，不产生任何重型库的运行时导入
 * - 统一处理 CommonJS 与 `default` 包装的互操作差异，保持所有调用方同步签名不变
 */
import { createRequire } from "node:module";

const requireCjs = createRequire(import.meta.url);

let cachedMammoth: typeof import("mammoth") | null = null;
let cachedXlsx: typeof import("xlsx") | null = null;
let cachedPdfKit: typeof import("pdfkit") | null = null;

/** 判定对象本身是否为具备核心读写 API 的 xlsx 模块，而非仅含 `default` 的包装对象 */
function isXlsxModule(value: unknown): value is typeof import("xlsx") {
  if (!value || (typeof value !== "object" && typeof value !== "function")) return false;
  const api = value as Partial<typeof import("xlsx")>;
  return typeof api.read === "function" && typeof api.write === "function" && Boolean(api.utils);
}

/** 懒加载并记忆化 `mammoth`（兼容 CJS 的 `mod.default ?? mod` 包装） */
export function getMammoth(): typeof import("mammoth") {
  if (!cachedMammoth) {
    const mod = requireCjs("mammoth") as unknown;
    const resolved = (mod as { default?: unknown } | null | undefined)?.default ?? mod;
    cachedMammoth = resolved as typeof import("mammoth");
  }
  return cachedMammoth;
}

/**
 * 懒加载并记忆化 `xlsx`（按 `read`/`write`/`utils` 实际挂载位置在 `mod` 与 `mod.default` 间选择）
 * xlsx 0.18.5 的 `readFile`/`utils`/`CFB` 均挂载在 CJS `exports` 本体，本仓库无任何 `set_fs` 调用
 */
export function getXlsx(): typeof import("xlsx") {
  if (!cachedXlsx) {
    const mod = requireCjs("xlsx") as unknown;
    const nested = (mod as { default?: unknown } | null | undefined)?.default;
    const resolved = isXlsxModule(mod) ? mod : isXlsxModule(nested) ? nested : mod;
    cachedXlsx = resolved as typeof import("xlsx");
  }
  return cachedXlsx;
}

/** 懒加载并记忆化 `pdfkit`（CJS 直接导出构造函数，兼容 `typeof mod === "function" ? mod : mod.default`） */
export function getPdfKit(): typeof import("pdfkit") {
  if (!cachedPdfKit) {
    const mod = requireCjs("pdfkit") as unknown;
    const resolved =
      typeof mod === "function"
        ? mod
        : ((mod as { default?: unknown } | null | undefined)?.default ?? mod);
    cachedPdfKit = resolved as typeof import("pdfkit");
  }
  return cachedPdfKit;
}
