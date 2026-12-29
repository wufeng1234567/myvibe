/**
 * 惰性按需加载 `typescript` 编译器，避免模块导入阶段即触发冷启动耗时与内存开销。
 */
import { createRequire } from "node:module";
import path from "node:path";
import type * as tsTypes from "typescript";

let cachedRequire: ReturnType<typeof createRequire> | null = null;
let cachedTs: typeof tsTypes | null = null;
let cachedTsLibDir: string | null = null;

function getLocalRequire(): ReturnType<typeof createRequire> {
  if (cachedRequire === null) {
    cachedRequire = createRequire(import.meta.url);
  }
  return cachedRequire;
}

/** 首次调用时惰性加载并缓存 `typescript` 运行时模块 */
export function getTypeScript(): typeof tsTypes {
  if (cachedTs === null) {
    cachedTs = getLocalRequire()("typescript") as typeof tsTypes;
  }
  return cachedTs;
}

/** 首次调用时惰性解析并缓存 `typescript` 所在目录（含 `lib.*.d.ts`） */
export function getTsLibDir(): string {
  if (cachedTsLibDir === null) {
    cachedTsLibDir = path.dirname(getLocalRequire().resolve("typescript"));
  }
  return cachedTsLibDir;
}
