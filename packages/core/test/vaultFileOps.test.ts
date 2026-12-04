import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  closeAllDatabases,
  copyBuffersToVaultFolder,
  copyPathsToVaultFolder,
  copyVaultFileToFolder,
  createVaultCustomFolder,
  getCompanionNote,
  getDatabase,
  getVaultFileDetail,
  ingestVaultFile,
  listVaultFiles,
  moveVaultFileToFolder,
  refreshVaultHealth,
  registerWatchedFolder,
  searchVault,
  startVaultFolderWatcher,
  toggleVaultFilePin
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

describe("vault physical copy, move & watcher concurrency guards", () => {
  it("moves files across all 4 managed/linked transitions while preserving id, pin, tags, companion, multimodal chunks & FTS", async () => {
    const root = makeTempDir("myvibe-move-root-");
    const extBase = makeTempDir("myvibe-move-ext-");
    const extDirA = createVaultCustomFolder(root, { sourceMode: "linked", parentDirPath: extBase, name: "linked-a" }).dirPath;
    const extDirB = createVaultCustomFolder(root, { sourceMode: "linked", parentDirPath: extBase, name: "linked-b" }).dirPath;

    // 1. 准备托管文件 + 标签 + 置顶 + 伴生笔记 + 模拟多模态分片
    const seedSrc = path.join(root, "seed-notes.txt");
    fs.writeFileSync(seedSrc, "alpha keyword inside original body", "utf8");
    const managedAsset = await ingestVaultFile(root, {
      sourcePath: seedSrc,
      sourceMode: "managed",
      title: "seed-notes.txt",
      tags: ["重要项目", "设计稿"],
      companionNote: "伴生关键检索备注：包含原始设计结论"
    });
    toggleVaultFilePin(root, managedAsset.id, true);

    const db = getDatabase(root);
    db.prepare(
      "INSERT INTO extracted_chunks (asset_id, chunk_index, locator, raw_text, token_estimate) VALUES (?, ?, ?, ?, ?)"
    ).run(managedAsset.id, 99, "多模态解析 (flash-vision)", "图表多模态核心识别结论XYZ", 18);

    // 1a. 同目录移动应无操作（unchanged: true）
    const noopRes = await moveVaultFileToFolder(root, {
      id: managedAsset.id,
      target: { sourceMode: "managed", dirPath: "" }
    });
    assert.equal(noopRes.moved, false);
    assert.equal(noopRes.unchanged, true);

    // 1b. managed -> managed（移入二级目录 work/specs）
    const m2m = await moveVaultFileToFolder(root, {
      id: managedAsset.id,
      target: { sourceMode: "managed", dirPath: "work/specs" }
    });
    assert.equal(m2m.moved, true);
    assert.equal(m2m.asset.id, managedAsset.id);
    assert.equal(m2m.asset.title, "work/specs/seed-notes.txt");
    assert.equal(m2m.asset.pinned, true);
    assert.deepEqual(m2m.asset.tags, ["重要项目", "设计稿"].sort((a, b) => a.localeCompare(b)));
    assert.equal(fs.existsSync(m2m.asset.resolvedPath), true);

    // 1c. managed -> linked（移出托管到 extDirA，并清理原 blobs 物理文件）
    const oldBlobPath = m2m.asset.resolvedPath;
    const m2l = await moveVaultFileToFolder(root, {
      id: managedAsset.id,
      target: { sourceMode: "linked", dirPath: extDirA }
    });
    assert.equal(m2l.moved, true);
    assert.equal(m2l.asset.sourceMode, "linked");
    assert.equal(m2l.asset.resolvedPath, path.join(extDirA, "seed-notes.txt"));
    assert.equal(fs.existsSync(m2l.asset.resolvedPath), true);
    assert.equal(fs.existsSync(oldBlobPath), false);

    // 1d. linked -> linked（由 extDirA 移动到已有同名文件的 extDirB，触发 (2) 重名避让并保留多模态分片）
    const blockerInB = path.join(extDirB, "seed-notes.txt");
    fs.writeFileSync(blockerInB, "occupied in b", "utf8");
    const l2l = await moveVaultFileToFolder(root, {
      id: managedAsset.id,
      target: { sourceMode: "linked", dirPath: extDirB }
    });
    assert.equal(l2l.moved, true);
    assert.equal(l2l.renamedFrom, "seed-notes.txt");
    assert.equal(l2l.asset.resolvedPath, path.join(extDirB, "seed-notes (2).txt"));
    assert.equal(l2l.asset.title, "seed-notes (2).txt");
    assert.equal(fs.existsSync(path.join(extDirA, "seed-notes.txt")), false);
    assert.equal(fs.existsSync(l2l.asset.resolvedPath), true);
    assert.equal(fs.readFileSync(blockerInB, "utf8"), "occupied in b");

    // 1e. linked -> managed（移入托管目录 11，删除 extDirB 的物理源文件并保留全部元数据与分片）
    const linkedPathBeforeManaged = l2l.asset.resolvedPath;
    const l2m = await moveVaultFileToFolder(root, {
      id: managedAsset.id,
      target: { sourceMode: "managed", dirPath: "11" }
    });
    assert.equal(l2m.moved, true);
    assert.equal(l2m.asset.sourceMode, "managed");
    assert.equal(l2m.asset.title, "11/seed-notes (2).txt");
    assert.equal(fs.existsSync(linkedPathBeforeManaged), false);
    assert.equal(fs.existsSync(l2m.asset.resolvedPath), true);
    assert.equal(l2m.asset.pinned, true);
    assert.equal(getCompanionNote(root, managedAsset.id).markdown.trim(), "伴生关键检索备注：包含原始设计结论");

    const detail = await getVaultFileDetail(root, managedAsset.id);
    assert.ok(detail.chunks.some((c) => c.locator.startsWith("多模态解析")));
    const hits = searchVault(root, { query: "图表多模态核心识别结论XYZ" });
    assert.ok(hits.some((h) => h.id === managedAsset.id));

    // 2. 无扩展名的 HTML 标题文件从 managed 移至 linked 时自动补齐 .html 扩展名
    const rawHtml = path.join(root, "report.html");
    fs.writeFileSync(rawHtml, "<html><head><title>前端性能洞察报告</title></head><body>OK</body></html>", "utf8");
    const htmlAsset = await ingestVaultFile(root, {
      sourcePath: rawHtml,
      sourceMode: "managed"
    });
    assert.equal(htmlAsset.title, "前端性能洞察报告");
    const movedHtml = await moveVaultFileToFolder(root, {
      id: htmlAsset.id,
      target: { sourceMode: "linked", dirPath: extDirA }
    });
    assert.equal(path.extname(movedHtml.asset.resolvedPath).toLowerCase(), ".html");
    assert.equal(fs.existsSync(movedHtml.asset.resolvedPath), true);

    // 3. 断链源文件移动明确报错且不破坏原记录
    const extBroken = path.join(extDirA, "gone.txt");
    fs.writeFileSync(extBroken, "temporary", "utf8");
    const brokenAsset = await ingestVaultFile(root, { sourcePath: extBroken, sourceMode: "linked" });
    fs.rmSync(extBroken, { force: true });
    await assert.rejects(
      () =>
        moveVaultFileToFolder(root, {
          id: brokenAsset.id,
          target: { sourceMode: "managed", dirPath: "" }
        }),
      /不存在或已断链/
    );
  });

  it("physically copies existing assets across folders and same-folder duplicates with cloned companion/tags/chunks", async () => {
    const root = makeTempDir("myvibe-copy-root-");
    const extBase = makeTempDir("myvibe-copy-ext-");
    const targetDir = createVaultCustomFolder(root, { sourceMode: "linked", parentDirPath: extBase, name: "drop-target" }).dirPath;

    const origFile = path.join(root, "architecture.md");
    fs.writeFileSync(origFile, "# 核心架构\n包含关键检索词汇 ArchitectureToken", "utf8");
    const orig = await ingestVaultFile(root, {
      sourcePath: origFile,
      sourceMode: "managed",
      title: "architecture.md",
      tags: ["架构", "核心"],
      companionNote: "伴生说明：仅复制测试验证"
    });
    toggleVaultFilePin(root, orig.id, true);

    const db = getDatabase(root);
    db.prepare(
      "INSERT INTO extracted_chunks (asset_id, chunk_index, locator, raw_text, token_estimate) VALUES (?, ?, ?, ?, ?)"
    ).run(orig.id, 50, "多模态解析 (vision)", "多模态附加分片内容", 12);

    // 同目录复制生成 (2) 副本，新副本独立存在且取消置顶
    const sameDup = await copyVaultFileToFolder(root, {
      id: orig.id,
      target: { sourceMode: "managed", dirPath: "" }
    });
    assert.notEqual(sameDup.id, orig.id);
    assert.equal(sameDup.title, "architecture (2).md");
    assert.equal(Boolean(sameDup.pinned), false);
    assert.notEqual(sameDup.resolvedPath, orig.resolvedPath);
    assert.equal(fs.existsSync(sameDup.resolvedPath), true);
    assert.deepEqual(sameDup.tags, orig.tags);
    assert.equal(getCompanionNote(root, sameDup.id).markdown.trim(), "伴生说明：仅复制测试验证");
    const sameDupDetail = await getVaultFileDetail(root, sameDup.id);
    assert.ok(sameDupDetail.chunks.some((c) => c.locator.startsWith("多模态解析")));

    // 跨模式复制到外链真实目录
    const linkedCopy = await copyVaultFileToFolder(root, {
      id: orig.id,
      target: { sourceMode: "linked", dirPath: targetDir }
    });
    assert.equal(linkedCopy.sourceMode, "linked");
    assert.equal(linkedCopy.resolvedPath, path.join(targetDir, "architecture.md"));
    assert.equal(fs.existsSync(linkedCopy.resolvedPath), true);
    assert.equal(fs.readFileSync(linkedCopy.resolvedPath, "utf8"), fs.readFileSync(orig.resolvedPath, "utf8"));
  });

  it("physically copies external files, nested folders, and buffers into selected folders and blocks self-copy", async () => {
    const root = makeTempDir("myvibe-paste-root-");
    const extBase = makeTempDir("myvibe-paste-ext-");
    const externalSrcDir = path.join(extBase, "external-src");
    const nestedSub = path.join(externalSrcDir, "nested");
    fs.mkdirSync(nestedSub, { recursive: true });
    const destLinkedDir = createVaultCustomFolder(root, { sourceMode: "linked", parentDirPath: extBase, name: "dest-folder" }).dirPath;

    const singleFile = path.join(root, "clipboard-item.txt");
    fs.writeFileSync(singleFile, "clipboard payload text", "utf8");
    const folderFileA = path.join(externalSrcDir, "readme.md");
    const folderFileB = path.join(nestedSub, "deep.txt");
    fs.writeFileSync(folderFileA, "root readme", "utf8");
    fs.writeFileSync(folderFileB, "deep text", "utf8");

    // 1. 单文件 + 嵌套目录复制到外链真实目录
    const linkedRes = await copyPathsToVaultFolder(root, {
      paths: [singleFile, externalSrcDir],
      target: { sourceMode: "linked", dirPath: destLinkedDir }
    });
    assert.equal(linkedRes.folderCount, 1);
    assert.equal(linkedRes.imported.length, 3);
    assert.equal(fs.existsSync(path.join(destLinkedDir, "clipboard-item.txt")), true);
    assert.equal(fs.existsSync(path.join(destLinkedDir, "external-src", "readme.md")), true);
    assert.equal(fs.existsSync(path.join(destLinkedDir, "external-src", "nested", "deep.txt")), true);

    // 2. 禁止将外链目录复制到自身内部
    registerWatchedFolder(root, externalSrcDir);
    await assert.rejects(
      () =>
        copyPathsToVaultFolder(root, {
          paths: [externalSrcDir],
          target: { sourceMode: "linked", dirPath: nestedSub }
        }),
      /自身或子目录/
    );

    // 3. 内存截图字节流直接复制到托管子目录与外链目录
    const bufManaged = await copyBuffersToVaultFolder(root, {
      files: [{ fileName: "clip.txt", base64: Buffer.from("managed buffer").toString("base64") }],
      target: { sourceMode: "managed", dirPath: "inbox" }
    });
    assert.equal(bufManaged.length, 1);
    assert.equal(bufManaged[0].sourceMode, "managed");
    assert.equal(bufManaged[0].title, "inbox/clip.txt");

    const bufLinked = await copyBuffersToVaultFolder(root, {
      files: [{ fileName: "clip.txt", base64: Buffer.from("linked buffer").toString("base64") }],
      target: { sourceMode: "linked", dirPath: destLinkedDir }
    });
    assert.equal(bufLinked.length, 1);
    assert.equal(bufLinked[0].sourceMode, "linked");
    assert.equal(bufLinked[0].resolvedPath, path.join(destLinkedDir, "clip.txt"));
    assert.equal(fs.readFileSync(bufLinked[0].resolvedPath, "utf8"), "linked buffer");
  });

  it("eliminates duplicates and false missing_source races when live watcher runs concurrently with copy & move", async () => {
    const root = makeTempDir("myvibe-watch-race-");
    const watchA = path.join(root, "watch-a");
    const watchB = path.join(root, "watch-b");
    fs.mkdirSync(watchA, { recursive: true });
    fs.mkdirSync(watchB, { recursive: true });

    const f1 = path.join(watchA, "doc-one.txt");
    const f2 = path.join(watchA, "doc-two.txt");
    fs.writeFileSync(f1, "watched file one content", "utf8");
    fs.writeFileSync(f2, "watched file two content", "utf8");

    registerWatchedFolder(root, watchA);
    registerWatchedFolder(root, watchB);
    const asset1 = await ingestVaultFile(root, { sourcePath: f1, sourceMode: "linked" });
    const asset2 = await ingestVaultFile(root, { sourcePath: f2, sourceMode: "linked" });

    const watcher = startVaultFolderWatcher(root);
    try {
      // 并发触发物理复制、跨目录移动与全量健康巡检，模拟 Windows 下 fs.watch 并发竞争
      const [, copiedIntoB, movedToB] = await Promise.all([
        refreshVaultHealth(root),
        copyVaultFileToFolder(root, {
          id: asset1.id,
          target: { sourceMode: "linked", dirPath: watchB }
        }),
        moveVaultFileToFolder(root, {
          id: asset2.id,
          target: { sourceMode: "linked", dirPath: watchB }
        }),
        refreshVaultHealth(root)
      ]);

      // 等待超过 900ms 防抖窗口，让任何残留 fs.watch 回调完成执行
      await new Promise((resolve) => setTimeout(resolve, 1150));

      const finalList = listVaultFiles(root).items;
      assert.equal(finalList.length, 3);
      assert.equal(
        finalList.filter((i) => i.indexStatus === "missing_source").length,
        0,
        "watched move/copy must not trigger false missing_source"
      );

      // 无重复 filePath 记录
      const uniquePaths = new Set(finalList.map((i) => i.resolvedPath.toLowerCase()));
      assert.equal(uniquePaths.size, 3);
      assert.equal(copiedIntoB.resolvedPath, path.join(watchB, "doc-one.txt"));
      assert.equal(movedToB.asset.resolvedPath, path.join(watchB, "doc-two.txt"));
      assert.equal(fs.existsSync(f2), false);
      assert.equal(fs.existsSync(movedToB.asset.resolvedPath), true);
    } finally {
      watcher.stop();
    }
  });
});
