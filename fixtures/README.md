# MyVibe 测试夹具库（fixtures）

本目录是 **MyVibe 文件台解析/预览管线**的专用测试素材库，不是生产数据。

- **目标**：用「真实可复现的各类文件」覆盖 `@myvibe/core` 里 `extractFileText` + `buildVaultRichPreview` 的每一条解析分支与关键边界，并顺带检验 `@myvibe/core` 自带的多格式生成能力（pdfkit / xlsx / rar）。
- **特性**：全部**脚本化生成、可复现**；单个小样例一般 < 300KB（性能样本除外）；每条夹具在 `manifest.json` 里都标注了「覆盖哪条分支、期望结果」。
- **验证报告**：`test-report.md` / `test-report.json`（由 `generate/verify.mjs` 用项目**真实代码**跑出）。

> 当前规模：**75 个夹具 / 11 个分组**，总体积约 11MB（其中 `perf/perf-big.txt` 5.6MB 是刻意超过 5MB 阈值的样本）。

---

## 一、目录结构

```text
fixtures/
├─ README.md              # 本说明
├─ manifest.json          # 夹具清单（每条的覆盖点、期望 kind/status、来源）
├─ test-report.md         # 能力验证报告（人读）
├─ test-report.json       # 能力验证报告（机读）
├─ samples/               # 75 个夹具本体
│  ├─ documents/   (23)   # PDF / Word(.docx/.rtf/.doc) / Excel(.xlsx/.xls)/CSV
│  ├─ web/         ( 7)   # HTML / HTM / XML / Markdown(.md/.markdown/.mdx) / SVG
│  ├─ text/        ( 2)   # .txt / .log
│  ├─ code/        (10)   # ts/js/vue/py/java/go/rs/sql/json/yaml
│  ├─ images/      ( 5)   # png/jpg/jpeg/webp/gif
│  ├─ archives/    ( 5)   # zip/tar/gz/tgz/rar
│  ├─ scans/       ( 8)   # 扫描件 PDF（纯图/多页/低质/表格/公式/OCR层/中英/手写）
│  ├─ security/    ( 3)   # 恶意 HTML / 恶意 SVG / 含疑似密钥文本
│  ├─ naming/      ( 4)   # 中文名 / 空格名 / emoji 名 / 超长名
│  └─ boundary/    ( 4)   # 空文件 / 损坏 docx / 损坏 pdf / 未知后缀
│  └─ perf/        ( 4)   # 8000行大表 / >5MB 大文本 / 300条zip / 50段多页pdf
└─ generate/              # 生成与验证脚本
   ├─ generate.py         # 主生成器（Python：PIL/matplotlib/openpyxl/tar/zip + pandoc）
   ├─ generate_core.mjs   # 用项目自带生成器产出 中文PDF/多页PDF/.xls/.rar
   └─ verify.mjs          # 用 @myvibe/core 真实管线逐条跑夹具并出报告
```

---

## 二、如何再生成 / 再验证

前置环境（Windows 已验证）：

| 依赖 | 用途 | 备注 |
|---|---|---|
| Python 3.7 + `Pillow` / `matplotlib` / `numpy` / `openpyxl` / `fonttools` | 图片、公式PDF、xlsx、扫描件、归档 | matplotlib 需 `fonttools` 才能子集化字体（否则 PDF 巨大） |
| `pandoc` (2.x) | 生成含**真实 OMML 公式**的 `.docx/.rtf` | 用 `$公式$` 语法 |
| Node.js 22 + 已构建的 `@myvibe/core` | 验证 + 自带生成器 | 先 `pnpm -w build` |

```bash
# 1) 生成全部夹具（会重写 samples/ 与 manifest.json）
python fixtures/generate/generate.py

# 2) 用项目真实管线验证，产出 test-report.md / .json
node fixtures/generate/verify.mjs
```

> 说明：`generate.py` 会调用 `generate_core.mjs` 与 `pandoc`。若某依赖缺失，请在对应步骤前补齐；`verify.mjs` 依赖 `packages/core/dist`（先 build）。

---

## 三、manifest.json 字段说明

```jsonc
{
  "id": "documents/word-display-eq.docx",  // 唯一标识 = 分组/文件名(含后缀)
  "relPath": "samples/documents/word-display-eq.docx",
  "group": "documents",     // 分组
  "ext": ".docx",           // 后缀
  "category": "word",       // 意图分类
  "expectKind": "word_html",// 期望的 buildVaultRichPreview().kind
  "expectStatus": "ready",  // 期望的 extractFileText().indexStatus（null=不断言）
  "purpose": "本条测哪条分支/什么风险",
  "priority": "P0",         // P0 关键 / P1 补充
  "generatedBy": "python | core-pdfkit | core-xlsx | core-rar",
  "note": "补充说明"
}
```

断言语义：`verify.mjs` 将 `expectKind` 与预览 kind、`expectStatus` 与文本状态逐一比对；`expectStatus: null` 表示该条不做状态断言（如大表/宽表）。

---

## 四、覆盖矩阵（对应 `renderPreview` / `extractFileText` 的真实分支）

| 分组 | 数量 | 覆盖的代表性分支 / 风险点 |
|---|---|---|
| documents | 23 | `pdf` 分支；`docx→word_html`；`.rtf` 与 **RTF 改后缀 .doc**；**HTML 伪装 .doc**；xlsx 多表/公式/跨表/宽表/空表；csv（含 BOM）；`.xls`(BIFF8)；中文文本 PDF；公式 PDF；双栏论文 PDF |
| web | 7 | `html` 分支（剥 script/style 取正文）；`.htm` 别名；`.xml`→code；`.md/.markdown/.mdx`→markdown；`.svg`→image |
| text | 2 | `.txt/.log` → inline_edit → code 预览 |
| code | 10 | 多语言源码 → code 预览 + 语言标注 |
| images | 5 | png/jpg/jpeg/webp/gif → **image 预览**；文本抽取应为 `unsupported_binary`（图片非文本，属正常） |
| archives | 5 | zip/tar/gz/tgz/**rar** → 包内文件名清单索引；`>200` 条目封顶 |
| scans | 8 | 纯图扫描无文本层、多页、低质倾斜、含表格、扫描公式、**OCR 文本层**、中英混排、手写签名印章 |
| security | 3 | 恶意 HTML（script/onerror/javascript:）、恶意 SVG、含疑似密钥文本（安全扫描） |
| naming | 4 | 中文名 / 含空格路径 / emoji / 超长文件名 |
| boundary | 4 | 0 字节空文件、损坏 docx、损坏 pdf、未知后缀 `.xyz`→fallback |
| perf | 4 | 8000 行大表、>5MB 大文本（触发截断）、300 条目 zip、50 段多页 PDF |

---

## 五、能力验证结论（基于 `test-report.md`，项目真实管线）

**通过情况**：kind 符合 **75/75**；文本状态符合 **72/72**；解析异常 **0**；`missing_source` 分支 **正确**。

同时这批夹具**暴露了几处真实能力边界**（不是夹具问题，是产品值得改进点）：

1. **`mammoth` 会丢弃 Word 原生公式（OMML）**：`word-display-eq.docx` 抽取文本仅 25 字符、HTML 仅 61 字符，公式内容基本丢失；`word-inline-eq` 同样。→ **结论**：要让 Word 公式可预览，需补 `OMML → MathML/LaTeX` 转换层（或改用支持 OMML 的渲染库）。
2. **HTML 预览未净化**：`web-page.html`、`sec-malicious.html` 的 `buildVaultRichPreview` 返回 `html` 分支**原样 HTML**（报告标 `⚠原样含脚本`）。→ **结论**：`html` 预览必须走白名单净化或沙箱 `<iframe sandbox>`，否则有 XSS 风险；而 Word 预览已用 `sanitizePreviewHtml` 净化（对比明显）。
3. **`.gz` 单文件压缩未被归档清单索引**：`archive-sample.txt.gz` 抽取为 `unsupported_binary`、entries=0。→ **结论**：`listArchiveEntries` 对单文件 gzip 支持缺失，建议补 gzip 单文件分支（其余 zip/tar/tgz/rar 均正常）。
4. **公式型 PDF 可被抽取但有损**：`doc-formula-rich.pdf` 抽取到约 255 字符（公式被抽成字形碎片）。→ **结论**：公式页最佳策略是**整页转图渲染**，不要把抽文本当作公式展示手段。
5. **扫描件策略正确**：纯图片扫描件全部 `scanned_no_text`（符合预期）；**带 OCR 文本层**的 `scan-ocred.pdf` 为 `ready`（图像+文本层可抽），证明「扫描件预览走图像、检索走 OCR 层」的双轨可行。
6. **项目自带生成器可读写闭环**：`.xls`(BIFF8) 与 `.rar`(RAR5 store) 由 `@myvibe/core` 自产自读均正常（`generatedBy=core-xlsx / core-rar`）。
7. **密钥扫描未命中示例密钥**：`sec-fake-secret.txt` 中 AWS 示例 Key 命中数=0。→ 建议核对 `scanSensitivePatterns` 是否把示例/占位密钥列入白名单，避免漏报或误报。

---

## 六、已知未生成项（需真实文件或外部工具，已在设计上规避）

| 项目 | 原因 | 当前近似方案 |
|---|---|---|
| 真·OLE2 二进制 `.doc` | 无 MS Word / LibreOffice 生成二进制 OLE2 | 用「RTF 改后缀 .doc」+「HTML 伪装 .doc」两条分支近似覆盖 |
| MathType OLE 对象公式 | 需真实 Word+MathType | 未覆盖；建议从真实文档取样 |
| 加密 / 密码保护 PDF | 本机无加密库（qpdf/pikepdf） | 建议用 `qpdf --encrypt` 另存补一条 `scan-password.pdf` |
| `.7z` 压缩包 | 无 7z 打包工具 | 已覆盖 zip/tar/gz/tgz/rar，7z 留待补 |
| 真实扫描仪 / 真实手写件 | 无硬件 | 已用 PIL 合成图像近似（噪声/倾斜/表格/公式/手写/印章） |
| `.bmp/.tiff` 等图片 | 注册表未收录 | 归为 `.xyz` 类未知走 fallback |

---

## 七、约定

- 新增夹具请同时在 `generate/generate.py`（或 `generate_core.mjs`）里写生成逻辑并 `add(...)` 登记，避免手工文件脱离 manifest。
- 大文件（>1MB）建议继续用「生成脚本按需产出」，不要把大二进制直接入仓。
- 复核命令固定为：`python fixtures/generate/generate.py && node fixtures/generate/verify.mjs`。
