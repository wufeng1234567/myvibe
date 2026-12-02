import fs from "node:fs";
import path from "node:path";
import { readAllBricks, regenerateCatalog, syncBrickToDb } from "../bricks/bricksStore.js";
import { readAllNotes, regenerateNotesCatalog, syncNoteToDb } from "../bricks/notesStore.js";
import type { OutboundSecurityReport } from "../schemas/index.js";
import { checkOutboundRedLight } from "../security/scanner.js";
import { listVaultFiles } from "./vaultStore.js";

export interface ExportBundleOptions {
  destDir: string;
  mode: "backup" | "share";
  includeBlobs?: boolean;
  includeVaultCompanionNotes?: boolean;
  excludeSensitive?: boolean;
  forceExportSensitive?: boolean;
}

export interface ExportBundleResult {
  exported: boolean;
  redLightBlocked: boolean;
  destDir: string;
  report: OutboundSecurityReport;
  exportedCounts: {
    bricks: number;
    notes: number;
    companionNotes: number;
    blobs: number;
  };
  excludedIds: string[];
}

function copyDirRecursive(src: string, dest: string): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

/**
 * Export a portable MyVibe bundle (`backup` or outward `share`).
 * Outward `share` exports enforce the Outbound Red-Light Security Gate unless
 * sensitive items are excluded (`excludeSensitive: true`) or explicitly forced (`forceExportSensitive: true`).
 */
export function exportMyVibeBundle(root: string, options: ExportBundleOptions): ExportBundleResult {
  const destDir = path.resolve(options.destDir);
  const includeCompanion = options.includeVaultCompanionNotes ?? true;
  const report = checkOutboundRedLight(root, { includeVaultCompanionNotes: includeCompanion });

  if (
    options.mode === "share" &&
    !report.passed &&
    !options.excludeSensitive &&
    !options.forceExportSensitive
  ) {
    return {
      exported: false,
      redLightBlocked: true,
      destDir,
      report,
      exportedCounts: { bricks: 0, notes: 0, companionNotes: 0, blobs: 0 },
      excludedIds: []
    };
  }

  const flaggedIds = new Set(
    options.excludeSensitive ? report.alerts.map((a) => `${a.kind}:${a.id.replace(/^file:/, "")}`) : []
  );
  const excludedIds: string[] = [];

  fs.mkdirSync(destDir, { recursive: true });

  let brickCount = 0;
  for (const brick of readAllBricks(root)) {
    if (flaggedIds.has(`brick:${brick.id}`)) {
      excludedIds.push(`brick:${brick.id}`);
      continue;
    }
    copyDirRecursive(
      path.join(root, "bricks", brick.category, brick.name),
      path.join(destDir, "bricks", brick.category, brick.name)
    );
    brickCount += 1;
  }

  let noteCount = 0;
  for (const note of readAllNotes(root)) {
    if (flaggedIds.has(`note:${note.id}`)) {
      excludedIds.push(`note:${note.id}`);
      continue;
    }
    copyDirRecursive(
      path.join(root, "notes", note.topic, note.slug),
      path.join(destDir, "notes", note.topic, note.slug)
    );
    noteCount += 1;
  }

  let companionCount = 0;
  let blobCount = 0;
  const { items: vaultItems } = listVaultFiles(root);
  const vaultManifest = [];

  for (const v of vaultItems) {
    if (flaggedIds.has(`file:${v.id}`)) {
      excludedIds.push(`file:${v.id}`);
      continue;
    }
    if (includeCompanion) {
      const compSrc = path.resolve(root, v.companionNotePath);
      if (fs.existsSync(compSrc)) {
        fs.mkdirSync(path.join(destDir, "companion-notes"), { recursive: true });
        fs.copyFileSync(compSrc, path.join(destDir, "companion-notes", path.basename(compSrc)));
        companionCount += 1;
      }
    }
    if (options.includeBlobs && v.sourceMode === "managed" && fs.existsSync(v.resolvedPath)) {
      fs.mkdirSync(path.join(destDir, "blobs"), { recursive: true });
      fs.copyFileSync(v.resolvedPath, path.join(destDir, "blobs", path.basename(v.resolvedPath)));
      blobCount += 1;
    }
    vaultManifest.push({
      id: v.id,
      title: v.title,
      sourceMode: v.sourceMode,
      ext: v.ext,
      tags: v.tags
    });
  }

  fs.writeFileSync(
    path.join(destDir, "myvibe-bundle.json"),
    JSON.stringify(
      {
        format: "myvibe-bundle/v1",
        mode: options.mode,
        exportedAt: new Date().toISOString(),
        excludedIds,
        vaultItems: vaultManifest
      },
      null,
      2
    ) + "\n",
    "utf8"
  );

  return {
    exported: true,
    redLightBlocked: false,
    destDir,
    report,
    exportedCounts: {
      bricks: brickCount,
      notes: noteCount,
      companionNotes: companionCount,
      blobs: blobCount
    },
    excludedIds
  };
}

/**
 * Import bricks and notes from an exported bundle directory into `root`.
 */
export function importMyVibeBundle(
  root: string,
  srcDir: string
): { importedBricks: number; importedNotes: number } {
  const absSrc = path.resolve(srcDir);
  let importedBricks = 0;
  let importedNotes = 0;

  const srcBricks = path.join(absSrc, "bricks");
  if (fs.existsSync(srcBricks)) {
    for (const cat of fs.readdirSync(srcBricks, { withFileTypes: true })) {
      if (!cat.isDirectory()) continue;
      for (const name of fs.readdirSync(path.join(srcBricks, cat.name), { withFileTypes: true })) {
        if (!name.isDirectory()) continue;
        const srcBrickDir = path.join(srcBricks, cat.name, name.name);
        const destBrickDir = path.join(root, "bricks", cat.name, name.name);
        copyDirRecursive(srcBrickDir, destBrickDir);
        const metaPath = path.join(destBrickDir, "brick.meta.json");
        const mdPath = path.join(destBrickDir, "BRICK.md");
        if (fs.existsSync(metaPath)) {
          const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
          const body = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, "utf8") : "";
          syncBrickToDb(root, meta, body);
          importedBricks += 1;
        }
      }
    }
    regenerateCatalog(root);
  }

  const srcNotes = path.join(absSrc, "notes");
  if (fs.existsSync(srcNotes)) {
    for (const topic of fs.readdirSync(srcNotes, { withFileTypes: true })) {
      if (!topic.isDirectory()) continue;
      for (const slug of fs.readdirSync(path.join(srcNotes, topic.name), { withFileTypes: true })) {
        if (!slug.isDirectory()) continue;
        const srcNoteDir = path.join(srcNotes, topic.name, slug.name);
        const destNoteDir = path.join(root, "notes", topic.name, slug.name);
        copyDirRecursive(srcNoteDir, destNoteDir);
        const metaPath = path.join(destNoteDir, "note.meta.json");
        const mdPath = path.join(destNoteDir, "NOTE.md");
        if (fs.existsSync(metaPath)) {
          const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
          const body = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, "utf8") : "";
          syncNoteToDb(root, meta, body);
          importedNotes += 1;
        }
      }
    }
    regenerateNotesCatalog(root);
  }

  return { importedBricks, importedNotes };
}
