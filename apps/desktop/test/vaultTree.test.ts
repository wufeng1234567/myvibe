import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { VaultAsset } from "@myvibe/core";
import {
  buildVaultFolderTree,
  collectSubtreeKeys,
  comparePinnedEntries,
  computeVaultScopeItems,
  extractFolderAndShortName,
  filterVaultDecorated,
  findAncestorPathKeys,
  flattenFolderTree,
  getPinnedDecoratedItems
} from "../src/renderer/src/components/vault/vaultTreeBuilder.js";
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
});
