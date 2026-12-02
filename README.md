# 拾叶 · MyVibe

**纯本地双核全栈 TypeScript 个人工作台**（代码轮子 & 经验库 + 杂乱文件管理与全文检索台），共用同一套 `@myvibe/core` 引擎驱动 **Electron 桌面端** 与跨 Agent **MCP Server**。

---

## 核心模块与设计原则

1. **模块一｜跨领域代码轮子 & 四层经验库（`bricks/` + `notes/`）**
   - 沉淀可复用源码积木（Brick）与四层经验（`prefs/` / `pitfalls/` / `patterns/` / `refs/`）。
   - **三层渐进式披露**：MCP 启动时自动将精简目录（`<= 30` 条直列，超阈值切概览）写入 `instructions`，由宿主 LLM 语义判断是否需要进一步按需读取，告别高误报 Hook 弹窗。
   - **分级防泄露（本地宽进、出口严出）**：本地保存时保留密钥正则扫描作为**软警告 + 放行开关**，仅在对外打包分享（Share Bundle）或推送外部 Git 前通过 `check_outbound_security` 亮红灯提醒。

2. **模块二｜杂乱文件管理与检索台（凯撒的归凯撒）**
   - **分级打开**：
     - 轻文本（`.md / .txt` / 代码源码）：界面内直读并无缝切换编辑；
     - 重格式（`.docx / .pdf / .html`）：保留原排版，点击直接唤起系统默认程序（WPS / 阅读器 / 浏览器）并支持「在文件夹中定位」；后台异步静默提取只读纯文本存入 `node:sqlite` + `FTS5` 供全文检索与 AI 按页切片只读。
   - **伴生便签卡片**：任意文件皆可在 MyVibe 数据区挂载独立 Markdown 备注与标签，**绝不污染外部原目录**。
   - **双源统一视图**：同时支持「拷贝托管 (`managed`)」与「外部路径原地链接 (`linked`)」，完全关闭密钥拦截。

---

## Monorepo 结构

```text
myvibe/
├── packages/
│   └── core/          # 纯 TS 核心引擎（node:sqlite WAL+FTS5 / mammoth / unpdf / htmlparser2）
├── apps/
│   ├── mcp/           # 独立 Node stdio MCP Server（16 个工具，跨所有 Agent）
│   └── desktop/       # Electron + electron-vite + Vue 3 桌面工作台
└── examples/          # Antigravity / DeepSeek Harness / Claude Code / Cursor 接入模板
```

## 快速开始

```bash
pnpm install
pnpm build
pnpm test
pnpm dev:desktop
```

数据默认存放于相邻的 `../myvibe-data/` 目录（或通过 `MYVIBE_HOME` 环境变量指定），使大原件与代码仓彻底隔离。跨 Agent 接入模板见 `examples/`。
