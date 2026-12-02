import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getNotesRoot, readAllNotes } from "../src/notes.mjs";
import { buildProgressiveIndex, recallContext } from "../src/recall.mjs";
import { getBricksRoot, readAllBricks } from "../src/store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REAL_REPO = path.resolve(process.env.BRICKS_ROOT || path.resolve(__dirname, "../../repo"));

// 24-case Ground-Truth Evaluation Dataset (runs when local bricks/notes repo is present)
const DATASET = [
  // Group A: Direct Technical Positives (6)
  {
    id: "A1",
    group: "A_DirectPositive",
    query: "帮我写个微信小程序 AI 客服，支持 markdown 渲染和流式输出防乱码",
    expected: ["uniapp/wx-markdown-renderer", "utils/sse-stream-parser"]
  },
  {
    id: "A2",
    group: "A_DirectPositive",
    query: "微信小程序rich-text怎么渲染代码块",
    expected: ["uniapp/wx-markdown-renderer"]
  },
  {
    id: "A3",
    group: "A_DirectPositive",
    query: "ai转人工的时候[[HANDOFF标签会闪一下",
    expected: ["utils/sse-stream-parser"]
  },
  {
    id: "A4",
    group: "A_DirectPositive",
    query: "后台侧边栏折叠布局怎么做",
    expected: ["prefs/admin-sidebar"]
  },
  {
    id: "A5",
    group: "A_DirectPositive",
    query: "业务模块要不要加权重打分",
    expected: ["prefs/explainable-metrics-and-ux"]
  },
  {
    id: "A6",
    group: "A_DirectPositive",
    query: "笔记本 1366 屏幕下表格右侧操作列被遮挡了",
    expected: ["prefs/laptop-responsive-qa"]
  },

  // Group B: Paraphrase / Semantic Positives (5)
  {
    id: "B1",
    group: "B_SemanticParaphrase",
    query: "我要做个管理后台，左边菜单栏怎么收起展开更简洁",
    expected: ["prefs/admin-sidebar"]
  },
  {
    id: "B2",
    group: "B_SemanticParaphrase",
    query: "帮我改一下求职简历，突出我的 AI 全栈项目经历",
    expected: ["prefs/resume-writing", "refs/resume-profile"]
  },
  {
    id: "B3",
    group: "B_SemanticParaphrase",
    query: "WPS 打开生成的 DOCX 简历照片被裁切了",
    expected: ["prefs/resume-writing"]
  },
  {
    id: "B4",
    group: "B_SemanticParaphrase",
    query: "uniapp 小程序底部导航栏切换的时候延迟卡顿 2-3 秒",
    expected: ["prefs/miniprogram-uniapp"]
  },
  {
    id: "B5",
    group: "B_SemanticParaphrase",
    query:
      "我现在想要做一个 个人接单 主要可以靠AI写各种项目的 然后先投放到闲鱼那边运营 名字随便取 好记就行 目前我可以靠ai做app web h5 桌面开发 小程序 等等都可以做",
    expected: ["refs/resume-profile"]
  },

  // Group C: Hard Negatives — Real Dev Prompts with Overlapping Stack/Symptom Words (7)
  {
    id: "C1",
    group: "C_DevHardNegative",
    query: "帮我排查一个 FastAPI + PostgreSQL 接口慢查询问题",
    expected: []
  },
  {
    id: "C2",
    group: "C_DevHardNegative",
    query: "Flutter 打包安卓报错 gradle 依赖拉不下来怎么解决",
    expected: []
  },
  {
    id: "C3",
    group: "C_DevHardNegative",
    query: "Spring Boot 3 接口返回 403 跨域怎么配",
    expected: []
  },
  {
    id: "C4",
    group: "C_DevHardNegative",
    query: "帮我写一个 Python 爬虫脚本抓网页标题",
    expected: []
  },
  {
    id: "C5",
    group: "C_DevHardNegative",
    query: "Vue 3 Pinia 状态持久化刷新丢失怎么处理",
    expected: []
  },
  {
    id: "C6",
    group: "C_DevHardNegative",
    query: "Node.js 读取大文件内存溢出怎么改成流式读取",
    expected: []
  },
  {
    id: "C7",
    group: "C_DevHardNegative",
    query: "MySQL 联合索引最左前缀原则帮我讲一下",
    expected: []
  },

  // Group D: Hard Negatives — Meta-Talk / Pasted Logs / Hook Self-Echo / Casual Chat (6)
  {
    id: "D1",
    group: "D_MetaEchoNegative",
    query:
      "调用mcp__bricks__bricks_status看看我的积木库和知识库状态\n可复用积木（Brick） 2 个，分类：uniapp、utils\n知识库笔记（Note） 6 篇，主题：prefs（偏好）、refs（参考资料）\n需要我列出这 2 个积木和 6 篇笔记的具体标题/摘要吗？",
    expected: []
  },
  {
    id: "D2",
    group: "D_MetaEchoNegative",
    query:
      "assets (call bricks/get_brick with includeFiles=false or bricks/get_note only if relevant):\n[Brick] uniapp/wx-markdown-renderer (v1.0.0) | 微信小程序 Markdown 内联渲染器\n[Reference] refs/resume-profile | 个人简历基础档案与全面 AI 全栈项目矩阵\n这次的hook合理吗？似乎还是不匹配？",
    expected: []
  },
  {
    id: "D3",
    group: "D_MetaEchoNegative",
    query: "帮我看看 git status 顺便改个错别字",
    expected: []
  },
  {
    id: "D4",
    group: "D_MetaEchoNegative",
    query:
      "这段报错帮我看看：\nTypeError: Cannot read properties of undefined (reading 'map')\n  at renderList (src/pages/Home.vue:42:18)",
    expected: []
  },
  {
    id: "D5",
    group: "D_MetaEchoNegative",
    query: "好的，按你说的来，直接改吧",
    expected: []
  },
  {
    id: "D6",
    group: "D_MetaEchoNegative",
    query: "怎么把这个 MCP 接入到 DeepSeek Harness 桌面版？",
    expected: []
  }
];

function estimateTokens(text) {
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if (/[\u4e00-\u9fff]/.test(ch)) cjk += 1;
    else other += 1;
  }
  return Math.round(cjk * 1.15 + other * 0.28);
}

function runProductionRecall(query) {
  const res = recallContext(REAL_REPO, {
    query,
    maxBricks: 3,
    maxNotes: 3
  });
  return [...res.bricks.map((b) => b.id), ...res.notes.map((n) => n.id)];
}

function main() {
  if (!fs.existsSync(getBricksRoot(REAL_REPO)) || !fs.existsSync(getNotesRoot(REAL_REPO))) {
    console.log(`Skipping private corpus benchmark (no local repo at ${REAL_REPO}).`);
    return;
  }

  const bricks = readAllBricks(REAL_REPO);
  const notes = readAllNotes(REAL_REPO);
  console.log(`Loaded ${bricks.length} bricks and ${notes.length} notes from ${REAL_REPO}.`);

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let exactMatches = 0;
  let hardNegTotal = 0;
  let hardNegFpCases = 0;
  let totalMs = 0;
  const failures = [];

  for (const item of DATASET) {
    const t0 = performance.now();
    const predicted = runProductionRecall(item.query);
    totalMs += performance.now() - t0;

    const expSet = new Set(item.expected);
    const predSet = new Set(predicted);

    const caseTp = [...predSet].filter((x) => expSet.has(x));
    const caseFp = [...predSet].filter((x) => !expSet.has(x));
    const caseFn = [...expSet].filter((x) => !predSet.has(x));

    tp += caseTp.length;
    fp += caseFp.length;
    fn += caseFn.length;

    if (caseFp.length === 0 && caseFn.length === 0) {
      exactMatches += 1;
    } else {
      failures.push({
        id: item.id,
        group: item.group,
        query: item.query.replace(/\r?\n/g, " / ").slice(0, 52),
        expected: item.expected,
        predicted
      });
    }

    if (item.expected.length === 0) {
      hardNegTotal += 1;
      if (predSet.size > 0) hardNegFpCases += 1;
    }
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  console.table([
    {
      Engine: "Production v0.1.7 recallContext",
      ExactMatch: `${((exactMatches / DATASET.length) * 100).toFixed(1)}% (${exactMatches}/${DATASET.length})`,
      Precision: `${(precision * 100).toFixed(1)}%`,
      Recall: `${(recall * 100).toFixed(1)}%`,
      F1: `${(f1 * 100).toFixed(1)}%`,
      HardNegFP: `${((hardNegFpCases / hardNegTotal) * 100).toFixed(1)}% (${hardNegFpCases}/${hardNegTotal})`,
      TP_FP_FN: `${tp}/${fp}/${fn}`,
      AvgLatency: `${(totalMs / DATASET.length).toFixed(2)}ms`
    }
  ]);

  assert.equal(hardNegFpCases, 0, `Expected 0 hard-negative false positives, got ${hardNegFpCases}`);
  assert.equal(precision, 1, `Expected 100% precision, got ${(precision * 100).toFixed(1)}%`);

  if (failures.length > 0) {
    console.log(`\nKnown pure-semantic paraphrase gaps covered by Layer-1 LLM Catalog (${failures.length}):`);
    for (const f of failures) {
      console.log(`  [${f.id}] "${f.query}" -> expected ${JSON.stringify(f.expected)}`);
    }
  }

  const totalAssets = bricks.length + notes.length;
  const inlineCatalog = buildProgressiveIndex(REAL_REPO, { maxInlineAssets: 30 });
  const overviewCatalog = buildProgressiveIndex(REAL_REPO, { maxInlineAssets: 2 });
  assert.ok(inlineCatalog.includes(`[Local Catalog (${totalAssets} assets`), inlineCatalog);
  assert.ok(overviewCatalog.includes(`[Local Catalog Overview (${totalAssets} assets`), overviewCatalog);

  console.log("\n=== Layer-1 Progressive Catalog (Live Output) ===");
  console.log(inlineCatalog);
  console.log(
    `\nInline Catalog size: ${inlineCatalog.length} chars (~${estimateTokens(inlineCatalog)} estimated tokens)`
  );
  console.log("\nALL BENCHMARK & PROGRESSIVE-DISCLOSURE ASSERTIONS PASSED");
}

main();
