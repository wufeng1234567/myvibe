/**
 * 多编码 Agent 客户端全局与项目级规则文件目录管理兼容桶出口：
 * 汇总重导出单向无环拆分的快照存储、内置规格、全局规则、项目规则与备份预览模块。
 */
export { type AgentRuleCatalogOptions } from "./agentRuleSpecs.js";
export {
  listAgentGlobalRuleFiles,
  readAgentGlobalRuleFile,
  resolveAgentRuleEntry,
  saveAgentGlobalRuleFile,
  toggleAgentRuleSync
} from "./agentRuleGlobal.js";
export {
  listAllDiscoveredProjectRuleFiles,
  listProjectAgentRuleFiles,
  readProjectAgentRuleFile,
  saveProjectAgentRuleFile,
  toggleProjectRuleSync
} from "./agentRuleProject.js";
export {
  listRuleFileBackups,
  previewPersonaSyncForRule,
  readRuleFileBackup,
  restoreRuleFileBackup
} from "./agentRuleBackups.js";
