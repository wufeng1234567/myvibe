/**
 * 模块一代码轮子（Brick）仓库读写、来源追踪与 SQLite 同步兼容桶出口：
 * 汇总重导出单向无环拆分的 `brickOriginStore`、`bricksCore` 与 `brickOriginSync`。
 */
export {
  CORE_VERSION,
  ensureDataRepoGitignore,
  escapeTableCell,
  normalizeStringArray,
  tryAutoCommit,
  validateRelativeFilePath
} from "./repoCommon.js";
export { saveBrickOriginRecord } from "./brickOriginStore.js";
export {
  BRICK_ID_RE,
  applyBrickToDirectory,
  deleteBrick,
  ensureRepoInitialized,
  getBrick,
  getBricksRoot,
  getStatus,
  listBricks,
  publishBrick,
  readAllBricks,
  regenerateCatalog,
  resolveBrickId,
  scoreBrickToken,
  syncBrickToDb,
  validateBrickId,
  type PublishBrickPayload,
  type PublishBrickResult
} from "./bricksCore.js";
export { getBrickOriginStatus, pullBrickUpdateFromOrigin } from "./brickOriginSync.js";
