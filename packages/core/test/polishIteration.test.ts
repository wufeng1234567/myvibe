import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  closeAllDatabases,
  ensureDataRepoGitignore,
  getBrick,
  getBrickOriginStatus,
  getPersonaOverview,
  getVaultRelativeImageAsset,
  ingestVaultFile,
  inspectSyncedRuleFiles,
  listAgentGlobalRuleFiles,
  listAllDiscoveredProjectRuleFiles,
  listRuleFileBackups,
  previewPersonaSyncForRule,
  publishBrick,
  pullBrickUpdateFromOrigin,
  readRepoSourceFiles,
  readRuleFileBackup,
  registerAllowedLocalProjectDir,
  PERSONA_SYNC_BEGIN,
  PERSONA_SYNC_END,
  saveAgentGlobalRuleFile,
  savePersonaConfig,
  savePersonaMarkdown,
  togglePersonaRulePin,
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
    const root = makeTempDir("myvibe-polish-ignore-");
    ensureDataRepoGitignore(root);
    const lines = fs.readFileSync(path.join(root, ".gitignore"), "utf8").split(/\r?\n/);
    assert.ok(lines.includes("brick-origins.json"));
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
