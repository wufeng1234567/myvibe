import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import {
  CURRENT_SCHEMA_VERSION,
  cleanUserQueryForTransport,
  closeAllDatabases,
  deleteVaultFile,
  ensureDataRepoGitignore,
  getBrick,
  getBrickOriginStatus,
  getDatabase,
  getPersonaOverview,
  getSchemaVersion,
  getVaultFileDetail,
  getVaultRelativeImageAsset,
  inferNoteDomain,
  ingestVaultFile,
  inspectSyncedRuleFiles,
  isSyntheticSystemQuery,
  listAgentGlobalRuleFiles,
  listAllDiscoveredProjectRuleFiles,
  listNotes,
  listRuleFileBackups,
  listVaultFiles,
  normalizeNoteDomain,
  previewPersonaSyncForRule,
  publishBrick,
  pullBrickUpdateFromOrigin,
  readRepoSourceFiles,
  readRuleFileBackup,
  recallContext,
  refreshVaultHealth,
  registerAllowedLocalProjectDir,
  relocateVaultFileSmart,
  sanitizeNoteTags,
  PERSONA_SYNC_BEGIN,
  PERSONA_SYNC_END,
  saveAgentGlobalRuleFile,
  saveCompanionNote,
  saveLightTextContent,
  saveNote,
  savePersonaConfig,
  savePersonaMarkdown,
  searchVault,
  togglePersonaRulePin,
  toggleVaultFilePin,
  upsertPersonaProfileRule
} from "../src/index.js";
import { LOCAL_MACHINE_IGNORED_FILES } from "../src/bricks/repoCommon.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** 对目录树做内容指纹，用于断言“零磁盘写入” */
function fingerprintTree(dir: string): string {
  const lines: string[] = [];
  const walk = (cur: string): void => {
    if (!fs.existsSync(cur)) return;
    for (const item of fs.readdirSync(cur, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(cur, item.name);
      if (item.isDirectory()) {
        lines.push(`D ${path.relative(dir, full)}`);
        walk(full);
      } else {
        const hash = crypto.createHash("sha1").update(fs.readFileSync(full)).digest("hex");
        lines.push(`F ${path.relative(dir, full)} ${hash}`);
      }
    }
  };
  walk(dir);
  return lines.join("\n");
}

/** 在 parent 下建一个带 .git 目录的假仓库（无需真实 git） */
function makeFakeRepo(parent: string, name: string): string {
  const repo = path.join(parent, name);
  fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
  return repo;
}

afterEach(() => {
  closeAllDatabases();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function setupPersona(root: string): void {
  savePersonaConfig(root, { enabled: true, mode: "auto" });
  savePersonaMarkdown(
    root,
    "profile",
    [
      "# 开发者核心画像（PROFILE）",
      "",
      "## 高频雷区与禁忌",
      '<!-- persona-rule:{"id":"rule-no-fluff","hits":5,"pinned":true} -->',
      "- 界面文案删繁就简，去掉冗余说明"
    ].join("\n")
  );
}

describe("polish iteration: rule backups / sync preview / project rules", () => {
  it("reads a rule backup read-only and previews persona sync with zero disk writes", () => {
    const root = makeTempDir("myvibe-polish-root-");
    const homeDir = makeTempDir("myvibe-polish-home-");
    const appDataDir = path.join(homeDir, "AppData", "Roaming");
    const opts = { homeDir, appDataDir };
    setupPersona(root);

    saveAgentGlobalRuleFile(root, "claude-code", "# First\r\n- rule one\r\n", opts);
    saveAgentGlobalRuleFile(root, "claude-code", "# Second\n- rule two\n", opts);

    const backups = listRuleFileBackups(root, { agentId: "claude-code" }, opts);
    assert.equal(backups.length, 1);

    const beforeRead = `${fingerprintTree(root)}\n---\n${fingerprintTree(homeDir)}`;
    const detail = readRuleFileBackup(root, { backupId: backups[0].backupId, agentId: "claude-code" }, opts);
    assert.equal(detail.backupId, backups[0].backupId);
    assert.equal(detail.content, "# First\n- rule one\n");
    assert.equal(detail.reason, "save");
    assert.equal(`${fingerprintTree(root)}\n---\n${fingerprintTree(homeDir)}`, beforeRead);

    assert.throws(() => readRuleFileBackup(root, { backupId: "../evil", agentId: "claude-code" }, opts), /无效/);
    assert.throws(() => readRuleFileBackup(root, { backupId: "missing-id", agentId: "claude-code" }, opts), /未找到/);

    // 预览：启用 -> 追加同步区块；关闭 -> 剥离；全程不写盘
    const beforePreview = `${fingerprintTree(root)}\n---\n${fingerprintTree(homeDir)}`;
    const enable = previewPersonaSyncForRule(root, { agentId: "claude-code", enabled: true }, opts);
    assert.equal(enable.currentContent, "# Second\n- rule two\n");
    assert.equal(enable.changed, true);
    assert.ok(enable.nextContent.includes(PERSONA_SYNC_BEGIN));
    assert.ok(enable.nextContent.includes(PERSONA_SYNC_END));
    assert.ok(enable.nextContent.includes("界面文案删繁就简"));
    assert.ok(enable.nextContent.startsWith("# Second\n- rule two"));

    const disableNoBlock = previewPersonaSyncForRule(root, { agentId: "claude-code", enabled: false }, opts);
    assert.equal(disableNoBlock.changed, false);
    assert.equal(disableNoBlock.nextContent, disableNoBlock.currentContent);

    // 目标文件已含同步区块时，关闭预览应剥离回原文
    const withBlock = enable.nextContent;
    saveAgentGlobalRuleFile(root, "claude-code", withBlock, opts);
    const afterSave = `${fingerprintTree(root)}\n---\n${fingerprintTree(homeDir)}`;
    const disable = previewPersonaSyncForRule(root, { agentId: "claude-code", enabled: false }, opts);
    assert.equal(disable.changed, true);
    assert.equal(disable.currentContent, withBlock);
    assert.equal(disable.nextContent, "# Second\n- rule two\n");
    assert.equal(`${fingerprintTree(root)}\n---\n${fingerprintTree(homeDir)}`, afterSave);
    assert.notEqual(afterSave, beforePreview);

    // 文件不存在时 currentContent 为空串
    const missing = previewPersonaSyncForRule(root, { agentId: "codex", enabled: true }, opts);
    assert.equal(missing.currentContent, "");
    assert.equal(fs.existsSync(path.join(homeDir, ".codex", "AGENTS.md")), false);

    // 不支持文本同步的客户端给出明确错误
    assert.ok(listAgentGlobalRuleFiles(root, opts).some((e) => e.id === "cursor" && !e.editable));
    assert.throws(() => previewPersonaSyncForRule(root, { agentId: "cursor", enabled: true }, opts), /不支持/);
  });

  it("lists existing project rule files across discovered git repos", () => {
    const parent = makeTempDir("myvibe-polish-repos-");
    const root = path.join(parent, "data");
    fs.mkdirSync(root, { recursive: true });
    const repoB = makeFakeRepo(parent, "beta-app");
    const repoA = makeFakeRepo(parent, "alpha-app");
    makeFakeRepo(parent, "gamma-empty");
    fs.writeFileSync(path.join(repoB, "CLAUDE.md"), "# claude\n", "utf8");
    fs.writeFileSync(path.join(repoB, "AGENTS.md"), "# agents\n", "utf8");
    fs.writeFileSync(path.join(repoA, "AGENTS.md"), "# agents\n", "utf8");

    const mine = listAllDiscoveredProjectRuleFiles(root).filter((e) => e.repoPath.startsWith(parent));
    assert.deepEqual(
      mine.map((e) => `${e.repoName}/${e.fileKey}`),
      ["alpha-app/AGENTS.md", "beta-app/AGENTS.md", "beta-app/CLAUDE.md"]
    );
    assert.ok(mine.every((e) => e.fileExists === true));
  });
});

describe("polish iteration: brick origin tracking", () => {
  it("keeps brick-origins.json out of the data repo git history", () => {
    assert.ok(LOCAL_MACHINE_IGNORED_FILES.includes("brick-origins.json"));
    assert.ok(LOCAL_MACHINE_IGNORED_FILES.includes("desktop-ui-state.json"));
    const root = makeTempDir("myvibe-polish-ignore-");
    ensureDataRepoGitignore(root);
    const lines = fs.readFileSync(path.join(root, ".gitignore"), "utf8").split(/\r?\n/);
    assert.ok(lines.includes("brick-origins.json"));
    assert.ok(lines.includes("desktop-ui-state.json"));
  });

  it("detects drift from explicit origin, pulls updates with a patch bump and preserves BRICK.md", () => {
    const parent = makeTempDir("myvibe-polish-origin-");
    const root = path.join(parent, "data");
    fs.mkdirSync(root, { recursive: true });
    const repo = makeFakeRepo(parent, "demo-app");
    registerAllowedLocalProjectDir(repo);
    fs.mkdirSync(path.join(repo, "src", "ui"), { recursive: true });
    fs.writeFileSync(path.join(repo, "src", "ui", "a.ts"), "export const a = 1;\r\n", "utf8");
    fs.writeFileSync(path.join(repo, "src", "ui", "b.ts"), "export const b = 1;\n", "utf8");

    const extracted = readRepoSourceFiles(root, repo, ["src/ui/a.ts", "src/ui/b.ts"]);
    assert.deepEqual(
      extracted.map((f) => [f.path, f.repoRelPath]),
      [
        ["a.ts", "src/ui/a.ts"],
        ["b.ts", "src/ui/b.ts"]
      ]
    );

    const published = publishBrick(root, {
      id: "ui/demo-widget",
      title: "演示组件",
      summary: "来源追踪演示",
      tags: ["demo"],
      brickMd: "# Demo\n\n手写说明，拉取更新时必须保留。",
      files: [...extracted.map((f) => ({ path: f.path, content: f.content })), { path: "extra.ts", content: "export const extra = 1;\n" }],
      origin: {
        repoPath: repo,
        files: [
          ...extracted.map((f) => ({ brickPath: f.path, repoRelPath: f.repoRelPath as string })),
          { brickPath: "not-in-brick.ts", repoRelPath: "src/ui/ghost.ts" }
        ]
      }
    });
    assert.equal(published.saved, true);
    assert.equal(published.version, "1.0.0");

    // 来源映射落在本机 brick-origins.json，且不把 repoRelPath 写进积木文件
    const store = JSON.parse(fs.readFileSync(path.join(root, "brick-origins.json"), "utf8")) as {
      records: Record<string, { files: Array<{ brickPath: string }> }>;
    };
    assert.deepEqual(store.records["ui/demo-widget"].files.map((f) => f.brickPath).sort(), ["a.ts", "b.ts"]);
    const metaRaw = fs.readFileSync(path.join(root, "bricks", "ui", "demo-widget", "brick.meta.json"), "utf8");
    assert.ok(!metaRaw.includes("repoRelPath"));

    // CRLF 与 LF 视为相同文本，不应判定漂移
    const clean = getBrickOriginStatus(root, "ui/demo-widget");
    assert.equal(clean.linked, true);
    assert.equal(clean.repoName, "demo-app");
    assert.equal(clean.hasDrift, false);
    assert.equal(clean.totalTrackedFiles, 2);

    fs.writeFileSync(path.join(repo, "src", "ui", "a.ts"), "export const a = 2;\n", "utf8");
    fs.rmSync(path.join(repo, "src", "ui", "b.ts"));
    const drift = getBrickOriginStatus(root, "ui/demo-widget");
    assert.equal(drift.hasDrift, true);
    assert.equal(drift.changedFiles.length, 1);
    assert.equal(drift.changedFiles[0].brickPath, "a.ts");
    assert.equal(drift.changedFiles[0].repoContent, "export const a = 2;\n");
    assert.deepEqual(drift.missingRepoFiles, ["src/ui/b.ts"]);

    const pulled = pullBrickUpdateFromOrigin(root, { brickId: "ui/demo-widget" });
    assert.equal(pulled.saved, true);
    assert.equal(pulled.version, "1.0.1");
    assert.equal(pulled.title, "演示组件");
    assert.deepEqual(pulled.tags, ["demo"]);

    const after = getBrick(root, "ui/demo-widget", { includeFiles: true });
    assert.ok(after.brickMd.includes("手写说明，拉取更新时必须保留。"));
    const byPath = new Map((after.files || []).map((f) => [f.path, f.content]));
    assert.equal(byPath.get("a.ts"), "export const a = 2;\n");
    assert.equal(byPath.get("b.ts"), "export const b = 1;\n");
    assert.equal(byPath.get("extra.ts"), "export const extra = 1;\n");

    const afterStatus = getBrickOriginStatus(root, "ui/demo-widget");
    assert.equal(afterStatus.hasDrift, false);
    assert.deepEqual(afterStatus.changedFiles, []);

    // 未关联积木：返回 unlinked，pull 明确报错
    publishBrick(root, {
      id: "ui/lonely",
      summary: "无来源",
      brickMd: "# Lonely",
      files: [{ path: "x.ts", content: "export {};\n" }]
    });
    const lonely = getBrickOriginStatus(root, "ui/lonely");
    assert.deepEqual(lonely, {
      linked: false,
      hasDrift: false,
      changedFiles: [],
      missingRepoFiles: [],
      totalTrackedFiles: 0
    });
    assert.throws(() => pullBrickUpdateFromOrigin(root, { brickId: "ui/lonely" }), /尚未关联/);
  });

  it("auto-backfills origin from BRICK_ORIGIN.json inside a discovered git repo", () => {
    const parent = makeTempDir("myvibe-polish-backfill-");
    const root = path.join(parent, "data");
    fs.mkdirSync(root, { recursive: true });
    const repo = makeFakeRepo(parent, "legacy-app");
    const widgetDir = path.join(repo, "packages", "widget");
    fs.mkdirSync(widgetDir, { recursive: true });
    fs.writeFileSync(
      path.join(widgetDir, "BRICK_ORIGIN.json"),
      JSON.stringify({ brickId: "ui/legacy-widget", note: "手动登记" }),
      "utf8"
    );
    fs.writeFileSync(path.join(widgetDir, "widget.ts"), "export const v = 1;\n", "utf8");
    // node_modules 内的同名文件必须被忽略
    fs.mkdirSync(path.join(repo, "node_modules", "x"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, "node_modules", "x", "BRICK_ORIGIN.json"),
      JSON.stringify({ brickId: "ui/legacy-widget" }),
      "utf8"
    );

    publishBrick(root, {
      id: "ui/legacy-widget",
      summary: "回填演示",
      brickMd: "# Legacy",
      files: [{ path: "widget.ts", content: "export const v = 1;\n" }]
    });
    assert.equal(fs.existsSync(path.join(root, "brick-origins.json")), false);

    const status = getBrickOriginStatus(root, "ui/legacy-widget");
    assert.equal(status.linked, true);
    assert.equal(status.repoName, "legacy-app");
    assert.equal(status.hasDrift, false);
    assert.equal(status.totalTrackedFiles, 1);

    const store = JSON.parse(fs.readFileSync(path.join(root, "brick-origins.json"), "utf8")) as {
      records: Record<string, { files: Array<{ brickPath: string; repoRelPath: string }> }>;
    };
    assert.deepEqual(store.records["ui/legacy-widget"].files, [
      { brickPath: "widget.ts", repoRelPath: "packages/widget/widget.ts" }
    ]);

    fs.writeFileSync(path.join(widgetDir, "widget.ts"), "export const v = 2;\n", "utf8");
    const pulled = pullBrickUpdateFromOrigin(root, { brickId: "ui/legacy-widget" });
    assert.equal(pulled.version, "1.0.1");
    const after = getBrick(root, "ui/legacy-widget", { includeFiles: true });
    assert.equal(after.files?.[0].content, "export const v = 2;\n");
  });
});

describe("polish iteration: relative image asset resolution", () => {
  it("resolves sibling/parent relative images while blocking traversal and non-image files", async () => {
    const parent = makeTempDir("myvibe-rel-img-");
    const root = path.join(parent, "data");
    fs.mkdirSync(root, { recursive: true });

    const projectDir = path.join(parent, "notes-bundle");
    const docsDir = path.join(projectDir, "docs");
    const assetsDir = path.join(docsDir, "assets");
    const imagesDir = path.join(projectDir, "images");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.mkdirSync(imagesDir, { recursive: true });

    const mdPath = path.join(docsDir, "guide.md");
    const chartPng = path.join(assetsDir, "chart.png");
    const samplePng = path.join(imagesDir, "sample.png");
    const siblingJson = path.join(docsDir, "secret.json");

    fs.writeFileSync(mdPath, "# Guide\n\n![chart](./assets/chart.png)\n", "utf8");
    fs.writeFileSync(chartPng, Buffer.from("PNG_FAKE_1"));
    fs.writeFileSync(samplePng, Buffer.from("PNG_FAKE_2"));
    fs.writeFileSync(siblingJson, '{"secret":true}\n', "utf8");

    const asset = await ingestVaultFile(root, {
      sourcePath: mdPath,
      sourceMode: "linked"
    });

    const hitSameDir = getVaultRelativeImageAsset(root, asset.id, "./assets/chart.png?v=1#top");
    assert.equal(hitSameDir.exists, true);
    assert.equal(hitSameDir.resolvedPath, chartPng);
    assert.equal(hitSameDir.mimeType, "image/png");

    const hitParentDir = getVaultRelativeImageAsset(root, asset.id, "../images/sample.png");
    assert.equal(hitParentDir.exists, true);
    assert.equal(hitParentDir.resolvedPath, samplePng);

    const blockedTraversal = getVaultRelativeImageAsset(root, asset.id, "../../../../etc/passwd.png");
    assert.equal(blockedTraversal.exists, false);

    const blockedNonImage = getVaultRelativeImageAsset(root, asset.id, "./secret.json");
    assert.equal(blockedNonImage.exists, false);

    const blockedScheme = getVaultRelativeImageAsset(root, asset.id, "file:///C:/secret.png");
    assert.equal(blockedScheme.exists, false);
  });
});

describe("polish iteration: persona sync parity and self-healing", () => {
  it("syncs rule mutations in real time, marks inL0 entries, and self-heals drifted AGENTS.md blocks", () => {
    const root = makeTempDir("myvibe-persona-parity-root-");
    const targetDir = makeTempDir("myvibe-persona-parity-agy-");
    const targetAgentsPath = path.join(targetDir, "AGENTS.md");
    fs.writeFileSync(
      targetAgentsPath,
      `<!-- BEGIN myvibe-rule -->\n# Header\n<!-- END myvibe-rule -->\n`,
      "utf8"
    );

    setupPersona(root);
    savePersonaConfig(root, { syncRuleTargets: [targetAgentsPath] });

    const addedOv = upsertPersonaProfileRule(root, {
      dimension: "workflow",
      scope: "global",
      rule: "每次新增校验规则必须附带回归单测",
      pinned: true
    });
    const addedItem = addedOv.profileItems.find((i) => i.rule.includes("回归单测"));
    assert.ok(addedItem);
    assert.equal(addedItem.inL0, true);
    assert.equal(addedItem.pinned, true);

    const afterAddAgents = fs.readFileSync(targetAgentsPath, "utf8");
    assert.ok(afterAddAgents.includes("每次新增校验规则必须附带回归单测"));
    assert.deepEqual(
      inspectSyncedRuleFiles(root).map((t) => ({ synced: t.synced, changed: t.changed })),
      [{ synced: true, changed: false }]
    );

    // 取消置顶应立即热更新目标文件，且若外部篡改造成漂移，getPersonaOverview 应准确检出并自愈
    const unpinnedOv = togglePersonaRulePin(root, addedItem.id);
    const unpinnedItem = unpinnedOv.profileItems.find((i) => i.id === addedItem.id);
    assert.equal(unpinnedItem?.pinned, undefined);

    const stale = afterAddAgents.replace("界面文案删繁就简", "过期旧规则文案");
    fs.writeFileSync(targetAgentsPath, stale, "utf8");
    const drifted = inspectSyncedRuleFiles(root);
    assert.equal(drifted[0]?.synced, false);
    assert.equal(drifted[0]?.changed, true);

    const healedOv = getPersonaOverview(root);
    assert.equal(healedOv.syncedRuleFiles?.[0]?.synced, true);
    assert.equal(healedOv.syncedRuleFiles?.[0]?.changed, false);
    const healedAgents = fs.readFileSync(targetAgentsPath, "utf8");
    assert.ok(healedAgents.includes("界面文案删繁就简"));
    assert.ok(!healedAgents.includes("过期旧规则文案"));
  });
});

describe("polish iteration: vault single-file pinning", () => {
  it("pins/unpins individual vault files, preserves pin on edit, and migrates v3 SQLite", async () => {
    const parent = makeTempDir("myvibe-vault-pin-");
    const root = path.join(parent, "data");
    const srcDir = path.join(parent, "src");
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(srcDir, { recursive: true });

    const fa = path.join(srcDir, "alpha.txt");
    const fb = path.join(srcDir, "beta.txt");
    const fc = path.join(srcDir, "gamma.txt");
    fs.writeFileSync(fa, "pin-keyword alpha body\n", "utf8");
    fs.writeFileSync(fb, "pin-keyword beta body\n", "utf8");
    fs.writeFileSync(fc, "gamma body\n", "utf8");

    const a = await ingestVaultFile(root, { sourcePath: fa, sourceMode: "managed" });
    const b = await ingestVaultFile(root, { sourcePath: fb, sourceMode: "managed" });
    await ingestVaultFile(root, { sourcePath: fc, sourceMode: "managed" });

    // 未置顶前默认均为 false
    assert.equal(a.pinned, false);

    // 置顶 alpha 后排在列表第一位，且检索命中亦带 pinned 状态
    const pinnedA = toggleVaultFilePin(root, a.id);
    assert.equal(pinnedA.pinned, true);
    assert.ok(pinnedA.pinnedAt);

    const listedAfterFirst = listVaultFiles(root).items;
    assert.equal(listedAfterFirst[0]?.id, a.id);
    assert.equal(listedAfterFirst[0]?.pinned, true);

    const hits = searchVault(root, { query: "pin-keyword" });
    const hitA = hits.find((h) => h.id === a.id);
    assert.equal(hitA?.pinned, true);

    // 置顶 beta（显式设 true 并稍微延后 2ms 确保 pinnedAt 更晚）
    await new Promise((r) => setTimeout(r, 5));
    const pinnedB = toggleVaultFilePin(root, b.id, true);
    assert.equal(pinnedB.pinned, true);

    const listedBoth = listVaultFiles(root).items;
    assert.deepEqual(
      listedBoth.slice(0, 2).map((x) => x.id),
      [b.id, a.id]
    );

    // 轻文本保存应保留置顶状态
    const savedA = await saveLightTextContent(root, a.id, "updated alpha body\n");
    assert.equal(savedA.pinned, true);

    // 取消置顶 beta 后恢复未置顶态
    const unpinnedB = toggleVaultFilePin(root, b.id);
    assert.equal(unpinnedB.pinned, false);
    assert.equal(unpinnedB.pinnedAt, undefined);
    const listedAfterUnpin = listVaultFiles(root).items;
    assert.equal(listedAfterUnpin[0]?.id, a.id);
    assert.equal(listedAfterUnpin.filter((x) => x.pinned).length, 1);

    // 验证旧版 v3 SQLite 升级到 v4 自动补齐 pinned / pinned_at 字段
    const legacyRoot = makeTempDir("myvibe-vault-v3-mig-");
    fs.mkdirSync(legacyRoot, { recursive: true });
    const v3Db = new DatabaseSync(path.join(legacyRoot, "myvibe.sqlite"));
    v3Db.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        sub_kind TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        source_mode TEXT NOT NULL DEFAULT 'managed',
        open_mode TEXT NOT NULL DEFAULT 'inline_edit',
        file_path TEXT NOT NULL DEFAULT '',
        ext TEXT NOT NULL DEFAULT '',
        companion_note_path TEXT,
        companion_preview TEXT NOT NULL DEFAULT '',
        has_sensitive_hint INTEGER NOT NULL DEFAULT 0,
        file_size INTEGER NOT NULL DEFAULT 0,
        file_mtime_ms INTEGER NOT NULL DEFAULT 0,
        content_hash TEXT DEFAULT '',
        index_status TEXT NOT NULL DEFAULT 'ready',
        index_error TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE extracted_chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        locator TEXT NOT NULL,
        raw_text TEXT NOT NULL,
        token_estimate INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
      CREATE TABLE asset_tags (asset_id TEXT NOT NULL, tag_id INTEGER NOT NULL, PRIMARY KEY (asset_id, tag_id));
      CREATE VIRTUAL TABLE fts_assets USING fts5(asset_id UNINDEXED, title_tokens, tags_tokens, companion_tokens, body_tokens);
      CREATE TABLE watched_folders (
        dir_path TEXT PRIMARY KEY,
        tags_json TEXT NOT NULL DEFAULT '[]',
        recursive INTEGER NOT NULL DEFAULT 1,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_synced_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      INSERT INTO assets (id, kind, sub_kind, title, file_path, ext, created_at, updated_at)
      VALUES ('doc_v3_1', 'file', 'light_text', 'old.txt', 'blobs/old.txt', '.txt', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      PRAGMA user_version = 3;
    `);
    v3Db.close();

    const migratedDb = getDatabase(legacyRoot);
    assert.equal(getSchemaVersion(migratedDb), CURRENT_SCHEMA_VERSION);
    const v3Asset = listVaultFiles(legacyRoot).items.find((x) => x.id === "doc_v3_1");
    assert.ok(v3Asset);
    assert.equal(v3Asset.pinned, false);
  });
});

describe("polish iteration: pinned & deleted source file lifecycle", () => {
  it("handles deleted, restored, relocated, and managed pinned sources without orphan state", async () => {
    const parent = makeTempDir("myvibe-deleted-src-");
    const root = path.join(parent, "data");
    const srcDirA = path.join(parent, "src-a");
    const srcDirB = path.join(parent, "src-b");
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(srcDirA, { recursive: true });
    fs.mkdirSync(srcDirB, { recursive: true });

    const linkedMainPath = path.join(srcDirA, "main-doc.md");
    const linkedSiblingPath = path.join(srcDirA, "sibling.txt");
    const managedOrigPath = path.join(srcDirA, "copied-original.txt");
    fs.writeFileSync(linkedMainPath, "# 重要外链文档\n\n第一版缓存正文\n", "utf8");
    fs.writeFileSync(linkedSiblingPath, "同目录兄弟文件\n", "utf8");
    fs.writeFileSync(managedOrigPath, "托管原件独立副本内容\n", "utf8");

    const linkedMain = await ingestVaultFile(root, {
      sourcePath: linkedMainPath,
      sourceMode: "linked",
      tags: ["重要"]
    });
    const linkedSibling = await ingestVaultFile(root, {
      sourcePath: linkedSiblingPath,
      sourceMode: "linked"
    });
    const managedCopy = await ingestVaultFile(root, {
      sourcePath: managedOrigPath,
      sourceMode: "managed"
    });

    toggleVaultFilePin(root, linkedMain.id, true);
    toggleVaultFilePin(root, managedCopy.id, true);
    saveCompanionNote(root, linkedMain.id, "外链伴生备注必须保留", ["重要", "归档"]);

    // 1. 删除托管模式原外部文件：blobs 独立副本完全不受影响
    fs.rmSync(managedOrigPath);
    const reportManaged = await refreshVaultHealth(root);
    assert.equal(reportManaged.missing, 0);
    const managedDetail = await getVaultFileDetail(root, managedCopy.id);
    assert.equal(managedDetail.asset.indexStatus, "ready");
    assert.equal(managedDetail.asset.pinned, true);
    assert.ok(managedDetail.inlineContent?.includes("托管原件独立副本内容"));

    // 2. 删除外链源文件：标记为 missing_source，但保留置顶、标签、伴生备注和已索引分段
    fs.rmSync(linkedMainPath);
    fs.rmSync(linkedSiblingPath);
    const reportMissing = await refreshVaultHealth(root);
    assert.equal(reportMissing.missing, 2);

    const missingDetail = await getVaultFileDetail(root, linkedMain.id);
    assert.equal(missingDetail.asset.indexStatus, "missing_source");
    assert.equal(missingDetail.asset.pinned, true);
    assert.deepEqual(missingDetail.asset.tags, ["归档", "重要"]);
    assert.ok(missingDetail.companionMarkdown.includes("外链伴生备注必须保留"));
    assert.ok(missingDetail.chunks.length > 0);
    assert.equal(missingDetail.inlineContent, undefined);

    // 3. 在原路径恢复文件后：巡检自动自愈回 ready 并保留置顶
    fs.writeFileSync(linkedMainPath, "# 重要外链文档\n\n原路径恢复后内容\n", "utf8");
    const reportHealed = await refreshVaultHealth(root);
    assert.equal(reportHealed.reindexed, 1);
    const healedDetail = await getVaultFileDetail(root, linkedMain.id);
    assert.equal(healedDetail.asset.indexStatus, "ready");
    assert.equal(healedDetail.asset.pinned, true);
    assert.ok(healedDetail.inlineContent?.includes("原路径恢复后内容"));

    // 4. 移动目录并智能重定位：两个断链文件一并修复且保留置顶
    const movedMainPath = path.join(srcDirB, "main-doc.md");
    const movedSiblingPath = path.join(srcDirB, "sibling.txt");
    fs.writeFileSync(movedMainPath, "# 重要外链文档\n\n新目录内容\n", "utf8");
    fs.writeFileSync(movedSiblingPath, "新目录兄弟文件\n", "utf8");
    fs.rmSync(linkedMainPath);
    await refreshVaultHealth(root);

    const relocated = await relocateVaultFileSmart(root, linkedMain.id, movedMainPath);
    assert.equal(relocated.asset.indexStatus, "ready");
    assert.equal(relocated.asset.pinned, true);
    assert.equal(relocated.batchFixedCount, 1);
    const siblingAfter = (await getVaultFileDetail(root, linkedSibling.id)).asset;
    assert.equal(siblingAfter.indexStatus, "ready");

    // 5. 移除断链/置顶记录：彻底删除且不残留
    deleteVaultFile(root, linkedMain.id);
    const remaining = listVaultFiles(root).items;
    assert.equal(remaining.some((x) => x.id === linkedMain.id), false);
    assert.equal(remaining.filter((x) => x.pinned).length, 1);
  });
});

describe("polish iteration: note orthogonal taxonomy and project-scoped recall", () => {
  it("infers orthogonal note domains accurately and strips redundant tags", () => {
    assert.equal(normalizeNoteDomain("前端"), "frontend");
    assert.equal(normalizeNoteDomain("小程序"), "mobile");
    assert.equal(normalizeNoteDomain("桌面端"), "desktop");

    assert.equal(
      inferNoteDomain({
        id: "prefs/laptop-responsive-qa",
        title: "前端 UI 测试与笔记本响应式规范",
        summary: "小型常规 UI 调整时 Agent 不启动浏览器自动化测试。",
        stack: ["Vue 3", "Element Plus", "CSS", "Electron"],
        tags: ["前端UI测试", "Responsive QA"]
      }),
      "frontend"
    );
    assert.equal(
      inferNoteDomain({
        id: "patterns/miniapp-lan-auto-discovery",
        title: "小程序与 FastAPI 局域网自愈架构",
        stack: ["UniApp", "Vue 3", "FastAPI"],
        tags: ["局域网寻址"]
      }),
      "fullstack"
    );
    assert.equal(
      inferNoteDomain({
        id: "pitfalls/omml-export",
        title: "Node 解析 Word OMML 与 PDFKit 中文乱码",
        stack: ["Node.js", "Mammoth", "PDFKit"],
        tags: ["omml"]
      }),
      "backend"
    );
    assert.equal(
      inferNoteDomain({
        id: "pitfalls/win-clip",
        title: "Electron 剪贴板读取资源管理器文件避坑",
        stack: ["Electron", "Windows", "PowerShell"],
        tags: ["clipboard"]
      }),
      "desktop"
    );
    assert.equal(
      inferNoteDomain({
        id: "prefs/flash-first",
        title: "大模型网关 Flash 模型优先策略",
        stack: ["Magpie"],
        tags: ["llm", "model-selection"]
      }),
      "ai"
    );
    assert.equal(
      inferNoteDomain({
        id: "prefs/git-flow",
        title: "Git 小步提交规范",
        stack: ["Git"],
        tags: ["小步提交"]
      }),
      "engineering"
    );
    assert.equal(
      inferNoteDomain({
        id: "refs/resume-base",
        title: "个人简历与求职档案",
        stack: ["Resume", "DOCX"],
        tags: ["求职"]
      }),
      "personal"
    );

    const cleaned = sanitizeNoteTags(["避坑", "设计偏好", "uniapp", "Uni-App", "全栈", "切网自愈"], {
      topic: "pitfalls",
      domain: "fullstack",
      stack: ["UniApp", "FastAPI"],
      projects: ["my-app"]
    });
    assert.deepEqual(cleaned, ["切网自愈"]);
  });

  it("persists domain and projects in saveNote, supports clearing back to universal, and filters via listNotes", () => {
    const root = makeTempDir("myvibe-note-taxonomy-store-");

    const savedFrontend = saveNote(root, {
      id: "prefs/sticky-header",
      title: "吸顶折叠头规范",
      summary: "列表滚动容器取消顶边距以免吸顶头悬空。",
      domain: "前端",
      projects: ["通用", "myvibe"],
      stack: ["Vue 3", "CSS"],
      tags: ["设计偏好", "css", "吸顶贴合"],
      content: "# 吸顶规范\n\n- 容器 padding-top: 0\n"
    });
    assert.equal(savedFrontend.domain, "frontend");
    assert.deepEqual(savedFrontend.projects, ["myvibe"]);
    assert.deepEqual(savedFrontend.tags, ["吸顶贴合"]);

    saveNote(root, {
      id: "pitfalls/pay-item-replace",
      title: "Google Play 多项目订阅替换",
      summary: "item 级替换在下一周期生效。",
      domain: "mobile",
      projects: ["play-billing"],
      stack: ["Android", "Play Billing"],
      tags: ["避坑", "换购"],
      content: "# 订阅替换\n\n- KEEP_EXISTING\n"
    });

    assert.equal(listNotes(root, { domain: "前端" }).length, 1);
    assert.equal(listNotes(root, { project: "play-billing" })[0]?.id, "pitfalls/pay-item-replace");
    assert.equal(listNotes(root, { project: "__global__" }).length, 0);

    // 显式传入 projects: [] 将专项笔记改为跨项目通用
    const updatedUniversal = saveNote(root, {
      id: "prefs/sticky-header",
      projects: [],
      content: "# 吸顶规范\n\n- 全项目通用\n"
    });
    assert.deepEqual(updatedUniversal.projects, []);
    assert.deepEqual(
      listNotes(root, { project: "__global__" }).map((n) => n.id),
      ["prefs/sticky-header"]
    );
  });

  it("boosts matching-project notes and demotes unrelated dedicated-project notes in recallContext", () => {
    const parent = makeTempDir("myvibe-note-recall-scope-");
    const root = path.join(parent, "data");
    const wsAlpha = path.join(parent, "alpha-app");
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(wsAlpha, { recursive: true });
    fs.writeFileSync(
      path.join(wsAlpha, "package.json"),
      JSON.stringify({ name: "alpha-app", dependencies: { vue: "^3.5.0" } }),
      "utf8"
    );

    // 三篇共享相同症状词，仅所属项目与端层不同
    saveNote(root, {
      id: "pitfalls/beta-only-token",
      title: "Beta 专属支付凭证缓存超时处理",
      summary: "仅 beta-app 使用的多租户 token 缓存刷新方案。",
      domain: "backend",
      projects: ["beta-app"],
      tags: ["token刷新", "缓存超时"],
      symptoms: ["多租户支付凭证缓存超时报错"],
      content: "# Beta 专属\n"
    });
    saveNote(root, {
      id: "pitfalls/universal-token",
      title: "通用支付凭证缓存超时处理",
      summary: "跨项目通用的 token 缓存刷新方案。",
      domain: "backend",
      projects: [],
      tags: ["token刷新", "缓存超时"],
      symptoms: ["多租户支付凭证缓存超时报错"],
      content: "# 通用方案\n"
    });
    saveNote(root, {
      id: "pitfalls/alpha-only-token",
      title: "Alpha 前端支付凭证缓存超时处理",
      summary: "alpha-app 前端的 token 缓存刷新方案。",
      domain: "frontend",
      projects: ["alpha-app"],
      tags: ["token刷新", "缓存超时"],
      symptoms: ["多租户支付凭证缓存超时报错"],
      content: "# Alpha 专属\n"
    });

    const recalled = recallContext(root, {
      query: "多租户支付凭证缓存超时报错",
      cwd: wsAlpha,
      maxNotes: 3,
      maxBricks: 0
    });

    assert.equal(recalled.notes.length, 3);
    assert.equal(recalled.notes[0].id, "pitfalls/alpha-only-token");
    assert.equal(recalled.notes[1].id, "pitfalls/universal-token");
    assert.equal(recalled.notes[2].id, "pitfalls/beta-only-token");
    assert.equal(recalled.notes[0].score > recalled.notes[1].score, true);
    assert.equal(recalled.notes[1].score > recalled.notes[2].score, true);
    assert.ok(recalled.compactText.includes("[Pitfall·前端·alpha-app]"));
  });

  it("filters out host auto-resume synthetic prompts from persona dialogue transport", () => {
    const resumePrompt =
      "Please resume from where the task was interrupted — quickly verify the current state and continue the remaining steps.";
    assert.equal(isSyntheticSystemQuery(resumePrompt), true);
    const cleaned = cleanUserQueryForTransport(`<USER_REQUEST>\n${resumePrompt}\n</USER_REQUEST>`);
    assert.equal(cleaned.text, "");
  });
});
