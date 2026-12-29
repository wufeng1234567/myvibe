/**
 * 拾叶 · MyVibe 主进程引导入口：
 * - 在任何业务模块加载前启用 V8 磁盘字节码编译缓存，真正加速冷启动编译
 * - 通过动态 import 延迟加载主进程业务入口，确保编译缓存覆盖后续模块
 */
import module from "node:module";
try {
  (module as unknown as { enableCompileCache?: () => void }).enableCompileCache?.();
} catch {
  /* 忽略不支持编译缓存的运行时环境 */
}
await import("./index.js");
