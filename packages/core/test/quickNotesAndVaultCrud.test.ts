import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  QUICK_NOTE_ARCHIVED_TAG,
  QUICK_NOTE_ARCHIVE_DIR,
  QUICK_NOTE_DIR,
  archiveQuickNote,
  buildQuickNoteFileName,
  closeAllDatabases,
  countPendingQuickNotes,
  createQuickNote,
  createVaultCustomFolder,
  createVaultTextFile,
  exportVaultFile,
  exportVaultFolder,
  getBlobsDir,
  getCompanionNote,
  getVaultFileDetail,
  ingestVaultFile,
  listQuickNotes,
  listVaultCustomFolders,
  renameVaultCustomFolder,
  renameVaultFile,
  saveCompanionNote,
  searchVault,
  updateVaultTextFile
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  closeAllDatabases();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient Windows handle release delay
    }
  }
});

describe("vault rename, export, full text CRUD & quick notes", () => {
  it("creates, counts, lists and archives quick notes into blobs/速记/已整理", async () => {
    const root = makeTempDir("myvibe-qn-");
    assert.deepEqual(countPendingQuickNotes(root), { pendingCount: 0, archivedCount: 0 });

    const fixedDate = new Date(2026, 11, 13, 9, 5);
    assert.equal(buildQuickNoteFileName("# 突发灵感记录\n详细内容", undefined, fixedDate), "突发灵感记录.md");
    assert.equal(
      buildQuickNoteFileName("这是一段非常长而且超过二十八个字符的首行临时笔记内容记录测试", undefined, fixedDate),
      "速记-20261213-0905.md"
    );
    assert.equal(buildQuickNoteFileName("正文内容", "手动标题"), "手动标题.md");

    const q1 = await createQuickNote(root, {
      content: "# Redis 缓存穿透备忘\n布隆过滤器前置拦截",
      tags: ["随手记", "缓存"]
    });
    const q2 = await createQuickNote(root, {
      title: "第二条想法",
      content: "多服务器统一同步方案"
    });

    assert.equal(q1.title, `${QUICK_NOTE_DIR}/Redis 缓存穿透备忘.md`);
    assert.ok(fs.existsSync(path.join(getBlobsDir(root), QUICK_NOTE_DIR, "Redis 缓存穿透备忘.md")));
    assert.deepEqual(q1.tags.sort(), ["缓存", "随手记"]);

    saveCompanionNote(root, q1.id, "原始人工备注", q1.tags);

    assert.deepEqual(countPendingQuickNotes(root), { pendingCount: 2, archivedCount: 0 });
    const pendingList = listQuickNotes(root);
    assert.equal(pendingList.pendingCount, 2);
    assert.equal(pendingList.archivedCount, 0);
    assert.equal(pendingList.items.length, 2);

    const archivedRes = await archiveQuickNote(root, q1.id, { noteSummary: "已转化为 pattern 笔记" });
    assert.equal(archivedRes.moved, true);
    assert.equal(archivedRes.newTitle, `${QUICK_NOTE_ARCHIVE_DIR}/Redis 缓存穿透备忘.md`);
    assert.ok(archivedRes.asset.tags.includes(QUICK_NOTE_ARCHIVED_TAG));
    assert.ok(fs.existsSync(path.join(getBlobsDir(root), QUICK_NOTE_ARCHIVE_DIR, "Redis 缓存穿透备忘.md")));

    const comp = getCompanionNote(root, q1.id);
    assert.ok(comp.markdown.includes("原始人工备注"));
    assert.ok(comp.markdown.includes("已转化为 pattern 笔记"));

    assert.deepEqual(countPendingQuickNotes(root), { pendingCount: 1, archivedCount: 1 });
    assert.equal(listQuickNotes(root, { includeArchived: false }).items.length, 1);
    assert.equal(listQuickNotes(root, { includeArchived: true }).items.length, 2);
    assert.equal(listQuickNotes(root, { includeArchived: true, limit: 1 }).items.length, 1);

    const hits = searchVault(root, { query: "布隆过滤器" });
    assert.ok(hits.some((h) => h.id === q1.id));
    assert.equal(q2.id !== q1.id, true);
  });

  it("renames managed and linked files with conflict policy, case-only rename & validation", async () => {
    const root = makeTempDir("myvibe-rnf-");
    const extDir = makeTempDir("myvibe-rnf-ext-");

    const f1 = await createVaultTextFile(root, {
      sourceMode: "managed",
      dirPath: "笔记区",
      name: "alpha.txt",
      content: "uniqueRenameToken body"
    });
    const f2 = await createVaultTextFile(root, {
      sourceMode: "managed",
      dirPath: "笔记区",
      name: "beta.txt",
      content: "other file"
    });

    // 保留扩展名重命名 + 搜索同步
    const rKeep = await renameVaultFile(root, { id: f1.id, newName: "alphaRenamed" });
    assert.equal(rKeep.newTitle, "笔记区/alphaRenamed.txt");
    assert.equal(rKeep.asset.ext, ".txt");
    assert.ok(fs.existsSync(rKeep.newPath));
    assert.ok(searchVault(root, { query: "alphaRenamed" }).some((h) => h.id === f1.id));

    // 显式变更扩展名（.txt -> .md）并验证元信息重算
    const rExt = await renameVaultFile(root, { id: f1.id, newName: "alphaDoc.md" });
    assert.equal(rExt.newTitle, "笔记区/alphaDoc.md");
    assert.equal(rExt.asset.ext, ".md");
    assert.equal(rExt.asset.category, "markdown");

    // Windows 仅改大小写中转重命名
    const rCase = await renameVaultFile(root, { id: f1.id, newName: "AlphaDoc.md" });
    assert.equal(rCase.newTitle, "笔记区/AlphaDoc.md");
    assert.equal(path.basename(rCase.newPath), "AlphaDoc.md");

    // 冲突策略 error 与 rename
    await assert.rejects(
      () => renameVaultFile(root, { id: f1.id, newName: "beta.txt", conflictPolicy: "error" }),
      /同名/
    );
    const rAuto = await renameVaultFile(root, { id: f1.id, newName: "beta.txt", conflictPolicy: "rename" });
    assert.equal(rAuto.newTitle, "笔记区/beta (2).txt");
    assert.equal(rAuto.renamedFrom, "beta.txt");
    assert.ok(f2.id);

    // 拒绝路径分隔符与目录穿越
    await assert.rejects(() => renameVaultFile(root, { id: f1.id, newName: "../evil.txt" }), /分隔符/);
    await assert.rejects(() => renameVaultFile(root, { id: f1.id, newName: ".." }), /不能/);

    // 外链文件重命名
    const extPath = path.join(extDir, "extOrig.md");
    fs.writeFileSync(extPath, "linked rename searchable token", "utf8");
    const linked = await ingestVaultFile(root, { sourcePath: extPath, sourceMode: "linked" });
    const rLinked = await renameVaultFile(root, { id: linked.id, newName: "extRenamed.md" });
    assert.equal(rLinked.newTitle, "extRenamed.md");
    assert.ok(fs.existsSync(path.join(extDir, "extRenamed.md")));
    assert.ok(!fs.existsSync(extPath));
    assert.ok(searchVault(root, { query: "extRenamed" }).some((h) => h.id === linked.id));
  });

  it("renames managed & linked custom folders atomically with nested assets and vault-folders.json", async () => {
    const root = makeTempDir("myvibe-rnfdir-");
    const extBase = makeTempDir("myvibe-rnfdir-ext-");

    createVaultCustomFolder(root, { sourceMode: "managed", name: "work" });
    createVaultCustomFolder(root, { sourceMode: "managed", parentDirPath: "work", name: "specs" });
    const doc = await createVaultTextFile(root, {
      sourceMode: "managed",
      dirPath: "work/specs",
      name: "design.md",
      content: "folder rename content"
    });

    await assert.rejects(
      () => renameVaultCustomFolder(root, { sourceMode: "managed", dirPath: "", newName: "x" }),
      /根目录/
    );
    await assert.rejects(
      () => renameVaultCustomFolder(root, { sourceMode: "managed", dirPath: "work", newName: ".." }),
      /非法/
    );

    const resManaged = await renameVaultCustomFolder(root, {
      sourceMode: "managed",
      dirPath: "work",
      newName: "projects"
    });
    assert.equal(resManaged.newDirPath, "projects");
    assert.equal(resManaged.updatedAssetCount, 1);

    const detail = await getVaultFileDetail(root, doc.id);
    assert.equal(detail.asset.title, "projects/specs/design.md");
    assert.ok(fs.existsSync(detail.asset.resolvedPath));
    const folders = listVaultCustomFolders(root);
    assert.ok(folders.some((f) => f.sourceMode === "managed" && f.dirPath === "projects"));
    assert.ok(folders.some((f) => f.sourceMode === "managed" && f.dirPath === "projects/specs"));
    assert.ok(searchVault(root, { query: "projects" }).some((h) => h.id === doc.id));

    // 外链目录重命名
    const extSub = createVaultCustomFolder(root, { sourceMode: "linked", parentDirPath: extBase, name: "raw-notes" });
    const extFile = await createVaultTextFile(root, {
      sourceMode: "linked",
      dirPath: extSub.dirPath,
      name: "todo.md",
      content: "linked folder item"
    });
    const resLinked = await renameVaultCustomFolder(root, {
      sourceMode: "linked",
      dirPath: extSub.dirPath,
      newName: "done-notes"
    });
    assert.equal(resLinked.updatedAssetCount, 1);
    const linkedAfter = await getVaultFileDetail(root, extFile.id);
    assert.ok(linkedAfter.asset.resolvedPath.includes("done-notes"));
    assert.ok(fs.existsSync(linkedAfter.asset.resolvedPath));
  });

  it("exports single file and folder tree with overwrite protection", async () => {
    const root = makeTempDir("myvibe-exp-");
    const outDir = makeTempDir("myvibe-exp-out-");

    const f1 = await createVaultTextFile(root, {
      sourceMode: "managed",
      dirPath: "导出演示/子目录",
      name: "one.md",
      content: "# Hello Export"
    });

    const targetFile = path.join(outDir, "exported.md");
    const r1 = await exportVaultFile(root, { id: f1.id, outputPath: targetFile });
    assert.equal(r1.exportedPath, targetFile);
    assert.equal(fs.readFileSync(targetFile, "utf8"), "# Hello Export");

    // 传入已有目录时自动保留原文件名并拦截同路径自覆写
    const dirTargetRes = await exportVaultFile(root, { id: f1.id, outputPath: outDir });
    assert.equal(dirTargetRes.exportedPath, path.join(outDir, "one.md"));
    await assert.rejects(
      () => exportVaultFile(root, { id: f1.id, outputPath: f1.resolvedPath, overwrite: true }),
      /不能与源文件位置相同/
    );

    await assert.rejects(() => exportVaultFile(root, { id: f1.id, outputPath: targetFile, overwrite: false }), /已存在/);
    await createVaultTextFile(root, {
      sourceMode: "managed",
      dirPath: "导出演示",
      name: "rootNote.txt",
      content: "root body"
    });

    const r2 = await exportVaultFile(root, { id: f1.id, outputPath: targetFile, overwrite: true });
    assert.ok(r2.size > 0);

    const folderOut = path.join(outDir, "tree-dump");
    const rf = await exportVaultFolder(root, {
      sourceMode: "managed",
      dirPath: "导出演示",
      outputDir: folderOut
    });
    assert.equal(rf.exportedFiles.length, 2);
    assert.ok(fs.existsSync(path.join(folderOut, "子目录", "one.md")));
    assert.ok(fs.existsSync(path.join(folderOut, "rootNote.txt")));
  });

  it("updates text file content (replace/append), metadata & guards binary files", async () => {
    const root = makeTempDir("myvibe-upd-");
    const f = await createVaultTextFile(root, {
      sourceMode: "managed",
      dirPath: "草稿",
      name: "draft.md",
      content: "第一行"
    });

    await updateVaultTextFile(root, { id: f.id, content: "第二行", mode: "append" });
    let detail = await getVaultFileDetail(root, f.id);
    assert.equal(detail.inlineContent, "第一行\n第二行");

    const updated = await updateVaultTextFile(root, {
      id: f.id,
      content: "完整正文",
      mode: "replace",
      newName: "final.md",
      targetFolder: "归档区",
      tags: ["已完成", "核心"],
      pinned: true
    });
    assert.equal(updated.title, "归档区/final.md");
    assert.equal(updated.pinned, true);
    assert.deepEqual(updated.tags.sort(), ["已完成", "核心"]);
    detail = await getVaultFileDetail(root, f.id);
    assert.equal(detail.inlineContent, "完整正文");

    // 校验二进制重文件禁止改写正文
    const binPath = path.join(root, "sample.png");
    fs.writeFileSync(binPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const binAsset = await ingestVaultFile(root, { sourcePath: binPath, sourceMode: "managed" });
    await assert.rejects(
      () => updateVaultTextFile(root, { id: binAsset.id, content: "corrupt" }),
      /只读/
    );
  });
});
