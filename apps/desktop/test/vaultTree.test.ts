import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { VaultAsset } from "@myvibe/core";
import {
  buildVaultFolderTree,
  collectSubtreeKeys,
  compareNaturalFileName,
  compareNaturalText,
  comparePinnedEntries,
  compareVaultFileEntries,
  computeVaultScopeItems,
  extractFolderAndShortName,
  filterVaultDecorated,
  findAncestorPathKeys,
  flattenFolderTree,
  getPinnedDecoratedItems
} from "../src/renderer/src/components/vault/vaultTreeBuilder.js";
import {
  canDropVaultFileOnFolder,
  normalizeClientPathForMatch,
  resolveInternalPasteTarget
} from "../src/renderer/src/components/vault/vaultTransferRules.js";
import { purgePoisonedGenericIconEntries } from "../src/shared/agentIcons.js";

function makeAsset(overrides: Partial<VaultAsset> & { id: string }): VaultAsset {
  const sourceMode = overrides.sourceMode || "linked";
  const resolvedPath =
    overrides.resolvedPath ||
    (sourceMode === "managed"
      ? `D:\\myvibe-data\\blobs\\${overrides.title || `${overrides.id}.md`}`
      : `D:\\docs\\project-a\\${overrides.title || `${overrides.id}.md`}`);
  const inferredTitle =
    overrides.title || resolvedPath.replace(/\\/g, "/").split("/").pop() || `${overrides.id}.md`;
  const { id, title: _ignoredTitle, ...rest } = overrides;
  return {
    id,
    kind: "file",
    subKind: "light_text",
    category: "markdown",
    formatLabel: "Markdown",
    title: inferredTitle,
    summary: "",
    sourceMode,
    openMode: "inline_edit",
    filePath: sourceMode === "managed" ? `blobs/${inferredTitle}` : resolvedPath,
    resolvedPath,
    ext: ".md",
    companionNotePath: `companion-notes/${id}.md`,
    companionPreview: "",
    tags: [],
    hasSensitiveHint: false,
    fileSize: 256,
    fileMtimeMs: 1700000000000,
    contentHash: "abc123",
    indexStatus: "ready",
    chunkCount: 1,
    pinned: false,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...rest
  };
}

describe("vault file tree builder & deleted source handling", () => {
  it("keeps pinned missing_source files visible with broken-link badge/filter and updates cleanly on unpin/remove", () => {
    const items: VaultAsset[] = [
      makeAsset({
        id: "f1",
        title: "readme.md",
        resolvedPath: "D:\\workspace\\docs\\guides\\readme.md",
        pinned: true,
        pinnedAt: "2026-12-04T10:00:00.000Z",
        indexStatus: "missing_source"
      }),
      makeAsset({
        id: "f2",
        title: "spec.md",
        resolvedPath: "D:\\workspace\\docs\\guides\\spec.md",
        pinned: false
      }),
      makeAsset({
        id: "f3",
        title: "handbook/intro.md",
        sourceMode: "managed",
        pinned: true,
        pinnedAt: "2026-12-04T11:00:00.000Z"
      })
    ];

    const decorated = items.map(extractFolderAndShortName);

    // 1. 范围统计包含「断链 (1)」
    const scopes = computeVaultScopeItems(decorated, "all");
    const missingScope = scopes.find((s) => s.value === "missing");
    assert.ok(missingScope);
    assert.equal(missingScope.count, 1);

    // 2. 「已置顶」按 pinnedAt 倒序排列（f3 在前，断链的 f1 仍在队列且保留 missing_source 状态）
    const pinnedQuick = getPinnedDecoratedItems(decorated);
    assert.deepEqual(
      pinnedQuick.map((d) => [d.item.id, d.item.indexStatus]),
      [
        ["f3", "ready"],
        ["f1", "missing_source"]
      ]
    );

    // 3. 原文件夹内部：断链但置顶的 f1 排在同一目录下的 f2 之前
    const tree = buildVaultFolderTree(decorated, [], { isFiltering: false });
    const flatFolders = flattenFolderTree(tree);
    const guidesFolder = flatFolders.find((n) => n.dirPath.endsWith("guides"));
    assert.ok(guidesFolder);
    assert.deepEqual(
      guidesFolder.items.map((x) => x.item.id),
      ["f1", "f2"]
    );

    // 4. 切换至「断链」筛选：只剩 f1，「已置顶」和树形节点只出现含断链的目录
    const missingOnly = filterVaultDecorated(decorated, { activeScope: "missing" });
    assert.deepEqual(
      missingOnly.map((x) => x.item.id),
      ["f1"]
    );
    assert.deepEqual(
      getPinnedDecoratedItems(missingOnly).map((x) => x.item.id),
      ["f1"]
    );
    const missingTree = buildVaultFolderTree(missingOnly, [], { isFiltering: false });
    assert.equal(missingTree.length, 1);
    assert.equal(missingTree[0].totalCount, 1);

    // 5. 移除该断链文件后：目录内仍剩 f2（目录保留），断链数清零且置顶栏只剩 f3
    const afterDeleteDecorated = items
      .filter((x) => x.id !== "f1")
      .map(extractFolderAndShortName);
    assert.equal(
      computeVaultScopeItems(afterDeleteDecorated, "all").some((s) => s.value === "missing"),
      false
    );
    assert.deepEqual(
      getPinnedDecoratedItems(afterDeleteDecorated).map((x) => x.item.id),
      ["f3"]
    );
    const afterDeleteFlat = [...afterDeleteDecorated].sort(comparePinnedEntries);
    assert.equal(afterDeleteFlat[0]?.item.id, "f3");
  });

  it("removes exhausted non-custom folders while preserving empty custom folders only when not filtering", () => {
    const emptyCustom = {
      key: "managed:scratch",
      name: "scratch",
      parentKey: "managed:__root",
      sourceMode: "managed" as const,
      dirPath: "scratch"
    };
    const fileInLinked = makeAsset({
      id: "link-only",
      title: "notes.txt",
      resolvedPath: "D:\\temp-only\\notes.txt"
    });

    // 有文件时两个目录都存在；清空普通外链文件夹后，普通目录消失而手动新建的空目录保留
    const treeFull = buildVaultFolderTree([extractFolderAndShortName(fileInLinked)], [emptyCustom], {
      isFiltering: false
    });
    assert.equal(flattenFolderTree(treeFull).some((n) => n.key === "linked:d:/temp-only"), true);
    assert.equal(flattenFolderTree(treeFull).some((n) => n.key === "managed:scratch"), true);

    const treeAfterRemove = buildVaultFolderTree([], [emptyCustom], { isFiltering: false });
    assert.equal(flattenFolderTree(treeAfterRemove).some((n) => n.key === "linked:d:/temp-only"), false);
    assert.equal(flattenFolderTree(treeAfterRemove).some((n) => n.key === "managed:scratch"), true);

    // 搜索或筛选期间隐藏空目录
    const treeFiltered = buildVaultFolderTree([], [emptyCustom], { isFiltering: true });
    assert.equal(treeFiltered.length, 0);
  });

  it("builds nested managed and linked parent containers while never merging generic system dirs", () => {
    const items = [
      makeAsset({ id: "m1", sourceMode: "managed", title: "work/reports/q1.md" }),
      makeAsset({ id: "l1", resolvedPath: "D:\\samples\\pdfs\\a.pdf" }),
      makeAsset({ id: "l2", resolvedPath: "D:\\samples\\web\\b.md" }),
      // 通用系统目录（Desktop / Downloads）下的散落目录不应合成为一个父目录节点
      makeAsset({ id: "s1", resolvedPath: "C:\\Users\\alice\\Desktop\\proj1\\x.md" }),
      makeAsset({ id: "s2", resolvedPath: "C:\\Users\\alice\\Desktop\\proj2\\y.md" })
    ].map(extractFolderAndShortName);

    const roots = buildVaultFolderTree(items, [], { isFiltering: false });

    // managed:__root -> work -> reports -> q1.md
    const managedRoot = roots.find((r) => r.key === "managed:__root");
    assert.ok(managedRoot);
    assert.equal(managedRoot.totalCount, 1);
    assert.equal(managedRoot.children[0]?.label, "work");
    assert.equal(managedRoot.children[0]?.children[0]?.label, "reports");

    // D:/samples 自动聚合 pdfs 和 web
    const samplesRoot = roots.find((r) => r.key === "linked:d:/samples");
    assert.ok(samplesRoot);
    assert.equal(samplesRoot.totalCount, 2);
    assert.deepEqual(
      samplesRoot.children.map((c) => c.leafDirName),
      ["pdfs", "web"]
    );

    // Desktop 未被合成为容器节点，proj1 与 proj2 各自保持独立根节点
    assert.equal(roots.some((r) => r.key === "linked:c:/users/alice/desktop"), false);
    assert.ok(roots.some((r) => r.key === "linked:c:/users/alice/desktop/proj1"));
    assert.ok(roots.some((r) => r.key === "linked:c:/users/alice/desktop/proj2"));

    // 路径追踪与子树收起收集
    const ownerPath = findAncestorPathKeys(roots, "m1");
    assert.deepEqual(ownerPath, ["managed:__root", "managed:work", "managed:work/reports"]);
    const collapsedKeys = collectSubtreeKeys(samplesRoot);
    assert.deepEqual(collapsedKeys, [
      "linked:d:/samples",
      "linked:d:/samples/pdfs",
      "linked:d:/samples/web"
    ]);
  });

  it("sorts subfolders naturally by leafDirName and sorts direct files deterministically independent of updatedAt", () => {
    const customFolders = [
      { key: "managed:11", name: "11", parentKey: "managed:__root", sourceMode: "managed" as const, dirPath: "11" },
      { key: "managed:2", name: "2", parentKey: "managed:__root", sourceMode: "managed" as const, dirPath: "2" },
      { key: "managed:10", name: "10", parentKey: "managed:__root", sourceMode: "managed" as const, dirPath: "10" },
      { key: "managed:哈基米", name: "哈基米", parentKey: "managed:__root", sourceMode: "managed" as const, dirPath: "哈基米" }
    ];

    // 故意按倒序/乱序 updatedAt 注入文件，验证树构建与平铺列表不会沿用 SQLite 插入乱序
    const items: VaultAsset[] = [
      makeAsset({
        id: "m-pin-newer",
        sourceMode: "managed",
        title: "image.png",
        pinned: true,
        pinnedAt: "2026-12-04T12:00:00.000Z",
        updatedAt: "2026-12-03T12:28:12.000Z"
      }),
      makeAsset({
        id: "m-unpinned-copy",
        sourceMode: "managed",
        title: "image.png",
        pinned: false,
        updatedAt: "2026-12-03T10:43:09.000Z"
      }),
      makeAsset({
        id: "m-unnamed-2",
        sourceMode: "managed",
        title: "未命名 (2).txt",
        updatedAt: "2026-12-03T09:26:40.000Z"
      }),
      makeAsset({
        id: "m-unnamed-1",
        sourceMode: "managed",
        title: "未命名.txt",
        updatedAt: "2026-12-03T09:08:28.000Z"
      }),
      makeAsset({
        id: "m-github",
        sourceMode: "managed",
        title: "github-token.txt",
        updatedAt: "2026-12-03T06:55:36.847Z"
      }),
      makeAsset({
        id: "m-gitee",
        sourceMode: "managed",
        title: "gitee-token.txt",
        updatedAt: "2026-12-03T06:55:36.837Z"
      }),
      makeAsset({
        id: "m-gitcode",
        sourceMode: "managed",
        title: "gitcode-token.txt",
        updatedAt: "2026-12-03T06:55:36.828Z"
      }),
      makeAsset({
        id: "m-sub-doc",
        sourceMode: "managed",
        title: "aaa/nested/doc.txt",
        updatedAt: "2026-12-03T05:00:00.000Z"
      }),
      makeAsset({
        id: "l-q37",
        resolvedPath: "D:\\exam\\images\\题37_图1.png.txt",
        updatedAt: "2026-12-03T07:24:22.213Z"
      }),
      makeAsset({
        id: "l-q26",
        resolvedPath: "D:\\exam\\images\\题26_图1.png.txt",
        updatedAt: "2026-12-03T07:24:22.173Z"
      }),
      makeAsset({
        id: "l-q1",
        resolvedPath: "D:\\exam\\images\\题1_图1.png.txt",
        updatedAt: "2026-12-03T07:24:22.147Z"
      })
    ];

    const decorated = items.map(extractFolderAndShortName);
    const roots = buildVaultFolderTree(decorated, customFolders, { isFiltering: false });
    const managedRoot = roots.find((r) => r.key === "managed:__root");
    assert.ok(managedRoot);

    // 1. 子目录规范化为 leafDirName 并按中文自然数字排序（2 -> 10 -> 11 -> 哈基米 -> aaa）
    assert.deepEqual(
      managedRoot.children.map((c) => c.label),
      ["2", "10", "11", "哈基米", "aaa"].sort(compareNaturalText)
    );
    const childLabels = managedRoot.children.map((c) => c.label);
    assert.ok(childLabels.indexOf("2") < childLabels.indexOf("10"));
    assert.ok(childLabels.indexOf("10") < childLabels.indexOf("11"));

    // 2. 本地托管库直属文件：置顶优先，未置顶按「词干优先 + 自然数字」稳定排序
    const managedNames = managedRoot.items.map((e) => `${e.item.id}:${e.shortName}`);
    assert.equal(managedNames[0], "m-pin-newer:image.png");
    const unpinnedManagedNames = managedRoot.items.slice(1).map((e) => e.shortName);
    assert.deepEqual(
      unpinnedManagedNames,
      ["未命名 (2).txt", "未命名.txt", "gitcode-token.txt", "gitee-token.txt", "github-token.txt", "image.png"].sort(
        compareNaturalFileName
      )
    );
    assert.ok(
      unpinnedManagedNames.indexOf("未命名.txt") < unpinnedManagedNames.indexOf("未命名 (2).txt")
    );
    assert.ok(
      unpinnedManagedNames.indexOf("gitcode-token.txt") < unpinnedManagedNames.indexOf("gitee-token.txt")
    );
    assert.ok(
      unpinnedManagedNames.indexOf("gitee-token.txt") < unpinnedManagedNames.indexOf("github-token.txt")
    );

    // 3. 外链数字序号文件名自然序：题1 -> 题26 -> 题37
    const examFolder = roots.find((r) => r.key === "linked:d:/exam/images");
    assert.ok(examFolder);
    assert.deepEqual(
      examFolder.items.map((e) => e.shortName),
      ["题1_图1.png.txt", "题26_图1.png.txt", "题37_图1.png.txt"]
    );

    // 4. 搜索模式下传入 preserveItemOrder: true 保留原始 BM25 相关度顺序（置顶仍优先）
    const searchTree = buildVaultFolderTree(decorated, customFolders, {
      isFiltering: true,
      preserveItemOrder: true
    });
    const searchManaged = searchTree.find((r) => r.key === "managed:__root");
    assert.ok(searchManaged);
    assert.deepEqual(
      searchManaged.items.map((e) => e.item.id),
      ["m-pin-newer", "m-unpinned-copy", "m-unnamed-2", "m-unnamed-1", "m-github", "m-gitee", "m-gitcode"]
    );

    // 5. 平铺排序对跨目录同名及同目录同名均具备确定性顺序
    const flatSameName = [
      makeAsset({ id: "b-old", resolvedPath: "D:\\proj-b\\dup.txt", updatedAt: "2026-12-01T00:00:00.000Z" }),
      makeAsset({ id: "a-old", resolvedPath: "D:\\proj-a\\dup.txt", updatedAt: "2026-12-01T00:00:00.000Z" }),
      makeAsset({ id: "a-new", resolvedPath: "D:\\proj-a\\dup.txt", updatedAt: "2026-12-02T00:00:00.000Z" })
    ]
      .map(extractFolderAndShortName)
      .sort(compareVaultFileEntries);
    assert.deepEqual(
      flatSameName.map((e) => e.item.id),
      ["a-new", "a-old", "b-old"]
    );
  });

  it("purges duplicate Windows shell generic exe icon entries while keeping distinct valid icons", () => {
    const genericBlank = "data:image/png;base64,GENERIC_BLANK_WINDOW";
    const uniqueTrae = "data:image/png;base64,TRAE_REAL_ICON";
    const cache = new Map([
      [
        "antigravity-plugin",
        { status: "hit" as const, dataUrl: genericBlank, sourcePath: "C:\\App\\Antigravity.exe", ts: 1 }
      ],
      [
        "workbuddy",
        { status: "hit" as const, dataUrl: genericBlank, sourcePath: "D:\\App\\WorkBuddy.exe", ts: 1 }
      ],
      [
        "trae",
        { status: "hit" as const, dataUrl: uniqueTrae, sourcePath: "D:\\App\\Trae.exe", ts: 1 }
      ],
      ["claude-code", { status: "hit" as const, dataUrl: genericBlank, sourcePath: "C:\\ext\\logo.png", ts: 1 }],
      ["gemini-global", { status: "miss" as const, dataUrl: "", ts: 1 }]
    ]);

    const changed = purgePoisonedGenericIconEntries(cache);
    assert.equal(changed, true);
    assert.equal(cache.has("antigravity-plugin"), false);
    assert.equal(cache.has("workbuddy"), false);
    assert.equal(cache.has("trae"), true);
    // 非 exe 的扩展静态资源与负向缓存不受影响
    assert.equal(cache.has("claude-code"), true);
    assert.equal(cache.has("gemini-global"), true);
    // 再次清理无残留变化
    assert.equal(purgePoisonedGenericIconEntries(cache), false);
  });

  it("enforces drag-drop move/copy rules, paste target precedence, and Windows path normalization", () => {
    const drag = { id: "doc_1", folderKey: "managed:11", shortName: "demo.txt" };

    // 移动模式禁止落回自身原文件夹（大小写不敏感），允许落到其他目录
    assert.equal(canDropVaultFileOnFolder(drag, "managed:11", "move"), false);
    assert.equal(canDropVaultFileOnFolder(drag, "MANAGED:11", "move"), false);
    assert.equal(canDropVaultFileOnFolder(drag, "managed:__root", "move"), true);
    assert.equal(canDropVaultFileOnFolder(drag, "linked:d:/docs", "move"), true);

    // 复制模式（Ctrl+拖拽）允许落到同一文件夹或任意其他文件夹，null 载荷始终禁止
    assert.equal(canDropVaultFileOnFolder(drag, "managed:11", "copy"), true);
    assert.equal(canDropVaultFileOnFolder(drag, "linked:d:/docs", "copy"), true);
    assert.equal(canDropVaultFileOnFolder(null, "managed:__root", "copy"), false);

    // 内部粘贴目标优先级：鼠标选中目录 > 当前选中文件所属目录 > 本地托管库兜底
    const folderA = { key: "managed:a", isManaged: true, dirPath: "a", label: "a" };
    const fileFolder = { key: "linked:d:/work", isManaged: false, dirPath: "D:/work", label: "work" };
    assert.deepEqual(resolveInternalPasteTarget(folderA, fileFolder), folderA);
    assert.deepEqual(resolveInternalPasteTarget(null, fileFolder), fileFolder);
    assert.deepEqual(resolveInternalPasteTarget(null, null), {
      key: "managed:__root",
      isManaged: true,
      dirPath: "",
      label: "本地托管库"
    });

    // 路径比较归一化（反斜杠/尾斜杠/盘符大小写一致）
    assert.equal(
      normalizeClientPathForMatch("D:\\MyVibe\\Docs\\Sub\\"),
      normalizeClientPathForMatch("d:/myvibe/docs/sub")
    );
  });

  it("isolates empty custom folders by activeScope and merges moved files into normalized folder buckets", () => {
    const emptyManaged = {
      key: "managed:哈基米",
      name: "哈基米",
      parentKey: "managed:__root",
      sourceMode: "managed" as const,
      dirPath: "哈基米"
    };
    const emptyLinked = {
      key: "linked:d:/empty-linked",
      name: "empty-linked",
      parentKey: "linked:d:",
      sourceMode: "linked" as const,
      dirPath: "D:\\empty-linked"
    };
    const allItems = [
      makeAsset({ id: "m-1", sourceMode: "managed", title: "local.txt" }),
      makeAsset({ id: "l-1", sourceMode: "linked", title: "ext.txt", resolvedPath: "D:\\ext-docs\\ext.txt" })
    ].map(extractFolderAndShortName);

    // 1. 范围页签严格隔离跨源空文件夹，防止外链/断链视图混入本地托管空目录
    const linkedTree = buildVaultFolderTree(
      filterVaultDecorated(allItems, { activeScope: "linked" }),
      [emptyManaged, emptyLinked],
      { isFiltering: false, activeScope: "linked" }
    );
    const linkedFlat = flattenFolderTree(linkedTree);
    assert.equal(linkedFlat.some((n) => n.key === "linked:d:/empty-linked"), true);
    assert.equal(linkedFlat.some((n) => n.key === "managed:哈基米"), false);
    assert.equal(linkedFlat.some((n) => n.key === "managed:__root"), false);

    const managedTree = buildVaultFolderTree(
      filterVaultDecorated(allItems, { activeScope: "managed" }),
      [emptyManaged, emptyLinked],
      { isFiltering: false, activeScope: "managed" }
    );
    const managedFlat = flattenFolderTree(managedTree);
    assert.equal(managedFlat.some((n) => n.key === "managed:哈基米"), true);
    assert.equal(managedFlat.some((n) => n.key === "linked:d:/empty-linked"), false);

    const missingTree = buildVaultFolderTree(
      filterVaultDecorated(allItems, { activeScope: "missing" }),
      [emptyManaged, emptyLinked],
      { isFiltering: false, activeScope: "missing" }
    );
    assert.equal(missingTree.length, 0);

    const allTree = buildVaultFolderTree(
      filterVaultDecorated(allItems, { activeScope: "all" }),
      [emptyManaged, emptyLinked],
      { isFiltering: false, activeScope: "all" }
    );
    const allFlat = flattenFolderTree(allTree);
    assert.equal(allFlat.some((n) => n.key === "managed:哈基米"), true);
    assert.equal(allFlat.some((n) => n.key === "linked:d:/empty-linked"), true);

    // 2. 文件移入原为空的托管自定义目录后，合并进同一目录节点且无重复空壳目录
    const movedManaged = makeAsset({
      id: "doc_moved_managed",
      sourceMode: "managed",
      title: "哈基米/谷歌账号密码.txt",
      resolvedPath: "D:\\myvibe-data\\blobs\\doc_moved_managed.txt"
    });
    const afterManagedMoveTree = buildVaultFolderTree(
      [extractFolderAndShortName(movedManaged)],
      [emptyManaged],
      { isFiltering: false, activeScope: "all" }
    );
    const hakimiNodes = flattenFolderTree(afterManagedMoveTree).filter((n) => n.key === "managed:哈基米");
    assert.equal(hakimiNodes.length, 1);
    assert.equal(hakimiNodes[0]?.totalCount, 1);
    assert.deepEqual(
      hakimiNodes[0]?.items.map((x) => x.shortName),
      ["谷歌账号密码.txt"]
    );

    // 3. 外链空目录键含尾斜杠/反斜杠/大写盘符时，移入文件后仍归并进同一个目录节点
    const emptyLinkedTrailing = {
      key: "linked:D:\\EmptyDir\\",
      name: "EmptyDir",
      parentKey: "linked:D:",
      sourceMode: "linked" as const,
      dirPath: "D:\\EmptyDir\\"
    };
    const movedLinked = makeAsset({
      id: "doc_moved_linked",
      sourceMode: "linked",
      title: "moved.txt",
      resolvedPath: "D:\\EmptyDir\\moved.txt"
    });
    const afterLinkedMoveTree = buildVaultFolderTree(
      [extractFolderAndShortName(movedLinked)],
      [emptyLinkedTrailing],
      { isFiltering: false, activeScope: "linked" }
    );
    const emptyDirNodes = flattenFolderTree(afterLinkedMoveTree).filter(
      (n) => n.key === "linked:d:/emptydir"
    );
    assert.equal(emptyDirNodes.length, 1);
    assert.equal(flattenFolderTree(afterLinkedMoveTree).length, 1);
    assert.equal(emptyDirNodes[0]?.totalCount, 1);
    assert.deepEqual(
      emptyDirNodes[0]?.items.map((x) => x.shortName),
      ["moved.txt"]
    );
  });
});
