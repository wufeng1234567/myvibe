/**
 * DeepSeek Harness (`dsh` CLI) 跨 Agent 空闲算力委派兼容桶出口：
 * 汇总重导出单向无环拆分的配置/YAML 解析、任务快照存储与委派执行调度器，外部导入保持 100% 兼容。
 */
export {
  DEFAULT_DSH_MAX_CONCURRENCY,
  DEFAULT_DSH_MODEL,
  DEFAULT_DSH_PROFILE,
  DEFAULT_DSH_PROVIDER,
  DEFAULT_DSH_TIMEOUT_MS,
  buildDelegatedTaskPrompt,
  buildDshPatchYaml,
  getDshDelegateConfig,
  getDshDelegateConfigPath,
  parseDshDumpConfigYaml,
  resolveDshRuntime,
  saveDshDelegateConfig,
  type ParsedDshDumpConfig,
  type ResolvedDshRuntime
} from "./dshConfigAndYaml.js";
export { clearDshStatusCache, shutdownAllDshJobs } from "./dshJobStore.js";
export { delegateToDsh, getDshTask, inspectDshStatus } from "./dshRunner.js";
