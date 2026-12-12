/**
 * 代码轮子表单的共享类型与纯函数（无 Vue 依赖，供 BricksView 及 bricks/* 子组件复用）。
 */
import type { BrickFileEntry, BrickOriginFileLink, BrickOriginStatus } from "@myvibe/core";

/** 新建/更新表单的响应式数据结构 */
export interface BrickFormState {
  id: string;
  categoryLabel: string;
  title: string;
  aliasesText: string;
  summary: string;
  stackText: string;
  tagsText: string;
  brickMd: string;
  files: BrickFileEntry[];
}

/** 保存时随 publishBrick 一并登记的「积木文件 → 源仓相对路径」草稿 */
export interface BrickOriginDraft {
  repoPath: string;
  files: BrickOriginFileLink[];
}

/** 新建时的 BRICK.md 默认模板 */
export const DEFAULT_BRICK_MD = "# 适用场景\n\n## 契约说明\n";

/** 创建一份空白表单数据（单个空 index.ts 占位文件） */
export function createEmptyBrickForm(): BrickFormState {
  return {
    id: "",
    categoryLabel: "",
    title: "",
    aliasesText: "",
    summary: "",
    stackText: "",
    tagsText: "",
    brickMd: DEFAULT_BRICK_MD,
    files: [{ path: "index.ts", content: "" }]
  };
}

/** 逗号（中英文）分隔的文本拆成去空白的字符串数组 */
export function splitList(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 取目录路径的末级文件夹名（用作项目显示名） */
export function extractRepoName(dirPath: string): string {
  const cleaned = dirPath.replace(/[/\\]+$/, "");
  const parts = cleaned.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] || dirPath;
}

/** 根据导入文件的扩展名推断分类显示名 */
export function inferCategoryLabel(files: BrickFileEntry[]): string {
  const exts = new Set(
    files.map((f) => {
      const idx = f.path.lastIndexOf(".");
      return idx >= 0 ? f.path.slice(idx).toLowerCase() : "";
    })
  );
  if (exts.has(".vue")) return "Vue 组件";
  if (exts.has(".tsx") || exts.has(".jsx")) return "React 组件";
  if (exts.has(".ts") || exts.has(".js") || exts.has(".mjs")) return "TS 工具";
  if (exts.has(".css") || exts.has(".scss")) return "样式表";
  if (exts.has(".py")) return "Python 模块";
  return "源码模块";
}

/**
 * 编辑已绑定来源的积木时构造来源草稿。
 * 状态接口只返回「已变更」文件的绑定；未变更的已绑定文件需要根据已变更文件的
 * 路径前缀（repoRelPath 去掉 brickPath 后的目录）推断，并在源仓文件列表中确认存在后保留，
 * 否则保存时 brick-origins.json 会被只含变更文件的映射覆盖，丢失其余绑定。
 */
export async function buildOriginDraftForEdit(
  status: BrickOriginStatus | null,
  brickFiles: BrickFileEntry[]
): Promise<BrickOriginDraft | null> {
  if (!status?.linked || !status.repoPath || status.changedFiles.length === 0) return null;
  const repoPath = status.repoPath;
  const links = new Map<string, BrickOriginFileLink>();
  for (const f of status.changedFiles) {
    links.set(f.brickPath, { brickPath: f.brickPath, repoRelPath: f.repoRelPath });
  }

  const unchanged = brickFiles.filter((f) => !links.has(f.path));
  if (unchanged.length > 0) {
    const prefixes = new Set<string>();
    for (const f of status.changedFiles) {
      prefixes.add(
        f.repoRelPath.endsWith(f.brickPath)
          ? f.repoRelPath.slice(0, f.repoRelPath.length - f.brickPath.length)
          : ""
      );
    }
    try {
      const repoFiles = await window.myvibe.listRepoFiles({ repoPath });
      const known = new Set((Array.isArray(repoFiles) ? repoFiles : []).map((r) => r.path));
      for (const f of unchanged) {
        for (const prefix of prefixes) {
          const candidate = `${prefix}${f.path}`;
          if (known.has(candidate)) {
            links.set(f.path, { brickPath: f.path, repoRelPath: candidate });
            break;
          }
        }
      }
    } catch {
      // 推断失败时退回仅含变更文件的草稿（与旧行为一致）
    }
  }
  return { repoPath, files: [...links.values()] };
}
