# MyVibe 夹具能力验证报告

> 生成时间：2026-12-03T08:51:54.775Z
> 管线：`@myvibe/core` 的 `extractFileText` + `buildVaultRichPreview`（项目真实代码）

## 一、总览

| 指标 | 值 |
|---|---|
| 夹具总数 | 81 |
| 分组数 | 11 |
| 预览 kind 符合预期 | 81 / 81 |
| 文本状态符合预期 | 78 / 78 |
| 解析异常 error | 0 |
| 预览安全告警 | 0 |
| missing_source 分支 | ✅ 正确 |

## 二、分组统计

| 分组 | 数量 | kind 符合 | 状态符合 | error |
|---|---|---|---|---|
| documents | 27 | 27/27 | 26/26 | 0 |
| web | 9 | 9/9 | 9/9 | 0 |
| text | 2 | 2/2 | 2/2 | 0 |
| code | 10 | 10/10 | 10/10 | 0 |
| images | 5 | 5/5 | 5/5 | 0 |
| archives | 5 | 5/5 | 4/4 | 0 |
| scans | 8 | 8/8 | 8/8 | 0 |
| security | 3 | 3/3 | 3/3 | 0 |
| naming | 4 | 4/4 | 4/4 | 0 |
| boundary | 4 | 4/4 | 4/4 | 0 |
| perf | 4 | 4/4 | 3/3 | 0 |

## 三、逐条明细

| # | 夹具 | 组 | 大小KB | kind(实际) | 期望kind | kind✓ | 状态(实际) | 期望状态 | 状态✓ | chunks | textLen | 预览信息 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | documents/doc-formula-rich.pdf | documents | 1059.1 | pdf | pdf | ✅ | ready | ready | ✅ | 1 | 255 | pdf(需前端渲染) |
| 2 | documents/doc-academic-2col.pdf | documents | 1047.7 | pdf | pdf | ✅ | ready | ready | ✅ | 1 | 234 | pdf(需前端渲染) |
| 3 | documents/doc-formula-sheet.pdf | documents | 1048.4 | pdf | pdf | ✅ | ready | ready | ✅ | 1 | 231 | pdf(需前端渲染) |
| 4 | documents/doc-math-symbols.pdf | documents | 717 | pdf | pdf | ✅ | ready | ready | ✅ | 1 | 230 | pdf(需前端渲染) |
| 5 | documents/word-normal.docx | documents | 10 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 154 | html=419 |
| 6 | documents/word-inline-eq.docx | documents | 9.5 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 47 | html=397 |
| 7 | documents/word-display-eq.docx | documents | 9.7 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 65 | html=714 |
| 8 | documents/word-complex-eq.docx | documents | 9.7 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 70 | html=800 |
| 9 | documents/word-eq-as-image.docx | documents | 18.6 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 32 | html=12592 |
| 10 | documents/word-eq-in-table.docx | documents | 9.7 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 49 | html=644 |
| 11 | documents/word-eq-bilingual.docx | documents | 9.6 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 70 | html=344 |
| 12 | documents/word-normal.rtf | documents | 0.3 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 298 | html=308 |
| 13 | documents/word-rtf-misnamed.doc | documents | 0.3 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 298 | html=308 |
| 14 | documents/word-html-disguised.doc | documents | 0.2 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 45 | html=136 |
| 15 | documents/doc-sheet-multisheet.xlsx | documents | 5.3 | spreadsheet | spreadsheet | ✅ | ready | ready | ✅ | 2 | 205 | sheets=2 firstRows=7 |
| 16 | documents/doc-sheet-formulas.xlsx | documents | 4.8 | spreadsheet | spreadsheet | ✅ | ready | ready | ✅ | 1 | 167 | sheets=1 firstRows=7 |
| 17 | documents/doc-sheet-crosssheet.xlsx | documents | 5.1 | spreadsheet | spreadsheet | ✅ | ready | ready | ✅ | 2 | 45 | sheets=2 firstRows=1 |
| 18 | documents/doc-sheet-wide.xlsx | documents | 52.9 | spreadsheet | spreadsheet | ✅ | ready | - | - | 1 | 66364 | sheets=1 firstRows=160 |
| 19 | documents/doc-sheet-blank.xlsx | documents | 4.5 | spreadsheet | spreadsheet | ✅ | scanned_no_text | scanned_no_text | ✅ | 0 | 0 | sheets=1 firstRows=1 |
| 20 | documents/doc-table.csv | documents | 0.1 | spreadsheet | spreadsheet | ✅ | ready | ready | ✅ | 1 | 43 | sheets=1 firstRows=4 text=43 |
| 21 | documents/doc-table-bom.csv | documents | 0.1 | spreadsheet | spreadsheet | ✅ | ready | ready | ✅ | 1 | 32 | sheets=1 firstRows=3 text=32 |
| 22 | web/web-page.html | web | 0.3 | html | html | ✅ | ready | ready | ✅ | 1 | 47 | html=225 |
| 23 | web/web-page.htm | web | 0.3 | html | html | ✅ | ready | ready | ✅ | 1 | 47 | html=225 |
| 24 | web/web-doc.xml | web | 0.1 | code | code | ✅ | ready | ready | ✅ | 1 | 148 | text=148 |
| 25 | web/web-doc.md | web | 0.1 | markdown | markdown | ✅ | ready | ready | ✅ | 1 | 88 | text=88 |
| 26 | web/web-doc.markdown | web | 0.1 | markdown | markdown | ✅ | ready | ready | ✅ | 1 | 88 | text=88 |
| 27 | web/web-doc.mdx | web | 0.1 | markdown | markdown | ✅ | ready | ready | ✅ | 1 | 112 | text=112 |
| 28 | web/web-vector.svg | web | 0.2 | image | image | ✅ | ready | ready | ✅ | 1 | 208 | image |
| 29 | text/text-plain.txt | text | 0.1 | code | code | ✅ | ready | ready | ✅ | 1 | 47 | text=47 |
| 30 | text/text-log.log | text | 0.1 | code | code | ✅ | ready | ready | ✅ | 1 | 100 | text=100 |
| 31 | code/code-sample.ts | code | 0.1 | code | code | ✅ | ready | ready | ✅ | 1 | 70 | text=70 |
| 32 | code/code-sample.js | code | 0 | code | code | ✅ | ready | ready | ✅ | 1 | 36 | text=36 |
| 33 | code/code-sample.vue | code | 0.1 | code | code | ✅ | ready | ready | ✅ | 1 | 95 | text=95 |
| 34 | code/code-sample.py | code | 0 | code | code | ✅ | ready | ready | ✅ | 1 | 32 | text=32 |
| 35 | code/code-sample.java | code | 0.1 | code | code | ✅ | ready | ready | ✅ | 1 | 67 | text=67 |
| 36 | code/code-sample.go | code | 0.1 | code | code | ✅ | ready | ready | ✅ | 1 | 53 | text=53 |
| 37 | code/code-sample.rs | code | 0 | code | code | ✅ | ready | ready | ✅ | 1 | 44 | text=44 |
| 38 | code/code-sample.sql | code | 0 | code | code | ✅ | ready | ready | ✅ | 1 | 43 | text=43 |
| 39 | code/code-sample.json | code | 0 | code | code | ✅ | ready | ready | ✅ | 1 | 45 | text=45 |
| 40 | code/code-sample.yaml | code | 0.1 | code | code | ✅ | ready | ready | ✅ | 1 | 59 | text=59 |
| 41 | images/img-sample.png | images | 5.4 | image | image | ✅ | unsupported_binary | unsupported_binary | ✅ | 0 | 0 | image |
| 42 | images/img-sample.jpg | images | 7.5 | image | image | ✅ | unsupported_binary | unsupported_binary | ✅ | 0 | 0 | image |
| 43 | images/img-sample.jpeg | images | 7.5 | image | image | ✅ | unsupported_binary | unsupported_binary | ✅ | 0 | 0 | image |
| 44 | images/img-sample.webp | images | 5.4 | image | image | ✅ | unsupported_binary | unsupported_binary | ✅ | 0 | 0 | image |
| 45 | images/img-sample.gif | images | 15.4 | image | image | ✅ | unsupported_binary | unsupported_binary | ✅ | 0 | 0 | image |
| 46 | archives/archive-sample.zip | archives | 0.4 | archive | archive | ✅ | ready | ready | ✅ | 1 | 32 | entries=3 total=3 |
| 47 | archives/archive-sample.tar | archives | 10 | archive | archive | ✅ | ready | ready | ✅ | 1 | 11 | entries=2 total=2 |
| 48 | archives/archive-sample.txt.gz | archives | 0.1 | archive | archive | ✅ | ready | - | - | 1 | 18 | entries=1 total=1 |
| 49 | archives/archive-sample.tgz | archives | 0.1 | archive | archive | ✅ | ready | ready | ✅ | 1 | 9 | entries=2 total=2 |
| 50 | scans/scan-pure-1p.pdf | scans | 34.5 | pdf | pdf | ✅ | scanned_no_text | scanned_no_text | ✅ | 0 | 0 | pdf(需前端渲染) |
| 51 | scans/scan-multipage-10p.pdf | scans | 326 | pdf | pdf | ✅ | scanned_no_text | scanned_no_text | ✅ | 0 | 0 | pdf(需前端渲染) |
| 52 | scans/scan-lowquality-skewed.pdf | scans | 39 | pdf | pdf | ✅ | scanned_no_text | scanned_no_text | ✅ | 0 | 0 | pdf(需前端渲染) |
| 53 | scans/scan-with-table.pdf | scans | 49.9 | pdf | pdf | ✅ | scanned_no_text | scanned_no_text | ✅ | 0 | 0 | pdf(需前端渲染) |
| 54 | scans/scan-formula.pdf | scans | 41.1 | pdf | pdf | ✅ | scanned_no_text | scanned_no_text | ✅ | 0 | 0 | pdf(需前端渲染) |
| 55 | scans/scan-ocred.pdf | scans | 405.2 | pdf | pdf | ✅ | ready | ready | ✅ | 1 | 137 | pdf(需前端渲染) |
| 56 | scans/scan-bilingual.pdf | scans | 36.2 | pdf | pdf | ✅ | scanned_no_text | scanned_no_text | ✅ | 0 | 0 | pdf(需前端渲染) |
| 57 | scans/scan-handwriting-sign.pdf | scans | 35.9 | pdf | pdf | ✅ | scanned_no_text | scanned_no_text | ✅ | 0 | 0 | pdf(需前端渲染) |
| 58 | security/sec-malicious.html | security | 0.3 | html | html | ✅ | ready | ready | ✅ | 1 | 41 | html=147 |
| 59 | security/sec-malicious.svg | security | 0.2 | image | image | ✅ | ready | ready | ✅ | 1 | 150 | image |
| 60 | security/sec-fake-secret.txt | security | 0.2 | code | code | ✅ | ready | ready | ✅ | 1 | 168 | text=168 |
| 61 | naming/中文合同样本.txt | naming | 0 | code | code | ✅ | ready | ready | ✅ | 1 | 8 | text=8 |
| 62 | naming/with space name.md | naming | 0 | markdown | markdown | ✅ | ready | ready | ✅ | 1 | 19 | text=19 |
| 63 | naming/emoji-😀-文件.txt | naming | 0 | code | code | ✅ | ready | ready | ✅ | 1 | 12 | text=12 |
| 64 | naming/a-very-long-filename-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.txt | naming | 0 | code | code | ✅ | ready | ready | ✅ | 1 | 8 | text=8 |
| 65 | boundary/edge-empty.txt | boundary | 0 | code | code | ✅ | ready | ready | ✅ | 0 | 0 | text=0 |
| 66 | boundary/edge-bad.docx | boundary | 0.3 | fallback | fallback | ✅ | error | error | ✅ | 0 | 0 |  |
| 67 | boundary/edge-bad.pdf | boundary | 0.2 | pdf | pdf | ✅ | error | error | ✅ | 0 | 0 | pdf(需前端渲染) |
| 68 | boundary/edge-unknown.xyz | boundary | 0 | fallback | fallback | ✅ | unsupported_binary | unsupported_binary | ✅ | 0 | 0 |  |
| 69 | perf/perf-big.xlsx | perf | 297.1 | spreadsheet | spreadsheet | ✅ | ready | - | - | 1 | 44030 | sheets=1 firstRows=160 |
| 70 | perf/perf-big.txt | perf | 5621.8 | code | code | ✅ | ready | ready | ✅ | 717 | 4039594 | text=4039617 |
| 71 | perf/perf-many-entries.zip | perf | 31.8 | archive | archive | ✅ | ready | ready | ✅ | 1 | 2399 | entries=200 total=300 |
| 72 | documents/doc-normal-text.pdf | documents | 14.3 | pdf | pdf | ✅ | ready | ready | ✅ | 1 | 184 | pdf(需前端渲染) |
| 73 | perf/perf-multipage.pdf | perf | 12 | pdf | pdf | ✅ | ready | ready | ✅ | 4 | 2809 | pdf(需前端渲染) |
| 74 | documents/doc-sheet-legacy.xls | documents | 3.5 | spreadsheet | spreadsheet | ✅ | ready | ready | ✅ | 1 | 62 | sheets=1 firstRows=4 |
| 75 | archives/archive-sample.rar | archives | 0.1 | archive | archive | ✅ | ready | ready | ✅ | 1 | 32 | entries=2 total=2 |
| 76 | documents/word-research-full.docx | documents | 89.6 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 641 | html=116534 |
| 77 | documents/word-business-charts.docx | documents | 11.3 | word_html | word_html | ✅ | ready | ready | ✅ | 1 | 270 | html=5770 |
| 78 | documents/excel-charts-dashboard.xlsx | documents | 12.6 | spreadsheet | spreadsheet | ✅ | ready | ready | ✅ | 3 | 637 | sheets=3 firstRows=8 |
| 79 | documents/pdf-analytics-charts-report.pdf | documents | 1052.2 | pdf | pdf | ✅ | ready | ready | ✅ | 1 | 559 | pdf(需前端渲染) |
| 80 | web/md-realistic-paper.md | web | 37.9 | markdown | markdown | ✅ | ready | ready | ✅ | 1 | 38240 | text=38240 |
| 81 | web/html-analytics-report.html | web | 77.4 | html | html | ✅ | ready | ready | ✅ | 1 | 385 | html=78861 |

## 四、能力发现（需要关注）

### 4.1 预览 kind 与预期不一致

无。

### 4.2 文本状态与预期不一致

无。

### 4.3 解析异常（error）

无。

### 4.4 预览安全告警

无。

### 4.5 安全扫描（密钥/脚本）

- `security/sec-malicious.html`：抽取文本残留脚本=否；预览=html=147
- `security/sec-malicious.svg`：抽取文本残留脚本=否；预览=image
- `security/sec-fake-secret.txt`：抽取文本残留脚本=否，密钥命中=0；预览=text=168
