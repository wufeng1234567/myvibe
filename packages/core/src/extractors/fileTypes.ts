/**
 * 全类型本地文件后缀识别与分类注册表：
 * 统一维护常见办公文档（PDF / Word / Excel）、标记语言（Markdown / HTML / XML）、
 * 压缩归档（ZIP / RAR / 7Z / TAR）及主流编程语言源码的分类、中文格式名、MIME 与默认打开策略。
 */
import type { FileCategory, OpenMode, VaultSubKind } from "../schemas/index.js";

export interface FileTypeDescriptor {
  ext: string;
  category: FileCategory;
  formatLabel: string;
  language?: string;
  subKind: VaultSubKind;
  openMode: OpenMode;
  mimeType: string;
}

const CODE_EXT_LABELS: Record<string, { label: string; lang: string; mime?: string }> = {
  ".ts": { label: "TypeScript", lang: "typescript" },
  ".tsx": { label: "TSX 组件", lang: "tsx" },
  ".js": { label: "JavaScript", lang: "javascript" },
  ".jsx": { label: "JSX 组件", lang: "jsx" },
  ".mjs": { label: "JavaScript (ESM)", lang: "javascript" },
  ".cjs": { label: "JavaScript (CJS)", lang: "javascript" },
  ".vue": { label: "Vue 单文件组件", lang: "vue" },
  ".py": { label: "Python", lang: "python" },
  ".java": { label: "Java", lang: "java" },
  ".go": { label: "Go", lang: "go" },
  ".rs": { label: "Rust", lang: "rust" },
  ".c": { label: "C 源码", lang: "c" },
  ".h": { label: "C/C++ 头文件", lang: "c" },
  ".cpp": { label: "C++ 源码", lang: "cpp" },
  ".cc": { label: "C++ 源码", lang: "cpp" },
  ".hpp": { label: "C++ 头文件", lang: "cpp" },
  ".cs": { label: "C#", lang: "csharp" },
  ".php": { label: "PHP", lang: "php" },
  ".rb": { label: "Ruby", lang: "ruby" },
  ".kt": { label: "Kotlin", lang: "kotlin" },
  ".swift": { label: "Swift", lang: "swift" },
  ".sql": { label: "SQL 脚本", lang: "sql" },
  ".sh": { label: "Shell 脚本", lang: "bash" },
  ".bash": { label: "Bash 脚本", lang: "bash" },
  ".zsh": { label: "Zsh 脚本", lang: "bash" },
  ".ps1": { label: "PowerShell", lang: "powershell" },
  ".bat": { label: "批处理脚本", lang: "batch" },
  ".cmd": { label: "命令脚本", lang: "batch" },
  ".css": { label: "CSS 样式", lang: "css", mime: "text/css" },
  ".scss": { label: "SCSS 样式", lang: "scss" },
  ".less": { label: "Less 样式", lang: "less" },
  ".json": { label: "JSON 数据", lang: "json", mime: "application/json" },
  ".jsonc": { label: "JSONC 配置", lang: "json" },
  ".yaml": { label: "YAML 配置", lang: "yaml" },
  ".yml": { label: "YAML 配置", lang: "yaml" },
  ".toml": { label: "TOML 配置", lang: "toml" },
  ".ini": { label: "INI 配置", lang: "ini" },
  ".conf": { label: "配置文件", lang: "ini" },
  ".env": { label: "环境变量", lang: "dotenv" },
  ".jsonl": { label: "JSON Lines", lang: "json", mime: "application/x-ndjson" },
  ".ndjson": { label: "NDJSON 数据", lang: "json", mime: "application/x-ndjson" },
  ".rst": { label: "reStructuredText", lang: "rst" },
  ".tex": { label: "LaTeX 文档", lang: "latex" },
  ".org": { label: "Org-mode 文档", lang: "org" },
  ".properties": { label: "Properties 配置", lang: "ini" },
  ".gradle": { label: "Gradle 脚本", lang: "groovy" },
  ".graphql": { label: "GraphQL Schema", lang: "graphql" },
  ".gql": { label: "GraphQL 查询", lang: "graphql" },
  ".prisma": { label: "Prisma Schema", lang: "prisma" },
  ".proto": { label: "Protobuf 定义", lang: "protobuf" },
  ".tf": { label: "Terraform 配置", lang: "hcl" },
  ".hcl": { label: "HCL 配置", lang: "hcl" },
  ".svelte": { label: "Svelte 组件", lang: "svelte" },
  ".astro": { label: "Astro 组件", lang: "astro" },
  ".lua": { label: "Lua 脚本", lang: "lua" },
  ".dart": { label: "Dart 源码", lang: "dart" },
  ".scala": { label: "Scala 源码", lang: "scala" },
  ".r": { label: "R 脚本", lang: "r" }
};

const SPECIAL_TYPES: Record<string, Omit<FileTypeDescriptor, "ext">> = {
  ".pdf": {
    category: "pdf",
    formatLabel: "PDF 文档",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/pdf"
  },
  ".docx": {
    category: "word",
    formatLabel: "Word 文档",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  },
  ".doc": {
    category: "word",
    formatLabel: "Word 文档 (.doc)",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/msword"
  },
  ".rtf": {
    category: "word",
    formatLabel: "RTF 富文本",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/rtf"
  },
  ".xlsx": {
    category: "excel",
    formatLabel: "Excel 表格",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  },
  ".xls": {
    category: "excel",
    formatLabel: "Excel 表格 (.xls)",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/vnd.ms-excel"
  },
  ".csv": {
    category: "excel",
    formatLabel: "CSV 表格",
    language: "csv",
    subKind: "light_text",
    openMode: "inline_edit",
    mimeType: "text/csv; charset=utf-8"
  },
  ".tsv": {
    category: "excel",
    formatLabel: "TSV 表格",
    language: "tsv",
    subKind: "light_text",
    openMode: "inline_edit",
    mimeType: "text/tab-separated-values; charset=utf-8"
  },
  ".ods": {
    category: "excel",
    formatLabel: "ODS 表格",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/vnd.oasis.opendocument.spreadsheet"
  },
  ".pptx": {
    category: "presentation",
    formatLabel: "PowerPoint 演示文稿",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  },
  ".ppsx": {
    category: "presentation",
    formatLabel: "PowerPoint 放映/模板",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.slideshow"
  },
  ".potx": {
    category: "presentation",
    formatLabel: "PowerPoint 放映/模板",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.template"
  },
  ".ppt": {
    category: "presentation",
    formatLabel: "PowerPoint (.ppt)",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/vnd.ms-powerpoint"
  },
  ".odp": {
    category: "presentation",
    formatLabel: "ODP 演示文稿",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/vnd.oasis.opendocument.presentation"
  },
  ".odt": {
    category: "word",
    formatLabel: "ODT 文档",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/vnd.oasis.opendocument.text"
  },
  ".epub": {
    category: "word",
    formatLabel: "EPUB 电子书",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/epub+zip"
  },
  ".eml": {
    category: "text",
    formatLabel: "EML 邮件",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "message/rfc822"
  },
  ".md": {
    category: "markdown",
    formatLabel: "Markdown",
    language: "markdown",
    subKind: "light_text",
    openMode: "inline_edit",
    mimeType: "text/markdown; charset=utf-8"
  },
  ".markdown": {
    category: "markdown",
    formatLabel: "Markdown",
    language: "markdown",
    subKind: "light_text",
    openMode: "inline_edit",
    mimeType: "text/markdown; charset=utf-8"
  },
  ".mdx": {
    category: "markdown",
    formatLabel: "MDX 文档",
    language: "markdown",
    subKind: "light_text",
    openMode: "inline_edit",
    mimeType: "text/markdown; charset=utf-8"
  },
  ".txt": {
    category: "text",
    formatLabel: "纯文本",
    language: "plaintext",
    subKind: "light_text",
    openMode: "inline_edit",
    mimeType: "text/plain; charset=utf-8"
  },
  ".log": {
    category: "text",
    formatLabel: "日志文件",
    language: "log",
    subKind: "light_text",
    openMode: "inline_edit",
    mimeType: "text/plain; charset=utf-8"
  },
  ".html": {
    category: "html",
    formatLabel: "HTML 网页",
    language: "html",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "text/html; charset=utf-8"
  },
  ".htm": {
    category: "html",
    formatLabel: "HTML 网页",
    language: "html",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "text/html; charset=utf-8"
  },
  ".xml": {
    category: "xml",
    formatLabel: "XML 文档",
    language: "xml",
    subKind: "light_text",
    openMode: "inline_edit",
    mimeType: "application/xml; charset=utf-8"
  },
  ".zip": {
    category: "archive",
    formatLabel: "ZIP 压缩包",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/zip"
  },
  ".rar": {
    category: "archive",
    formatLabel: "RAR 压缩包",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/vnd.rar"
  },
  ".7z": {
    category: "archive",
    formatLabel: "7Z 压缩包",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/x-7z-compressed"
  },
  ".tar": {
    category: "archive",
    formatLabel: "TAR 归档",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/x-tar"
  },
  ".gz": {
    category: "archive",
    formatLabel: "GZ 压缩包",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/gzip"
  },
  ".tgz": {
    category: "archive",
    formatLabel: "TGZ 压缩包",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/gzip"
  },
  ".png": {
    category: "image",
    formatLabel: "PNG 图片",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "image/png"
  },
  ".jpg": {
    category: "image",
    formatLabel: "JPG 图片",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "image/jpeg"
  },
  ".jpeg": {
    category: "image",
    formatLabel: "JPEG 图片",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "image/jpeg"
  },
  ".webp": {
    category: "image",
    formatLabel: "WebP 图片",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "image/webp"
  },
  ".gif": {
    category: "image",
    formatLabel: "GIF 动图",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "image/gif"
  },
  ".svg": {
    category: "image",
    formatLabel: "SVG 矢量图",
    language: "xml",
    subKind: "light_text",
    openMode: "inline_edit",
    mimeType: "image/svg+xml"
  }
};

/** 根据扩展名返回完整文件类型描述信息（大小写不敏感，兼容无点号后缀） */
export function describeFileType(rawExt: string): FileTypeDescriptor {
  const clean = rawExt
    ? (rawExt.startsWith(".") ? rawExt.toLowerCase() : `.${rawExt.toLowerCase()}`)
    : "";

  const special = SPECIAL_TYPES[clean];
  if (special) {
    return { ext: clean, ...special };
  }

  const code = CODE_EXT_LABELS[clean];
  if (code) {
    return {
      ext: clean,
      category: "code",
      formatLabel: code.label,
      language: code.lang,
      subKind: "light_text",
      openMode: "inline_edit",
      mimeType: code.mime || "text/plain; charset=utf-8"
    };
  }

  return {
    ext: clean,
    category: "other",
    formatLabel: clean ? `${clean.slice(1).toUpperCase()} 文件` : "未知文件",
    subKind: "heavy_doc",
    openMode: "external_app",
    mimeType: "application/octet-stream"
  };
}

export function isLightTextExtension(ext: string): boolean {
  return describeFileType(ext).openMode === "inline_edit";
}
