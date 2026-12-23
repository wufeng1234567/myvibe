/**
 * MyVibe 核心领域模型与前后端/MCP 共享数据传输契约（DTO）统一桶出口。
 * 按业务域拆分为 5 个无环子模块，保持所有外部导入路径与类型签名 100% 兼容。
 */
export * from "./commonAndBricks.js";
export * from "./vaultAndGenerator.js";
export * from "./aiAndDsh.js";
export * from "./personaAndRules.js";
export * from "./practice.js";
export * from "./interview.js";
export * from "./quiz.js";
