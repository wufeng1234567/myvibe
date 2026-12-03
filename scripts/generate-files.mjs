#!/usr/bin/env node
/**
 * 多格式文档与全类型测试样板生成命令行脚本：
 *
 * 用法 1（按参数快速生成单个任意格式文件：pdf / docx / doc / xlsx / xls / csv / md / txt / html / xml / json / zip / rar）：
 *   node scripts/generate-files.mjs --out D:/tmp/汇报.pdf --title "项目阶段汇报" --content "# 核心进展\n- 完成架构升级"
 *
 * 用法 2（一键在指定目录生成覆盖日常全部常见后缀 + 子文件夹的完整样板集）：
 *   node scripts/generate-files.mjs --suite D:/tmp/sample-suite
 */
import fs from "node:fs";
import path from "node:path";
import { generateFormattedFile } from "../packages/core/dist/index.js";

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        out[key] = "true";
      } else {
        out[key] = next;
        i += 1;
      }
    }
  }
  return out;
}

async function generateFullSampleSuite(baseDir) {
  const absBase = path.resolve(baseDir);
  fs.mkdirSync(absBase, { recursive: true });

  const sharedMd = [
    "# 拾叶多格式渲染与检索验证文档",
    "",
    "## 核心能力核验",
    "- 支持 Ctrl+V 剪贴板复制文件与文件夹直接入库",
    "- 支持文件夹递归自动解析与子目录映射",
    "- 支持内嵌渲染 PDF / Word / Excel / Markdown / HTML / 代码与压缩包目录",
    "",
    "| 模块 | 格式 | 状态 |",
    "| --- | --- | --- |",
    "| 文档阅读器 | PDF / DOCX / DOC | 已就绪 |",
    "| 表格网格 | XLSX / XLS / CSV | 已就绪 |",
    "| 归档透视 | ZIP / RAR | 已就绪 |"
  ].join("\n");

  const created = [];

  // 1. 常见办公与标记文档：pdf / docx / doc / xlsx / xls / csv / md / txt / html / xml
  for (const ext of ["pdf", "docx", "doc", "md", "txt", "html", "xml"]) {
    const res = await generateFormattedFile({
      outputPath: path.join(absBase, `产品架构说明.${ext}`),
      title: `产品架构说明 (${ext.toUpperCase()})`,
      subtitle: "拾叶 · MyVibe 自动生成多格式样板",
      content: sharedMd
    });
    created.push(res.outputPath);
  }

  for (const ext of ["xlsx", "xls", "csv"]) {
    const res = await generateFormattedFile({
      outputPath: path.join(absBase, `研发里程碑台账.${ext}`),
      title: "研发里程碑台账",
      sheets: [
        {
          name: "核心模块进度",
          headers: ["模块编号", "模块名称", "负责人", "完成度", "备注"],
          rows: [
            ["M-01", "剪贴板 Ctrl+V 上传", "前端组", "100%", "支持资源管理器复制文件与目录"],
            ["M-02", "多格式内嵌渲染台", "核心组", "100%", "支持 PDF/Word/Excel/HTML/源码"],
            ["M-03", "自由选择打开程序", "桌面组", "100%", "支持记住首选本地 EXE 程序"]
          ]
        },
        {
          name: "性能指标",
          headers: ["指标项", "目标值", "实测值"],
          rows: [
            ["FTS5 检索耗时", "< 15ms", "3.2ms"],
            ["目录递归扫描", "< 200ms", "45ms"]
          ]
        }
      ]
    });
    created.push(res.outputPath);
  }

  // 2. 压缩归档：zip / rar
  for (const ext of ["zip", "rar"]) {
    const res = await generateFormattedFile({
      outputPath: path.join(absBase, `交付归档包.${ext}`),
      entries: [
        { path: "README.md", content: "# 交付归档包\n包含配置清单与构建说明。\n" },
        { path: "config/release.json", content: '{\n  "version": "0.1.4",\n  "channel": "stable"\n}\n' },
        { path: "scripts/deploy.sh", content: "#!/usr/bin/env bash\necho 'Deploying MyVibe...'\n" }
      ]
    });
    created.push(res.outputPath);
  }

  // 3. 嵌套子文件夹 + 多语言源码文件（测试文件夹路径递归解析映射）
  const codeFolder = path.join(absBase, "源码工程示例");
  const nestedComponents = path.join(codeFolder, "components");
  const nestedBackend = path.join(codeFolder, "backend");
  fs.mkdirSync(nestedComponents, { recursive: true });
  fs.mkdirSync(nestedBackend, { recursive: true });

  const codeSamples = [
    {
      file: path.join(codeFolder, "index.ts"),
      body: "export interface UploadResult {\n  importedCount: number;\n  sourceMode: 'linked' | 'managed';\n}\n"
    },
    {
      file: path.join(nestedComponents, "ChatPanel.vue"),
      body: "<template>\n  <section class=\"chat-panel\">{{ title }}</section>\n</template>\n<script setup lang=\"ts\">\ndefineProps<{ title: string }>();\n</script>\n"
    },
    {
      file: path.join(nestedBackend, "worker.py"),
      body: "def summarize_chunks(chunks: list[str]) -> int:\n    return sum(len(item) for item in chunks)\n"
    },
    {
      file: path.join(nestedBackend, "schema.sql"),
      body: "CREATE TABLE IF NOT EXISTS document_index (\n  id TEXT PRIMARY KEY,\n  title TEXT NOT NULL\n);\n"
    },
    {
      file: path.join(codeFolder, "app.config.json"),
      body: '{\n  "appName": "MyVibe",\n  "enableClipboardUpload": true\n}\n'
    }
  ];

  for (const item of codeSamples) {
    fs.writeFileSync(item.file, item.body, "utf8");
    created.push(item.file);
  }

  return { baseDir: absBase, codeFolder, createdCount: created.length, files: created };
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));

  if (args.suite) {
    const summary = await generateFullSampleSuite(args.suite);
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  if (!args.out) {
    console.error(
      "Usage:\n  node scripts/generate-files.mjs --out <filePath> [--format pdf|docx|...] [--title <title>] [--content <markdown>]\n  node scripts/generate-files.mjs --suite <targetDir>"
    );
    process.exit(1);
  }

  const content = args.content ? String(args.content).replace(/\\n/g, "\n") : undefined;
  const result = await generateFormattedFile({
    outputPath: args.out,
    format: args.format,
    title: args.title,
    subtitle: args.subtitle,
    content
  });
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
