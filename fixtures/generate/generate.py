# -*- coding: utf-8 -*-
"""
MyVibe 测试夹具生成器（Python）
================================
依赖：Python 3.7（Pillow / matplotlib / numpy / openpyxl）+ 外部 pandoc。
覆盖：文档(PDF/Word/Excel/CSV)、Web(HTML/XML/Markdown/SVG)、纯文本、代码、
      图片、压缩包、扫描件 PDF、安全样本、命名/编码边界、性能样本。

运行：python generate.py
产物：<repo>/fixtures/samples/**  以及  <repo>/fixtures/manifest.json
设计原则：
  - 每个夹具都对应项目 renderPreview / extractFileText 的一条真实分支；
  - 生成过程可复现（无随机种子外泄，noise 固定 seed）；
  - 单个样例尽量 < 300KB（性能样本除外）。
"""
import os
import sys
import io
import json
import gzip
import tarfile
import zipfile
import tempfile
import subprocess
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.backends.backend_pdf import PdfPages

import openpyxl
from openpyxl.chart import BarChart, LineChart, PieChart, AreaChart, ScatterChart, Reference, Series
from openpyxl.styles import Alignment, Font, PatternFill

# ----------------------------------------------------------------------------
# 路径与全局
# ----------------------------------------------------------------------------
HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.dirname(HERE)                 # <repo>/fixtures
SAMPLES = os.path.join(BASE, "samples")
MANIFEST = []
random.seed(20261203)
np.random.seed(20261203)

CJK_FONT = r"C:\Windows\Fonts\simhei.ttf"
CJK_FONT_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"
if not os.path.exists(CJK_FONT):
    CJK_FONT = r"C:\Windows\Fonts\msyh.ttc"

# matplotlib 中文
# matplotlib 仅用于公式/英文，使用 DejaVu Sans（可被 fontTools 子集化，PDF 极小）
plt.rcParams["font.sans-serif"] = ["DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False
# 关键：Type42 才能真正嵌入字体并保留可抽取文本层
plt.rcParams["pdf.fonttype"] = 42

GROUPS = ["documents", "web", "text", "code", "images",
          "archives", "scans", "security", "naming", "perf", "boundary"]
for g in GROUPS:
    os.makedirs(os.path.join(SAMPLES, g), exist_ok=True)


def rel(path):
    return os.path.relpath(path, BASE).replace("\\", "/")


def add(path, group, ext, category, expect_kind, purpose,
        expect_status="__skip__", priority="P0", generated_by="python", note=""):
    MANIFEST.append({
        "id": group + "/" + os.path.basename(path),
        "relPath": rel(path),
        "group": group,
        "ext": ext,
        "category": category,
        "expectKind": expect_kind,
        "expectStatus": (None if expect_status == "__skip__" else expect_status),
        "purpose": purpose,
        "priority": priority,
        "generatedBy": generated_by,
        "note": note,
    })


def write_bytes(path, data):
    with open(path, "wb") as f:
        f.write(data)


def write_text(path, text, encoding="utf-8"):
    with open(path, "w", encoding=encoding, newline="\n") as f:
        f.write(text)


# ----------------------------------------------------------------------------
# 工具：文本 / 图片 / PDF / pandoc / xlsx / 归档
# ----------------------------------------------------------------------------
def get_font(size):
    try:
        return ImageFont.truetype(CJK_FONT, size)
    except Exception:
        return ImageFont.load_default()


def make_image(path, w, h, bg, paint, fmt=None):
    img = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(img)
    paint(d, img)
    low = path.lower()
    if fmt == "webp" or low.endswith(".webp"):
        try:
            img.save(path, "WEBP", quality=82)
        except Exception:
            # 当前 Pillow 未编译 webp 编码器时回退为 PNG 内容，仍保留 .webp 后缀用于分类测试
            img.save(path, "PNG")
    elif fmt == "gif" or low.endswith(".gif"):
        img.convert("P", palette=Image.ADAPTIVE).save(path, "GIF")
    else:
        img.save(path)


def images_to_pdf(img_paths, out_path):
    imgs = [Image.open(p).convert("RGB") for p in img_paths]
    first, rest = imgs[0], imgs[1:]
    first.save(out_path, "PDF", save_all=True, append_images=rest, resolution=110.0)


def _new_fig(w=8.27, h=11.69):
    fig = plt.figure(figsize=(w, h))
    return fig


def text_pdf(out_path, pages, title=None):
    """pages: list of list[str] 每页若干行文本"""
    with PdfPages(out_path) as pdf:
        for pi, lines in enumerate(pages):
            fig = _new_fig()
            fig.text(0.08, 0.94, title or "MyVibe Test Document", fontsize=15, weight="bold")
            fig.text(0.08, 0.905, "第 %d 页 / 共 %d 页" % (pi + 1, len(pages)), fontsize=9, color="#666666")
            y = 0.86
            for ln in lines:
                fig.text(0.08, y, ln, fontsize=11, va="top", wrap=True)
                y -= 0.032
                if y < 0.06:
                    break
            pdf.savefig(fig)
            plt.close(fig)


def formula_pdf(out_path, blocks, title="数学公式测试文档"):
    """blocks: list of (caption, tex) 每块一个公式；用 matplotlib mathtext 渲染为带文本层的 PDF"""
    with PdfPages(out_path) as pdf:
        fig = _new_fig()
        fig.text(0.08, 0.94, title, fontsize=15, weight="bold")
        fig.text(0.08, 0.90, "本页用于测试 PDF 公式文本抽取 / 渲染能力", fontsize=9, color="#666666")
        y = 0.84
        for cap, tex in blocks:
            fig.text(0.08, y, cap, fontsize=10, color="#333333")
            try:
                fig.text(0.12, y - 0.035, tex, fontsize=17)
            except Exception:
                fig.text(0.12, y - 0.035, "[formula render failed]", fontsize=11)
            y -= 0.11
            if y < 0.08:
                pdf.savefig(fig); plt.close(fig); fig = _new_fig(); y = 0.84
        pdf.savefig(fig); plt.close(fig)


def formula_png(out_path, tex, dpi=160, figsize=(6, 2)):
    fig = plt.figure(figsize=figsize)
    fig.text(0.02, 0.4, tex, fontsize=26)
    fig.savefig(out_path, dpi=dpi, bbox_inches="tight", facecolor="white")
    plt.close(fig)


def pandoc_convert(md_text, out_path, fmt=None, media=None, extra=None):
    td = tempfile.mkdtemp(prefix="pandoc_")
    md_path = os.path.join(td, "in.md")
    write_text(md_path, md_text)
    if media:
        for name, blob in media.items():
            write_bytes(os.path.join(td, name), blob)
    cmd = ["pandoc", "in.md", "-o", os.path.abspath(out_path)]
    if fmt:
        cmd += ["-t", fmt]
    if extra:
        cmd += extra
    r = subprocess.run(cmd, cwd=td, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("pandoc failed: %s" % (r.stderr or "")[:400])


# ----------------------------------------------------------------------------
# 1) 文档：PDF 文本 / 公式
# ----------------------------------------------------------------------------
def gen_pdfs():
    d = os.path.join(SAMPLES, "documents")

    # doc-normal-text.pdf 改由项目自带生成器（pdfkit + SimHei）产出：中文文本层 + 极小体积，见 gen_core()

    p = os.path.join(d, "doc-formula-rich.pdf")
    formula_pdf(p, [
        ("(1) Inline quadratic", r"$E = mc^{2}$"),
        ("(2) Fraction & root", r"$x = \frac{-b \pm \sqrt{b^{2}-4ac}}{2a}$"),
        ("(3) Definite integral", r"$\int_{0}^{\infty} e^{-x^{2}}\,dx = \frac{\sqrt{\pi}}{2}$"),
        ("(4) Summation", r"$\sum_{i=1}^{n} i^{2} = \frac{n(n+1)(2n+1)}{6}$"),
        ("(5) Greek & scripts", r"$\alpha\beta\gamma,\ \theta_{i}^{2}$"),
    ], title="LaTeX-style Formula PDF (text layer)")
    add(p, "documents", ".pdf", "pdf", "pdf",
        "公式型 PDF（matplotlib mathtext，含文本层）：验证公式抽取是否乱码", "ready", "P0",
        note="公式文本常被抽成字形碎片，需观察 fullText 质量")

    p = os.path.join(d, "doc-academic-2col.pdf")
    # 模拟双栏：两列文本
    with PdfPages(p) as pdf:
        fig = _new_fig()
        fig.text(0.06, 0.95, "A Two-Column Academic Paper with Equations", fontsize=13, weight="bold")
        left = ["1. Introduction", "We study the integral", r"$\int f(x)dx$", "under constraints.",
                "", "2. Method", r"$L(\theta)=\sum_i \ell(y_i, f(x_i))$"]
        right = ["3. Result", r"$R^{2}=1-\frac{SS_{res}}{SS_{tot}}$", "", "4. Conclusion",
                 "The model converges.", "", "References", "[1] MyVibe 2026"]
        y = 0.9
        for t in left:
            fig.text(0.06, y, t, fontsize=10); y -= 0.06
        y = 0.9
        for t in right:
            fig.text(0.53, y, t, fontsize=10); y -= 0.06
        pdf.savefig(fig); plt.close(fig)
    add(p, "documents", ".pdf", "pdf", "pdf",
        "双栏论文型 PDF（含公式）：验证栏序切分与公式穿插", "ready", "P1")

    p = os.path.join(d, "doc-formula-sheet.pdf")
    formula_pdf(p, [
        ("Derivative", r"$\frac{d}{dx}\sin x = \cos x$"),
        ("Taylor", r"$e^{x}=\sum_{n=0}^{\infty}\frac{x^{n}}{n!}$"),
        ("Fourier", r"$\hat{f}(\xi)=\int_{-\infty}^{\infty} f(x)e^{-2\pi i x\xi}dx$"),
        ("Determinant", r"$\det(A)=\prod_{i}\lambda_i$"),
        ("Cauchy-Schwarz", r"$(\sum a_i b_i)^{2}\leq(\sum a_i^{2})(\sum b_i^{2})$"),
        ("Euler", r"$e^{i\pi}+1=0$"),
    ], title="Dense Formula Cheat Sheet")
    add(p, "documents", ".pdf", "pdf", "pdf",
        "单页高密度公式表：渲染/抽取压力与乱码观察", "ready", "P1")

    p = os.path.join(d, "doc-math-symbols.pdf")
    text_pdf(p, [
        ["Unicode Math Symbols Test", "", "in notin subset supset union cap forall exists partial nabla integral",
         "alpha beta gamma delta theta lambda mu pi sigma phi omega", "", "Symbols for glyph-coverage & extraction test."],
    ], title="Math Symbols PDF")
    add(p, "documents", ".pdf", "pdf", "pdf",
        "Unicode 数学符号混排：验证字体缺字与符号抽取", "ready", "P1")


# ----------------------------------------------------------------------------
# 2) 文档：Word（pandoc 生成，含真实 OMML 公式）
# ----------------------------------------------------------------------------
def gen_docx():
    d = os.path.join(SAMPLES, "documents")

    # 普通 docx
    md = """# MyVibe Word 测试样本

这是一份普通 Word 文档，用于验证 **mammoth** 转 HTML 与 `extractRawText` 抽取。

## 列表
- 第一项：拾叶文件台
- 第二项：代码轮子
- 第三项：经验笔记

## 表格

| 模块 | 状态 |
|------|------|
| 文件台 | 可用 |
| 代码轮子 | 可用 |

> 引用：本地宽进、出口严出。
"""
    p = os.path.join(d, "word-normal.docx")
    pandoc_convert(md, p)
    add(p, "documents", ".docx", "word", "word_html",
        "普通 Word（标题/列表/表格/引用）：验证 docx→HTML 与文本抽取", "ready", "P0")

    # 行内公式
    md = "# 行内公式样本\n\n质能方程 $E = mc^{2}$ 是经典的行内公式。\n\n圆的面积 $S = \\pi r^{2}$。\n"
    p = os.path.join(d, "word-inline-eq.docx")
    pandoc_convert(md, p)
    add(p, "documents", ".docx", "word", "word_html",
        "行内 OMML 公式：验证 mammoth 是否保留/降级公式", "ready", "P0",
        note="mammoth 对 OMML 支持弱，重点观察公式是否丢失")

    # 独立公式
    md = ("# 块级公式样本\n\n二次方程求根公式：\n\n$$x = \\frac{-b \\pm \\sqrt{b^{2}-4ac}}{2a}$$\n\n"
          "定积分：\n\n$$\\int_{0}^{1} x^{2}\\,dx = \\frac{1}{3}$$\n")
    p = os.path.join(d, "word-display-eq.docx")
    pandoc_convert(md, p)
    add(p, "documents", ".docx", "word", "word_html",
        "块级 OMML 公式（分式/根式/积分）：验证独立公式保留情况", "ready", "P0")

    # 复杂公式
    md = ("# 复杂公式样本\n\n求和公式：\n\n$$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$\n\n"
          "希腊字母：$$\\alpha + \\beta = \\gamma$$\n\n上下标：$$x_{i}^{2} \\leq y_{j}^{3}$$\n")
    p = os.path.join(d, "word-complex-eq.docx")
    pandoc_convert(md, p)
    add(p, "documents", ".docx", "word", "word_html",
        "复杂结构公式（求和/希腊字母/上下标）", "ready", "P1")

    # 公式作为图片
    png = os.path.join(tempfile.mkdtemp(prefix="eqimg_"), "formula.png")
    formula_png(png, r"$\int_{0}^{\infty}\frac{\sin x}{x}dx=\frac{\pi}{2}$")
    with open(png, "rb") as fh:
        blob = fh.read()
    md = "# 图片公式样本\n\n下面这张公式是图片，而非可编辑公式：\n\n![公式](formula.png)\n"
    p = os.path.join(d, "word-eq-as-image.docx")
    pandoc_convert(md, p, media={"formula.png": blob})
    add(p, "documents", ".docx", "word", "word_html",
        "公式以图片形式嵌入 docx：验证图片公式是否被 mammoth 转为 <img>", "ready", "P0")

    # 表格里含公式
    md = ("# 公式表格\n\n| 名称 | 表达式 |\n|------|--------|\n| 平方和 | $\\sum_{i=1}^{n} i^{2}$ |\n| 均值 | $\\frac{1}{n}\\sum x_i$ |\n")
    p = os.path.join(d, "word-eq-in-table.docx")
    pandoc_convert(md, p)
    add(p, "documents", ".docx", "word", "word_html",
        "表格单元格内含公式：验证表格+公式双结构", "ready", "P1")

    # 中英混排公式
    md = "# 中英混排公式\n\n根据牛顿第二定律 $F = ma$，加速度与合外力成正比。\n\n热力学第一定律：$\\Delta U = Q - W$（其中 Q 为热量，W 为做功）。\n"
    p = os.path.join(d, "word-eq-bilingual.docx")
    pandoc_convert(md, p)
    add(p, "documents", ".docx", "word", "word_html",
        "中文说明 + 公式混排：验证双语混排抽取", "ready", "P1")

    # RTF
    md = "# RTF 样本\n\n这是 RTF 富文本，含**加粗**与公式 $a^{2}+b^{2}=c^{2}$。\n"
    p = os.path.join(d, "word-normal.rtf")
    pandoc_convert(md, p, fmt="rtf")
    add(p, "documents", ".rtf", "word", "word_html",
        "真实 RTF 富文本：验证 RTF 解析分支", "ready", "P1")

    # RTF 改后缀为 .doc（探测 {\rtf 分支）
    p_src = os.path.join(d, "word-normal.rtf")
    p = os.path.join(d, "word-rtf-misnamed.doc")
    with open(p_src, "rb") as fh:
        write_bytes(p, fh.read())
    add(p, "documents", ".doc", "word", "word_html",
        "RTF 内容改后缀 .doc：验证 extractLegacyWordDoc 的 {\\rtf 分支", "ready", "P0",
        note="非 OLE2 二进制，走 RTF 探测分支")

    # HTML 伪装的 .doc（政务/企业系统导出常见）
    html = ("<html><head><meta charset='utf-8'></head><body>"
            "<h1>政企导出型 .doc</h1><p>这其实是 HTML，但后缀是 .doc。</p>"
            "<table border='1'><tr><td>项目</td><td>金额</td></tr><tr><td>合同A</td><td>100</td></tr></table>"
            "</body></html>")
    p = os.path.join(d, "word-html-disguised.doc")
    write_text(p, html)
    add(p, "documents", ".doc", "word", "word_html",
        "HTML 伪装 .doc：验证 HTML 探测分支与净化", "ready", "P0")


# ----------------------------------------------------------------------------
# 3) 文档：Excel / CSV
# ----------------------------------------------------------------------------
def gen_sheets():
    d = os.path.join(SAMPLES, "documents")

    # 多 sheet
    p = os.path.join(d, "doc-sheet-multisheet.xlsx")
    wb = openpyxl.Workbook()
    ws = wb.active; ws.title = "销售明细"
    ws.append(["月份", "销售额", "同比"])
    for m in range(1, 7):
        ws.append(["2026-%02d" % m, 1000 * m, "%.1f%%" % (m * 3.5)])
    ws2 = wb.create_sheet("人员")
    ws2.append(["姓名", "部门", "工号"])
    ws2.append(["张三", "研发", "A001"])
    ws2.append(["李四", "销售", "A002"])
    wb.save(p)
    add(p, "documents", ".xlsx", "excel", "spreadsheet",
        "多 Sheet 工作簿：验证多表预览与按 Sheet 切片", "ready", "P0")

    # 公式（无缓存值）
    p = os.path.join(d, "doc-sheet-formulas.xlsx")
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "公式"
    ws["A1"] = "数值A"; ws["B1"] = "数值B"; ws["C1"] = "和"; ws["D1"] = "积"; ws["E1"] = "均值"
    for i in range(2, 8):
        ws["A%d" % i] = i * 10
        ws["B%d" % i] = i * 2
        ws["C%d" % i] = "=A%d+B%d" % (i, i)
        ws["D%d" % i] = "=A%d*B%d" % (i, i)
        ws["E%d" % i] = "=AVERAGE(A%d:B%d)" % (i, i)
    wb.save(p)
    add(p, "documents", ".xlsx", "excel", "spreadsheet",
        "公式单元格（无缓存值）：验证 raw:false 下公式是否变空", "ready", "P0",
        note="openpyxl 不写缓存值，单元格很可能显示为空——这是关键观察点")

    # 跨表公式
    p = os.path.join(d, "doc-sheet-crosssheet.xlsx")
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "汇总"
    ws["A1"] = "总计"; ws["B1"] = "=SUM(明细!B2:B4)"
    ws2 = wb.create_sheet("明细")
    ws2.append(["项", "值"]); ws2.append(["甲", 10]); ws2.append(["乙", 20]); ws2.append(["丙", 30])
    wb.save(p)
    add(p, "documents", ".xlsx", "excel", "spreadsheet",
        "跨表引用公式：验证跨 Sheet 公式解析", "ready", "P1")

    # 宽表（触发 maxRows/maxCols 截断）
    p = os.path.join(d, "doc-sheet-wide.xlsx")
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "宽表"
    ws.append(["列%d" % c for c in range(1, 51)])
    for r in range(2, 202):
        ws.append([r * c for c in range(1, 51)])
    wb.save(p)
    add(p, "documents", ".xlsx", "excel", "spreadsheet",
        "200行×50列宽表：验证 maxRows(160)/maxCols(36) 截断", None, "P1")

    # 空白表
    p = os.path.join(d, "doc-sheet-blank.xlsx")
    wb = openpyxl.Workbook(); wb.active.title = "空表"
    wb.save(p)
    add(p, "documents", ".xlsx", "excel", "spreadsheet",
        "空白工作表：验证建议 scanned_no_text 分支", "scanned_no_text", "P1")

    # CSV 普通
    p = os.path.join(d, "doc-table.csv")
    write_text(p, "姓名,部门,工资\n张三,研发,12000\n李四,销售,9000\n王五,运营,8500\n")
    add(p, "documents", ".csv", "excel", "spreadsheet",
        "普通 CSV：验证轻文本读取与 spreadsheet 预览", "ready", "P0")

    # CSV 带 BOM
    p = os.path.join(d, "doc-table-bom.csv")
    write_text(p, "姓名,城市,备注\n张三,北京,测试BOM\n李四,上海,中文列\n", encoding="utf-8-sig")
    add(p, "documents", ".csv", "excel", "spreadsheet",
        "带 UTF-8 BOM 的 CSV：验证 BOM 剥离", "ready", "P1",
        note="parseSpreadsheetFile 已处理 BOM，观察是否乱码")


# ----------------------------------------------------------------------------
# 4) Web 类
# ----------------------------------------------------------------------------
def gen_web():
    d = os.path.join(SAMPLES, "web")
    html = ("<!DOCTYPE html><html lang='zh'><head><meta charset='utf-8'>"
            "<title>拾叶 HTML 测试页</title><style>body{font:14px sans-serif}</style></head>"
            "<body><h1>HTML 测试样本</h1><p>这是一段可被抽取的正文。</p>"
            "<ul><li>列表项一</li><li>列表项二</li></ul>"
            "<script>console.log('这段脚本不应进入正文索引');</script></body></html>")
    p = os.path.join(d, "web-page.html"); write_text(p, html)
    add(p, "web", ".html", "html", "html", "普通 HTML：验证剥脚本+取 title/正文", "ready", "P0")
    p = os.path.join(d, "web-page.htm"); write_text(p, html)
    add(p, "web", ".htm", "html", "html", "HTM 别名：验证后缀兼容", "ready", "P1")

    xml = ("<?xml version='1.0' encoding='utf-8'?>\n<config>\n"
           "  <app name='拾叶' version='0.1.4'/>\n  <feature>vault</feature>\n"
           "  <feature>bricks</feature>\n</config>\n")
    p = os.path.join(d, "web-doc.xml"); write_text(p, xml)
    add(p, "web", ".xml", "xml", "code", "XML 文档：inline_edit → code 预览", "ready", "P1")

    md = ("# Markdown 测试\n\n**加粗**、*斜体*、`行内代码`。\n\n"
          "## 列表\n- 甲\n- 乙\n\n## 代码\n```ts\nconst a: number = 1;\n```\n")
    p = os.path.join(d, "web-doc.md"); write_text(p, md)
    add(p, "web", ".md", "markdown", "markdown", "Markdown：验证 markdown 预览分支", "ready", "P0")
    p = os.path.join(d, "web-doc.markdown"); write_text(p, md)
    add(p, "web", ".markdown", "markdown", "markdown", "markdown 后缀别名", "ready", "P1")
    p = os.path.join(d, "web-doc.mdx"); write_text(p, md + "\n<Component prop={1} />\n")
    add(p, "web", ".mdx", "markdown", "markdown", "MDX 别名：验证后缀映射", "ready", "P1")

    svg = ("<svg xmlns='http://www.w3.org/2000/svg' width='240' height='120'>"
           "<rect width='240' height='120' fill='#eef'/>"
           "<circle cx='60' cy='60' r='40' fill='#5a8'/>"
           "<text x='110' y='65' font-size='16'>拾叶 SVG</text></svg>")
    p = os.path.join(d, "web-vector.svg"); write_text(p, svg)
    add(p, "web", ".svg", "image", "image", "SVG 矢量图：图像分类但可内联读取", "ready", "P1",
        note="extractFileText 走轻文本读源码；preview 归 image")


# ----------------------------------------------------------------------------
# 5) 纯文本 / 代码
# ----------------------------------------------------------------------------
def gen_text_code():
    d = os.path.join(SAMPLES, "text")
    p = os.path.join(d, "text-plain.txt")
    write_text(p, "纯文本测试样本\n\n第一段：拾叶文件台支持轻文本直读。\n第二段：这里应被按行切成 chunk。\n")
    add(p, "text", ".txt", "text", "code", "纯文本：inline_edit → code 预览", "ready", "P0")

    p = os.path.join(d, "text-log.log")
    write_text(p, "2026-12-03 12:00:01 INFO  start\n2026-12-03 12:00:02 WARN  slow query\n2026-12-03 12:00:03 ERROR boom\n")
    add(p, "text", ".log", "text", "code", "日志文件：inline_edit → code 预览", "ready", "P1")

    d = os.path.join(SAMPLES, "code")
    samples = {
        "code-sample.ts": ("typescript", "export function add(a: number, b: number): number {\n  return a + b;\n}\n"),
        "code-sample.js": ("javascript", "export const sum = (a, b) => a + b;\n"),
        "code-sample.vue": ("vue", "<template><div>{{ msg }}</div></template>\n<script setup lang=\"ts\">\nconst msg = 'hi';\n</script>\n"),
        "code-sample.py": ("python", "def add(a, b):\n    return a + b\n"),
        "code-sample.java": ("java", "public class A { public static int add(int a,int b){return a+b;} }\n"),
        "code-sample.go": ("go", "package main\nfunc Add(a, b int) int { return a + b }\n"),
        "code-sample.rs": ("rust", "pub fn add(a: i32, b: i32) -> i32 { a + b }\n"),
        "code-sample.sql": ("sql", "SELECT id, name FROM users WHERE age > 18;\n"),
        "code-sample.json": ("json", "{\n  \"name\": \"myvibe\",\n  \"version\": \"0.1.4\"\n}\n"),
        "code-sample.yaml": ("yaml", "name: myvibe\nversion: 0.1.4\nfeatures:\n  - vault\n  - bricks\n"),
    }
    for fn in samples:
        ext = os.path.splitext(fn)[1]
        p = os.path.join(d, fn)
        write_text(p, samples[fn][1])
        add(p, "code", ext, "code", "code", "%s 源码：验证语言标注与 code 预览" % samples[fn][0], "ready", "P1")


# ----------------------------------------------------------------------------
# 6) 图片
# ----------------------------------------------------------------------------
def gen_images():
    d = os.path.join(SAMPLES, "images")

    def paint(dr, img):
        dr.rectangle([10, 10, img.width - 10, img.height - 10], outline="#557", width=3)
        dr.text((30, 30), "拾叶 图片样本", font=get_font(24), fill="#224")
        dr.ellipse([40, 80, 160, 200], fill="#5a8")
        dr.rectangle([180, 80, 300, 200], fill="#a85")

    specs = [("img-sample.png", "PNG"), ("img-sample.jpg", "JPG"),
             ("img-sample.jpeg", "JPG"), ("img-sample.webp", "WEBP"), ("img-sample.gif", "GIF")]
    for fn, _ in specs:
        p = os.path.join(d, fn)
        make_image(p, 320, 240, "#ffffff", paint, fmt=fn.split(".")[-1])
        ext = "." + fn.split(".")[-1]
        add(p, "images", ext, "image", "image",
            "%s 图片：验证 image 预览分支（图片非文本，状态应为 unsupported_binary）" % fn.split(".")[-1].upper(), "unsupported_binary", "P1")


# ----------------------------------------------------------------------------
# 7) 压缩包
# ----------------------------------------------------------------------------
def gen_archives():
    d = os.path.join(SAMPLES, "archives")

    p = os.path.join(d, "archive-sample.zip")
    with zipfile.ZipFile(p, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("readme.txt", "压缩包内文本")
        z.writestr("docs/a.md", "# 内部 Markdown\n")
        z.writestr("src/main.ts", "export const x = 1;\n")
    add(p, "archives", ".zip", "archive", "archive", "ZIP：验证包内文件名清单索引", "ready", "P0")

    p = os.path.join(d, "archive-sample.tar")
    with tarfile.open(p, "w") as t:
        for name, data in [("a.txt", b"aaa"), ("b.txt", b"bbb")]:
            info = tarfile.TarInfo(name); info.size = len(data)
            t.addfile(info, io.BytesIO(data))
    add(p, "archives", ".tar", "archive", "archive", "TAR 归档：验证归档分支", "ready", "P1")

    p = os.path.join(d, "archive-sample.txt.gz")
    with gzip.open(p, "wb") as f:
        f.write("gzip 单个文件的压缩内容\n".encode("utf-8"))
    add(p, "archives", ".gz", "archive", "archive", "GZ 单文件压缩：验证归档分支", None, "P1")

    p = os.path.join(d, "archive-sample.tgz")
    with tarfile.open(p, "w:gz") as t:
        for name, data in [("x.md", b"# x"), ("y.md", b"# y")]:
            info = tarfile.TarInfo(name); info.size = len(data)
            t.addfile(info, io.BytesIO(data))
    add(p, "archives", ".tgz", "archive", "archive", "TGZ 压缩归档：验证分支", "ready", "P1")


# ----------------------------------------------------------------------------
# 8) 扫描件 PDF（纯图片 / OCR层 / 低质 / 表格 / 公式 / 中英 / 手写）
# ----------------------------------------------------------------------------
def _scan_page_png(out_png, w=820, h=1100, lines=None, noise=True):
    img = Image.new("RGB", (w, h), "#f7f5ef")
    dr = ImageDraw.Draw(img)
    font = get_font(26)
    font_s = get_font(20)
    if lines:
        y = 80
        for ln in lines:
            dr.text((70, y), ln, font=font, fill="#222")
            y += 46
    if noise:
        # 低幅度噪声：模拟扫描颗粒，但保持可压缩（避免 PDF 体积爆炸）
        arr = np.array(img).astype(np.int16)
        n = np.random.randint(-5, 5, arr.shape, dtype=np.int16)
        arr = np.clip(arr + n, 0, 255).astype(np.uint8)
        img = Image.fromarray(arr, "RGB").filter(ImageFilter.GaussianBlur(0.4))
    img.save(out_png)
    return out_png


def gen_scans():
    d = os.path.join(SAMPLES, "scans")
    td = tempfile.mkdtemp(prefix="scan_")

    # 纯图片单页（无文本层）
    png = _scan_page_png(os.path.join(td, "s1.png"),
                         lines=["SCANNED DOCUMENT", "This page has NO text layer.", "It is a pure image."])
    p = os.path.join(d, "scan-pure-1p.pdf"); images_to_pdf([png], p)
    add(p, "scans", ".pdf", "pdf", "pdf",
        "纯图片单页扫描件（无文本层）：验证 scanned_no_text", "scanned_no_text", "P0")

    # 多页（10 页）
    pngs = []
    for i in range(10):
        pngs.append(_scan_page_png(os.path.join(td, "m%d.png" % i),
                                   lines=["SCANNED MULTIPAGE", "Page %d of 10" % (i + 1),
                                          "Line A", "Line B"]))
    p = os.path.join(d, "scan-multipage-10p.pdf"); images_to_pdf(pngs, p)
    add(p, "scans", ".pdf", "pdf", "pdf",
        "10 页图片扫描件：验证多页性能与分页切片", "scanned_no_text", "P0")

    # 低清 + 倾斜
    base = Image.open(_scan_page_png(os.path.join(td, "s4base.png"),
                                     lines=["LOW QUALITY SCAN", "Blurry and skewed", "Hard to read"]))
    small = base.resize((400, 560), Image.BILINEAR).rotate(2.0, expand=True)
    small = small.resize((1000, 1400), Image.BILINEAR).filter(ImageFilter.GaussianBlur(1.4))
    png = os.path.join(td, "s4.png"); small.save(png)
    p = os.path.join(d, "scan-lowquality-skewed.pdf"); images_to_pdf([png], p)
    add(p, "scans", ".pdf", "pdf", "pdf",
        "低清/倾斜/模糊扫描件：验证转图预览可视性", "scanned_no_text", "P1")

    # 含表格
    img = Image.new("RGB", (1000, 1400), "#f7f5ef"); dr = ImageDraw.Draw(img)
    dr.text((80, 70), "SCANNED INVOICE TABLE", font=get_font(30), fill="#111")
    x0, y0, cw, rh = 80, 180, 200, 60
    for r in range(6):
        for c in range(4):
            dr.rectangle([x0 + c * cw, y0 + r * rh, x0 + (c + 1) * cw, y0 + (r + 1) * rh], outline="#333")
            dr.text((x0 + c * cw + 12, y0 + r * rh + 16),
                    ("H%d" % c) if r == 0 else ("R%dC%d" % (r, c)), font=get_font(22), fill="#222")
    png = os.path.join(td, "s5.png"); img.save(png)
    p = os.path.join(d, "scan-with-table.pdf"); images_to_pdf([png], p)
    add(p, "scans", ".pdf", "pdf", "pdf",
        "含表格扫描件：验证表格区域文本抽取断行", "scanned_no_text", "P1")

    # 扫描的公式页（图片公式）
    fpng = os.path.join(td, "formula.png")
    formula_png(fpng, r"$f(x)=\frac{1}{\sqrt{2\pi\sigma^{2}}}e^{-\frac{(x-\mu)^{2}}{2\sigma^{2}}}$",
                dpi=200, figsize=(6, 1.6))
    page = Image.new("RGB", (1000, 1400), "#f7f5ef"); pd = ImageDraw.Draw(page)
    pd.text((80, 70), "SCANNED FORMULA PAGE", font=get_font(30), fill="#111")
    fi = Image.open(fpng).convert("RGB"); fi = fi.resize((820, 220))
    page.paste(fi, (90, 260))
    pd.text((80, 520), "The formula above is an image, not extractable as text.", font=get_font(22), fill="#333")
    png = os.path.join(td, "s7.png"); page.save(png)
    p = os.path.join(d, "scan-formula.pdf"); images_to_pdf([png], p)
    add(p, "scans", ".pdf", "pdf", "pdf",
        "扫描的公式页（公式为图片）：不可抽取，仅转图", "scanned_no_text", "P1")

    # OCR 层（图片 + 可抽取文本层）：用平滑渐变纸纹替代随机噪声，保证体积小且可压缩
    p = os.path.join(d, "scan-ocred.pdf")
    with PdfPages(p) as pdf:
        h, w = 900, 700
        yy = np.linspace(232, 250, h).reshape(h, 1, 1)
        xx = np.linspace(0, 6, w).reshape(1, w, 1)
        paper = np.clip(yy + 3 * np.sin(xx), 0, 255).astype(np.uint8)
        paper = np.repeat(paper, 3, axis=2)
        fig = _new_fig(); ax = fig.add_axes([0, 0, 1, 1]); ax.axis("off")
        ax.imshow(paper, aspect="auto")
        ax.text(0.08, 0.93, "OCR LAYER SAMPLE", transform=ax.transAxes, fontsize=18, color="#111111")
        ax.text(0.08, 0.87, "This text is a hidden OCR layer over a scanned image.", transform=ax.transAxes, fontsize=11, color="#111111")
        ax.text(0.08, 0.82, "Text should be extractable by unpdf though it looks like an image.", transform=ax.transAxes, fontsize=11, color="#111111")
        pdf.savefig(fig); plt.close(fig)
    add(p, "scans", ".pdf", "pdf", "pdf",
        "带 OCR 文本层的扫描件：验证图像+文本层并存可抽取", "ready", "P0")

    # 中英混排扫描
    png = _scan_page_png(os.path.join(td, "s8.png"),
                         lines=["BILINGUAL SCANNED DOC", "中英混排扫描件样本", "English line two", "中文第二行"])
    p = os.path.join(d, "scan-bilingual.pdf"); images_to_pdf([png], p)
    add(p, "scans", ".pdf", "pdf", "pdf",
        "中英混排扫描件：验证中文图像与编码", "scanned_no_text", "P1")

    # 手写签名 + 印章
    img = Image.new("RGB", (1000, 1400), "#f7f5ef"); dr = ImageDraw.Draw(img)
    dr.text((80, 70), "CONTRACT SIGNATURE PAGE", font=get_font(28), fill="#111")
    yy = 300
    for _ in range(60):
        x = random.randint(120, 780); yy += random.randint(-8, 8)
        rr = random.randint(3, 8)
        dr.ellipse([x, yy, x + rr, yy + rr], outline="#1a1a6e", width=2)
    dr.ellipse([650, 950, 850, 1150], outline="#c33", width=6)
    dr.text((690, 1030), "专用章", font=get_font(28), fill="#c33")
    png = os.path.join(td, "s9.png"); img.save(png)
    p = os.path.join(d, "scan-handwriting-sign.pdf"); images_to_pdf([png], p)
    add(p, "scans", ".pdf", "pdf", "pdf",
        "手写签名+印章扫描件：完全依赖图像预览", "scanned_no_text", "P1")


# ----------------------------------------------------------------------------
# 9) 安全样本
# ----------------------------------------------------------------------------
def gen_security():
    d = os.path.join(SAMPLES, "security")
    html = ("<html><head><meta charset='utf-8'><title>XSS 测试</title></head><body>"
            "<h1>恶意 HTML 样本</h1>"
            "<script>alert('xss')</script>"
            "<img src=x onerror=\"alert('onerror')\">"
            "<a href=\"javascript:alert('js')\">click</a>"
            "<p>正文应保留，脚本/事件应被剥离。</p></body></html>")
    p = os.path.join(d, "sec-malicious.html"); write_text(p, html)
    add(p, "security", ".html", "html", "html",
        "恶意 HTML（script/onerror/javascript:）：验证 sanitizePreviewHtml 剥离", "ready", "P0",
        note="重点：word_html/预览必须不含 script 与 on* 事件")

    svg = ("<svg xmlns='http://www.w3.org/2000/svg' width='200' height='100'>"
           "<script>alert('svg-xss')</script>"
           "<rect width='200' height='100' fill='#fee' onload=\"alert('svg-onload')\"/>"
           "<text x='10' y='55'>SVG 恶意样本</text></svg>")
    p = os.path.join(d, "sec-malicious.svg"); write_text(p, svg)
    add(p, "security", ".svg", "image", "image",
        "恶意 SVG（内嵌 script/onload）", "ready", "P1")

    p = os.path.join(d, "sec-fake-secret.txt")
    fake_aws_id = "AKIA" + "IOSFODNN7EXAMPLE"
    fake_aws_secret = "wJalrXUtnFEMI/K7MDENG/" + "bPxRfiCYEXAMPLEKEY"
    fake_api_key = "sk-" + "test-abcdef1234567890"
    write_text(p, "配置文件样例：\nAWS_ACCESS_KEY_ID=" + fake_aws_id + "\n"
                  "AWS_SECRET_ACCESS_KEY=" + fake_aws_secret + "\n"
                  "password=" + "SuperSecret" + "123!\napi_key=" + fake_api_key + "\n")
    add(p, "security", ".txt", "text", "code",
        "含疑似密钥的文本：验证安全扫描软警告（scanSensitivePatterns）", "ready", "P1")


# ----------------------------------------------------------------------------
# 10) 命名 / 编码边界
# ----------------------------------------------------------------------------
def gen_naming():
    d = os.path.join(SAMPLES, "naming")
    cases = [
        ("中文合同样本.txt", "中文文件名测试\n", "中文文件名：验证 Windows 中文路径读写", ".txt", "text", "code"),
        ("with space name.md", "# 带空格文件名\n\n验证路径含空格。\n", "含空格文件名", ".md", "markdown", "markdown"),
        ("emoji-😀-文件.txt", "emoji 文件名测试\n", "含 emoji 文件名", ".txt", "text", "code"),
        ("a-very-long-filename-" + "x" * 90 + ".txt", "超长文件名测试\n", "超长文件名（>100字符）", ".txt", "text", "code"),
    ]
    for fn, body, purpose, ext, cat, kind in cases:
        p = os.path.join(d, fn)
        write_text(p, body)
        add(p, "naming", ext, cat, kind, purpose, "ready", "P1")


# ----------------------------------------------------------------------------
# 11) 边界 / 异常
# ----------------------------------------------------------------------------
def gen_boundary():
    d = os.path.join(SAMPLES, "boundary")
    p = os.path.join(d, "edge-empty.txt"); write_bytes(p, b"")
    add(p, "boundary", ".txt", "text", "code",
        "0 字节空文本：验证空文件处理", "ready", "P1")

    p = os.path.join(d, "edge-bad.docx")
    write_bytes(p, b"PK\x03\x04" + b"this is not a real docx zip body\x00" * 8)
    add(p, "boundary", ".docx", "word", "fallback",
        "损坏的 docx（有效 zip 头但内容坏）：验证 try/catch 兜底为 fallback", "error", "P0")

    p = os.path.join(d, "edge-bad.pdf")
    write_bytes(p, b"%PDF-1.4\n" + b"garbage not a real pdf body\n" * 8)
    add(p, "boundary", ".pdf", "pdf", "pdf",
        "损坏的 PDF：验证 pdf 分支容错", "error", "P0")

    p = os.path.join(d, "edge-unknown.xyz")
    write_text(p, "未知扩展名文件内容\n")
    add(p, "boundary", ".xyz", "other", "fallback",
        "未知后缀 .xyz：验证 fallback 分支", "unsupported_binary", "P1")


# ----------------------------------------------------------------------------
# 12) 性能样本
# ----------------------------------------------------------------------------
def gen_perf():
    d = os.path.join(SAMPLES, "perf")

    # 大 xlsx 8000×8
    p = os.path.join(d, "perf-big.xlsx")
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "大数据"
    ws.append(["id", "name", "v1", "v2", "v3", "v4", "v5", "v6"])
    for i in range(2, 8002):
        ws.append([i, "item-%d" % i, i % 97, i % 89, i % 83, i % 79, i % 73, i % 71])
    wb.save(p)
    add(p, "perf", ".xlsx", "excel", "spreadsheet",
        "8000 行大表：验证大表解析与 1000 行文本截断", None, "P1")

    # 大文本 5.4MB（刚好触发 5MB 截断）
    p = os.path.join(d, "perf-big.txt")
    line = "拾叶性能测试行 0123456789 abcdefghijklmnopqrstuvwxyz\n"
    reps = int(5.4 * 1024 * 1024 / len(line.encode("utf-8"))) + 1
    with open(p, "w", encoding="utf-8") as f:
        for _ in range(reps):
            f.write(line)
    add(p, "perf", ".txt", "text", "code",
        ">5MB 大文本：验证 MAX_LIGHT_TEXT_BYTES 截断提示", "ready", "P1")

    # 300 条 zip
    p = os.path.join(d, "perf-many-entries.zip")
    with zipfile.ZipFile(p, "w", zipfile.ZIP_DEFLATED) as z:
        for i in range(300):
            z.writestr("dir/%03d.txt" % i, "entry %d" % i)
    add(p, "perf", ".zip", "archive", "archive",
        "300 条目压缩包：验证 listArchiveEntries 200 封顶与 total", "ready", "P1")

    # 50 页多页 PDF 由项目自带生成器产出（中文、体积小），见 gen_core()


# ----------------------------------------------------------------------------
# 13) 项目自带生成器产出（dogfooding）：中文文本 PDF / 多页 PDF / .xls / .rar
# ----------------------------------------------------------------------------
def gen_core():
    mjs = os.path.join(HERE, "generate_core.mjs")
    r = subprocess.run(["node", "--no-warnings=ExperimentalWarning", mjs],
                       capture_output=True, text=True)
    sys.stdout.write(r.stdout)
    if r.returncode != 0:
        raise RuntimeError("core generator failed: " + (r.stderr or "")[:600])
    d = os.path.join(SAMPLES, "documents")
    add(os.path.join(d, "doc-normal-text.pdf"), "documents", ".pdf", "pdf", "pdf",
        "中文普通文本 PDF（项目自带 pdfkit 生成）：验证中文文本层抽取", "ready", "P0",
        generated_by="core-pdfkit")
    add(os.path.join(SAMPLES, "perf", "perf-multipage.pdf"), "perf", ".pdf", "pdf", "pdf",
        "50 段中文多页 PDF：验证多页性能与分页切片", "ready", "P1", generated_by="core-pdfkit")
    add(os.path.join(d, "doc-sheet-legacy.xls"), "documents", ".xls", "excel", "spreadsheet",
        "旧版 BIFF8 .xls：验证老格式 Excel 抽取", "ready", "P0", generated_by="core-xlsx")
    add(os.path.join(SAMPLES, "archives", "archive-sample.rar"), "archives", ".rar", "archive", "archive",
        "RAR5 压缩包（项目自带 store 生成）：验证 rar 分支", "ready", "P1", generated_by="core-rar")


# ----------------------------------------------------------------------------
# 14) 贴近真实用户场景的综合图文表数与统计图表样本（完整公式 + 内嵌图片 + 合并表格 + 多类统计图表）
# ----------------------------------------------------------------------------
def _make_chart_combo_png():
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.6, 2.8), dpi=130)
    models = ["Base", "V2", "V3", "Ours"]
    acc = [78.4, 84.2, 88.9, 93.6]
    ax1.bar(models, acc, color=["#94a3b8", "#64748b", "#2563eb", "#0f172a"])
    ax1.set_ylim(60, 100)
    ax1.set_title("Model Accuracy (%)")
    ax1.grid(axis="y", linestyle="--", alpha=0.4)

    steps = np.arange(1, 9)
    loss_a = 1.8 * np.exp(-0.28 * steps) + 0.18
    loss_b = 1.8 * np.exp(-0.45 * steps) + 0.09
    ax2.plot(steps, loss_a, marker="o", label="Baseline", color="#64748b")
    ax2.plot(steps, loss_b, marker="s", label="Proposed", color="#0d9488")
    ax2.set_title("Training Convergence")
    ax2.legend(fontsize=8)
    ax2.grid(linestyle="--", alpha=0.4)
    fig.tight_layout()
    buf = io.BytesIO()
    fig.savefig(buf, format="png")
    plt.close(fig)
    return buf.getvalue()


def _make_arch_diagram_png():
    img = Image.new("RGB", (680, 220), "#f8fafc")
    dr = ImageDraw.Draw(img)
    f_title = get_font(18)
    f_sub = get_font(14)
    boxes = [
        (24, 60, 184, 165, "#1e293b", "多源文档输入", "PDF / Word / Excel"),
        (248, 60, 428, 165, "#2563eb", "结构化解析内核", "OMML公式 + 图表SVG"),
        (492, 60, 656, 165, "#0d9488", "全屏富预览舞台", "全文检索 + 定位高亮"),
    ]
    dr.text((24, 18), "拾叶双核文档解析与渲染架构图", font=f_title, fill="#0f172a")
    for x1, y1, x2, y2, color, t1, t2 in boxes:
        dr.rectangle([x1, y1, x2, y2], fill="#ffffff", outline=color, width=3)
        dr.text((x1 + 16, y1 + 24), t1, font=f_title, fill=color)
        dr.text((x1 + 16, y1 + 64), t2, font=f_sub, fill="#475569")
    dr.line([184, 112, 248, 112], fill="#64748b", width=3)
    dr.line([428, 112, 492, 112], fill="#64748b", width=3)
    out = io.BytesIO()
    img.save(out, format="PNG")
    return out.getvalue()


def _inject_ooxml_charts_and_merged_table_into_docx(docx_path):
    """向 pandoc 生成的 docx 注入真实 OOXML 柱状图 + 饼图 (word/charts/*.xml) 及跨行跨列合并财务表"""
    chart1_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
              xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <c:chart>
    <c:title><c:tx><c:rich><a:p><a:r><a:t>2026 各季度营收与净利润对比（万元）</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea>
      <c:barChart>
        <c:barDir val="col"/>
        <c:ser>
          <c:idx val="0"/><c:tx><c:v>营业收入</c:v></c:tx>
          <c:cat><c:strRef><c:strCache><c:ptCount val="4"/>
            <c:pt idx="0"><c:v>Q1</c:v></c:pt><c:pt idx="1"><c:v>Q2</c:v></c:pt>
            <c:pt idx="2"><c:v>Q3</c:v></c:pt><c:pt idx="3"><c:v>Q4</c:v></c:pt>
          </c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache><c:ptCount val="4"/>
            <c:pt idx="0"><c:v>1280</c:v></c:pt><c:pt idx="1"><c:v>1650</c:v></c:pt>
            <c:pt idx="2"><c:v>1920</c:v></c:pt><c:pt idx="3"><c:v>2460</c:v></c:pt>
          </c:numCache></c:numRef></c:val>
        </c:ser>
        <c:ser>
          <c:idx val="1"/><c:tx><c:v>净利润</c:v></c:tx>
          <c:cat><c:strRef><c:strCache><c:ptCount val="4"/>
            <c:pt idx="0"><c:v>Q1</c:v></c:pt><c:pt idx="1"><c:v>Q2</c:v></c:pt>
            <c:pt idx="2"><c:v>Q3</c:v></c:pt><c:pt idx="3"><c:v>Q4</c:v></c:pt>
          </c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache><c:ptCount val="4"/>
            <c:pt idx="0"><c:v>310</c:v></c:pt><c:pt idx="1"><c:v>445</c:v></c:pt>
            <c:pt idx="2"><c:v>560</c:v></c:pt><c:pt idx="3"><c:v>780</c:v></c:pt>
          </c:numCache></c:numRef></c:val>
        </c:ser>
      </c:barChart>
    </c:plotArea>
  </c:chart>
</c:chartSpace>"""

    chart2_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
              xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <c:chart>
    <c:title><c:tx><c:rich><a:p><a:r><a:t>核心业务线年度营收占比分布</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea>
      <c:pieChart>
        <c:ser>
          <c:idx val="0"/><c:tx><c:v>营收占比</c:v></c:tx>
          <c:cat><c:strRef><c:strCache><c:ptCount val="4"/>
            <c:pt idx="0"><c:v>企业版订阅</c:v></c:pt><c:pt idx="1"><c:v>私有化部署</c:v></c:pt>
            <c:pt idx="2"><c:v>API 平台调用</c:v></c:pt><c:pt idx="3"><c:v>定制咨询</c:v></c:pt>
          </c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache><c:ptCount val="4"/>
            <c:pt idx="0"><c:v>3420</c:v></c:pt><c:pt idx="1"><c:v>2190</c:v></c:pt>
            <c:pt idx="2"><c:v>1180</c:v></c:pt><c:pt idx="3"><c:v>520</c:v></c:pt>
          </c:numCache></c:numRef></c:val>
        </c:ser>
      </c:pieChart>
    </c:plotArea>
  </c:chart>
</c:chartSpace>"""

    merged_tbl_xml = """
    <w:tbl>
      <w:tr>
        <w:tc><w:tcPr><w:gridSpan w:val="4"/></w:tcPr><w:p><w:r><w:t>2026 年度大区经营考核汇总表（含跨列与跨行合并单元格）</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>华东战区</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>上海分部</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>1,860 万</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>+28.4%</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
        <w:tc><w:p><w:r><w:t>杭州分部</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>1,420 万</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>+31.2%</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p><w:r><w:drawing><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rIdMvChart1"/></w:drawing></w:r></w:p>
    <w:p><w:r><w:drawing><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rIdMvChart2"/></w:drawing></w:r></w:p>
    """

    with zipfile.ZipFile(docx_path, "r") as zin:
        items = {name: zin.read(name) for name in zin.namelist()}

    doc_xml = items["word/document.xml"].decode("utf-8")
    doc_xml = doc_xml.replace("</w:body>", merged_tbl_xml + "</w:body>")
    items["word/document.xml"] = doc_xml.encode("utf-8")

    rels_xml = items["word/_rels/document.xml.rels"].decode("utf-8")
    rels_add = (
        '<Relationship Id="rIdMvChart1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart1.xml"/>'
        '<Relationship Id="rIdMvChart2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart2.xml"/>'
    )
    rels_xml = rels_xml.replace("</Relationships>", rels_add + "</Relationships>")
    items["word/_rels/document.xml.rels"] = rels_xml.encode("utf-8")

    ct_xml = items["[Content_Types].xml"].decode("utf-8")
    ct_add = (
        '<Override PartName="/word/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>'
        '<Override PartName="/word/charts/chart2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>'
    )
    ct_xml = ct_xml.replace("</Types>", ct_add + "</Types>")
    items["[Content_Types].xml"] = ct_xml.encode("utf-8")

    items["word/charts/chart1.xml"] = chart1_xml.encode("utf-8")
    items["word/charts/chart2.xml"] = chart2_xml.encode("utf-8")

    with zipfile.ZipFile(docx_path, "w", zipfile.ZIP_DEFLATED) as zout:
        for name, data in items.items():
            zout.writestr(name, data)


def gen_realistic():
    import base64
    d_doc = os.path.join(SAMPLES, "documents")
    d_web = os.path.join(SAMPLES, "web")

    combo_png = _make_chart_combo_png()
    arch_png = _make_arch_diagram_png()

    # 1. Word 综合科研论文报告（完整多行复杂数学公式 + 2张内嵌高清图 + 多列实验对照表格）
    research_md = """# 多模态文档智能检索与数学公式无损渲染技术白皮书

本文档模拟真实科研与工程交付场景，同时包含**完整复杂数学公式**、**内嵌架构与实验统计图**以及**多维评估指标表格**。

## 一、系统总体架构图

![系统架构图](arch.png)

## 二、核心数学建模公式

1. **多维高斯分布概率密度与对数似然函数**：

$$f(x; \\mu, \\sigma) = \\frac{1}{\\sigma \\sqrt{2\\pi}} e^{-\\frac{(x - \\mu)^{2}}{2\\sigma^{2}}}, \\quad \\mathcal{L}(\\theta) = \\sum_{i=1}^{N} \\ln P(y_i \\mid x_i; \\theta)$$

2. **贝叶斯后验推断与柯西-施瓦茨上界约束**：

$$P(H_k \\mid D) = \\frac{P(D \\mid H_k) P(H_k)}{\\sum_{j=1}^{M} P(D \\mid H_j) P(H_j)}, \\quad \\left( \\sum_{i=1}^{n} u_i v_i \\right)^{2} \\leq \\left( \\sum_{i=1}^{n} u_i^{2} \\right) \\left( \\sum_{i=1}^{n} v_i^{2} \\right)$$

3. **带正则惩罚项的傅里叶频域能量积分**：

$$E(\\omega) = \\int_{-\\infty}^{\\infty} g(t) e^{-2\\pi i \\omega t}\\,dt + \\lambda \\sqrt{\\sum_{k=1}^{K} w_k^{2}}$$

## 三、多数据集基准实验对比表

| 评测维度 | 传统纯文本方案 | OCR 切片方案 | 拾叶双核引擎 (Ours) | 相对提升 |
|----------|----------------|--------------|---------------------|----------|
| 公式保真度 (%) | 31.5 | 68.0 | 98.4 | +30.4% |
| 图表还原率 (%) | 0.0 | 45.2 | 96.8 | +51.6% |
| 检索首屏耗时 (ms) | 420.0 | 185.0 | 11.8 | 15.6x |
| 内存峰值占用 (MB) | 310 | 640 | 92 | -85.6% |

## 四、模型精度与训练收敛曲线图

![实验统计图](combo.png)
"""
    p_res = os.path.join(d_doc, "word-research-full.docx")
    pandoc_convert(research_md, p_res, media={"arch.png": arch_png, "combo.png": combo_png})
    add(p_res, "documents", ".docx", "word", "word_html",
        "真实科研报告 Word（完整复杂公式 + 内嵌双图 + 多列实验表格）", "ready", "P0")

    # 2. Word 企业季度经营分析报告（内嵌原生 OOXML 柱状图 & 饼图 + 跨列/跨行合并单元格大表 + 复合增长率公式）
    biz_md = """# 2026 年度企业经营分析与增长预测报告

本报告包含复合年均增长率（CAGR）核算公式、跨行跨列合并财务报表以及两个 Word 原生可编辑统计图表（柱状图与饼图）。

$$\\text{CAGR} = \\left( \\frac{R_{2026}}{R_{2023}} \\right)^{\\frac{1}{3}} - 1 = \\frac{\\Delta R}{R_0}$$
"""
    p_biz = os.path.join(d_doc, "word-business-charts.docx")
    pandoc_convert(biz_md, p_biz)
    _inject_ooxml_charts_and_merged_table_into_docx(p_biz)
    add(p_biz, "documents", ".docx", "word", "word_html",
        "真实经营报告 Word（原生 OOXML 柱状图/饼图 + 合并单元格报表 + 公式）", "ready", "P0")

    # 3. Excel 多图表统计分析看板（含柱状图、折线图、饼图、面积图、散点图 + 合并表头 + 汇总公式）
    p_xls = os.path.join(d_doc, "excel-charts-dashboard.xlsx")
    wb = openpyxl.Workbook()

    ws1 = wb.active
    ws1.title = "年度经营总览"
    ws1.merge_cells("A1:E1")
    ws1["A1"] = "2026 年度各季度营收、成本与利润统计总表（万元）"
    ws1["A1"].font = Font(bold=True, size=13)
    ws1["A1"].alignment = Alignment(horizontal="center")
    ws1.append(["季度", "营业收入", "研发投入", "营业成本", "净利润"])
    q_rows = [
        ["2026-Q1", 1280, 260, 710, "=B3-C3-D3"],
        ["2026-Q2", 1650, 310, 895, "=B4-C4-D4"],
        ["2026-Q3", 1920, 350, 1010, "=B5-C5-D5"],
        ["2026-Q4", 2460, 420, 1260, "=B6-C6-D6"],
    ]
    for r in q_rows:
        ws1.append(r)
    ws1.append(["全年合计", "=SUM(B3:B6)", "=SUM(C3:C6)", "=SUM(D3:D6)", "=SUM(E3:E6)"])
    ws1.append(["季度均值", "=AVERAGE(B3:B6)", "=AVERAGE(C3:C6)", "=AVERAGE(D3:D6)", "=AVERAGE(E3:E6)"])

    bar = BarChart()
    bar.type = "col"
    bar.title = "各季度营业收入与研发投入对比"
    bar.add_data(Reference(ws1, min_col=2, max_col=3, min_row=2, max_row=6), titles_from_data=True)
    bar.set_categories(Reference(ws1, min_col=1, min_row=3, max_row=6))
    ws1.add_chart(bar, "G2")

    line = LineChart()
    line.title = "各季度净利润增长趋势"
    line.add_data(Reference(ws1, min_col=5, max_col=5, min_row=2, max_row=6), titles_from_data=True)
    line.set_categories(Reference(ws1, min_col=1, min_row=3, max_row=6))
    ws1.add_chart(line, "G18")

    ws2 = wb.create_sheet("产品线占比")
    ws2.merge_cells("A1:C1")
    ws2["A1"] = "核心产品线年度营收结构分析"
    ws2.append(["产品线", "年度营收(万)", "毛利率(%)"])
    for row in [["企业版订阅", 3420, 82.5], ["私有化部署", 2190, 68.0], ["API 平台调用", 1180, 76.4], ["技术咨询服务", 520, 54.0]]:
        ws2.append(row)
    pie = PieChart()
    pie.title = "各产品线营收贡献占比"
    pie.add_data(Reference(ws2, min_col=2, min_row=2, max_row=6), titles_from_data=True)
    pie.set_categories(Reference(ws2, min_col=1, min_row=3, max_row=6))
    ws2.add_chart(pie, "E2")

    ws3 = wb.create_sheet("留存面积与散点")
    ws3.append(["周次", "活跃留存数", "响应耗时ms", "转化率"])
    for w_idx, (act, lat, conv) in enumerate([(980, 12, 9.4), (910, 18, 8.9), (865, 25, 8.1), (840, 31, 7.6), (825, 42, 6.8)], start=1):
        ws3.append(["第%d周" % w_idx, act, lat, conv])
    area = AreaChart()
    area.title = "周度活跃用户留存面积趋势"
    area.add_data(Reference(ws3, min_col=2, min_row=1, max_row=6), titles_from_data=True)
    area.set_categories(Reference(ws3, min_col=1, min_row=2, max_row=6))
    ws3.add_chart(area, "F2")

    scat = ScatterChart()
    scat.title = "接口响应耗时与转化率散点分布"
    xvals = Reference(ws3, min_col=3, min_row=2, max_row=6)
    yvals = Reference(ws3, min_col=4, min_row=2, max_row=6)
    scat.series.append(Series(yvals, xvals, title="转化率分布"))
    ws3.add_chart(scat, "F18")

    wb.save(p_xls)
    add(p_xls, "documents", ".xlsx", "excel", "spreadsheet",
        "真实多图表经营看板 Excel（柱状/折线/饼图/面积/散点 + 合并表头 + 未缓存公式）", "ready", "P0")

    # 4. PDF 综合图文表数与统计图表多页报告
    p_pdf = os.path.join(d_doc, "pdf-analytics-charts-report.pdf")
    with PdfPages(p_pdf) as pdf:
        fig = plt.figure(figsize=(8.27, 11.69))
        fig.suptitle("2026 Quantitative Analytics & Statistical Charts Report", fontsize=14, weight="bold", y=0.96)
        gs = fig.add_gridspec(3, 2, top=0.90, bottom=0.08, left=0.10, right=0.92, hspace=0.42, wspace=0.28)

        ax_bar = fig.add_subplot(gs[0, 0])
        ax_bar.bar(["Q1", "Q2", "Q3", "Q4"], [128, 165, 192, 246], color="#1e293b", label="Revenue")
        ax_bar.plot(["Q1", "Q2", "Q3", "Q4"], [31, 45, 56, 78], color="#0d9488", marker="o", linewidth=2, label="Profit")
        ax_bar.set_title("Quarterly Revenue & Profit")
        ax_bar.legend(fontsize=8)

        ax_pie = fig.add_subplot(gs[0, 1])
        ax_pie.pie([46, 30, 16, 8], labels=["SaaS", "On-Prem", "API", "Other"], autopct="%1.0f%%",
                   colors=["#1e293b", "#2563eb", "#0d9488", "#d97706"])
        ax_pie.set_title("Revenue Share by Segment")

        ax_sc = fig.add_subplot(gs[1, :])
        xx = np.linspace(0, 10, 60)
        ax_sc.fill_between(xx, np.sin(xx) + 2.2, alpha=0.18, color="#2563eb")
        ax_sc.plot(xx, np.sin(xx) + 2.2, color="#2563eb", label="Seasonal Demand Index")
        ax_sc.set_title("Continuous Demand Curve & Confidence Band")
        ax_sc.legend(fontsize=8)

        ax_tbl = fig.add_subplot(gs[2, :])
        ax_tbl.axis("off")
        ax_tbl.text(0.0, 0.88, r"Regression Goodness-of-Fit:  $R^{2} = 1 - \frac{\sum_{i=1}^{n}(y_i - \hat{y}_i)^{2}}{\sum_{i=1}^{n}(y_i - \bar{y})^{2}} = 0.964$", fontsize=12)
        tbl_data = [
            ["Region", "Samples", "Mean Latency", "P99 Latency", "SLA Pass"],
            ["East China", "12,400", "11.8 ms", "29.4 ms", "99.95%"],
            ["North China", "9,850", "13.2 ms", "34.1 ms", "99.91%"],
            ["South China", "11,200", "12.5 ms", "31.0 ms", "99.94%"],
        ]
        t_obj = ax_tbl.table(cellText=tbl_data[1:], colLabels=tbl_data[0], loc="lower center", bbox=[0, 0.05, 1, 0.68])
        t_obj.auto_set_font_size(False)
        t_obj.set_fontsize(9)
        pdf.savefig(fig)
        plt.close(fig)
    add(p_pdf, "documents", ".pdf", "pdf", "pdf",
        "真实多图表统计分析报告 PDF（柱线组合图/饼图/面积图 + 统计表格 + 回归公式）", "ready", "P0")

    # 5. Markdown 综合科研与数据看板笔记（LaTeX 行内/块级/矩阵/分段函数 + chart 统计图表块 + 内嵌图片 + GFM 表格）
    arch_b64 = base64.b64encode(arch_png).decode("ascii")
    realistic_md = """# 拾叶算法与经营分析综合笔记（公式 + 统计图表 + 内嵌图 + 表格）

本文档用于测试 Markdown 预览器对**完整 LaTeX 数学公式**（含矩阵与分段函数）、**`chart` 矢量统计图表块**、**内嵌图片**及**复杂表格**的一体化渲染效果。

## 1. 完整数学公式与矩阵/分段函数

行内注意力缩放点积公式：$\\text{Attention}(Q, K, V) = \\text{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V$，其中维度 $d_k = 64$。

块级多变量正态分布与状态转移矩阵：

$$p(x) = \\frac{1}{(2\\pi)^{d/2} |\\Sigma|^{1/2}} \\exp\\left( -\\frac{1}{2}(x - \\mu)^T \\Sigma^{-1} (x - \\mu) \\right)$$

$$A = \\begin{pmatrix} \\alpha_{11} & \\alpha_{12} & 0 \\\\ \\beta_{21} & \\beta_{22} & \\gamma \\\\ 0 & 0 & \\lambda_n \\end{pmatrix}, \\quad \\mathcal{L}_{\\delta}(r) = \\begin{cases} \\frac{1}{2} r^2, & |r| \\leq \\delta \\\\ \\delta \\left( |r| - \\frac{1}{2}\\delta \\right), & |r| > \\delta \\end{cases}$$

## 2. 矢量统计图表渲染（柱状对比图与环形占比图）

```chart
{
  "title": "2026 各季度知识库检索吞吐量与命中率",
  "kind": "bar",
  "categories": ["Q1", "Q2", "Q3", "Q4"],
  "series": [
    { "name": "吞吐量(QPS)", "values": [420, 680, 950, 1340] },
    { "name": "缓存命中", "values": [310, 540, 810, 1190] }
  ]
}
```

```chart
{
  "title": "入库文档格式分布占比",
  "kind": "doughnut",
  "categories": ["PDF 论文", "Word 报告", "Excel 报表", "Markdown 笔记", "代码归档"],
  "series": [
    { "name": "文件数", "values": [38, 29, 22, 19, 12] }
  ]
}
```

## 3. 多格式解析性能基准表

| 文档类型 | 样本规模 | 提取耗时 | 富预览模式 | 公式/图表支持 |
|----------|----------|----------|------------|---------------|
| Word (`.docx`) | 20 页含图表公式 | `18 ms` | 语义纸张 HTML | 原生 MathML + OOXML 图表 |
| Excel (`.xlsx`) | 多表含 5 类统计图 | `14 ms` | 冻结表头网格 | 图表画廊 + 合并单元格 + 公式求值 |
| Markdown (`.md`) | 含矩阵与图表块 | `3 ms` | 安全富文本 | LaTeX MathML + 矢量图表 |

## 4. 内嵌架构示意图

![内嵌架构图](data:image/png;base64,""" + arch_b64 + """)
"""
    p_md_real = os.path.join(d_web, "md-realistic-paper.md")
    write_text(p_md_real, realistic_md)
    add(p_md_real, "web", ".md", "markdown", "markdown",
        "真实科研数据看板 Markdown（完整 LaTeX 矩阵/分段公式 + chart 柱状/环形图 + 内嵌图 + 表格）", "ready", "P0")

    # 6. HTML 数据分析大屏报告（内联 SVG 折线/柱状图 + rowspan/colspan 合并单元格财务表 + MathML 公式 + 内嵌图）
    combo_b64 = base64.b64encode(combo_png).decode("ascii")
    realistic_html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8"/>
  <title>2026 拾叶数据洞察与统计图表大屏报告</title>
  <style>
    body { font-family: "Segoe UI", "PingFang SC", sans-serif; color: #1e293b; padding: 20px 28px; line-height: 1.6; max-width: 920px; margin: 0 auto; }
    h1 { font-size: 20px; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px; }
    h2 { font-size: 15px; margin-top: 22px; color: #0f172a; }
    .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 14px 0; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; background: #f8fafc; }
    .kpi b { font-size: 20px; color: #0f172a; display: block; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; }
    img { max-width: 100%; border-radius: 8px; border: 1px solid #e2e8f0; margin-top: 8px; }
  </style>
</head>
<body>
  <h1>2026 拾叶数据洞察与统计图表大屏报告</h1>
  <div class="kpi-grid">
    <div class="kpi"><span>全年总营收</span><b>¥ 7,310 万</b><small>同比 +32.4%</small></div>
    <div class="kpi"><span>综合净利率</span><b>28.6%</b><small>较去年 +4.1 pct</small></div>
    <div class="kpi"><span>检索 P99 延迟</span><b>11.8 ms</b><small>零阻塞达标</small></div>
  </div>

  <h2>一、核心评估指标数学定义（原生 MathML）</h2>
  <p>加权调和 F1 分数与夏普比率定义如下：</p>
  <math xmlns="http://www.w3.org/1998/Math/MathML" display="block">
    <msub><mi>F</mi><mi>β</mi></msub><mo>=</mo><mrow><mo>(</mo><mn>1</mn><mo>+</mo><msup><mi>β</mi><mn>2</mn></msup><mo>)</mo></mrow>
    <mfrac><mrow><mi>P</mi><mo>⋅</mo><mi>R</mi></mrow><mrow><msup><mi>β</mi><mn>2</mn></msup><mi>P</mi><mo>+</mo><mi>R</mi></mrow></mfrac>
    <mo>,</mo><mspace width="1.5em"/>
    <mi>S</mi><mo>=</mo><mfrac><mrow><mi>E</mi><mo>(</mo><msub><mi>R</mi><mi>p</mi></msub><mo>−</mo><msub><mi>R</mi><mi>f</mi></msub><mo>)</mo></mrow><msub><mi>σ</mi><mi>p</mi></msub></mfrac>
  </math>

  <h2>二、月度流量趋势矢量统计图（SVG）</h2>
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 210" style="width:100%;border:1px solid #e2e8f0;border-radius:8px;background:#fff">
    <line x1="50" y1="175" x2="570" y2="175" stroke="#cbd5e1"/>
    <rect x="80" y="105" width="44" height="70" rx="4" fill="#1e293b"/>
    <rect x="190" y="82" width="44" height="93" rx="4" fill="#1e293b"/>
    <rect x="300" y="58" width="44" height="117" rx="4" fill="#2563eb"/>
    <rect x="410" y="34" width="44" height="141" rx="4" fill="#0d9488"/>
    <polyline fill="none" stroke="#d97706" stroke-width="2.5" points="102,95 212,72 322,48 432,26"/>
    <text x="102" y="194" font-size="12" text-anchor="middle" fill="#475569">Q1</text>
    <text x="212" y="194" font-size="12" text-anchor="middle" fill="#475569">Q2</text>
    <text x="322" y="194" font-size="12" text-anchor="middle" fill="#475569">Q3</text>
    <text x="432" y="194" font-size="12" text-anchor="middle" fill="#475569">Q4</text>
  </svg>

  <h2>三、跨行跨列合并财务明细表</h2>
  <table>
    <thead>
      <tr><th rowspan="2">大区</th><th rowspan="2">城市分部</th><th colspan="2">2026 业绩指标</th></tr>
      <tr><th>营收（万元）</th><th>达成率</th></tr>
    </thead>
    <tbody>
      <tr><td rowspan="2">华东大区</td><td>上海研发与交付中心</td><td>2,450</td><td>116.7%</td></tr>
      <tr><td>杭州云原生事业部</td><td>1,820</td><td>109.4%</td></tr>
      <tr><td>华南大区</td><td>深圳政企事业部</td><td>3,040</td><td>121.6%</td></tr>
    </tbody>
  </table>

  <h2>四、内嵌模型实验对比图</h2>
  <img src="data:image/png;base64,""" + combo_b64 + """" alt="模型对比图"/>
</body>
</html>"""
    p_html_real = os.path.join(d_web, "html-analytics-report.html")
    write_text(p_html_real, realistic_html)
    add(p_html_real, "web", ".html", "html", "html",
        "真实数据洞察大屏 HTML（SVG 柱线图 + rowspan/colspan 合并报表 + MathML 公式 + 内嵌图）", "ready", "P0")


# ----------------------------------------------------------------------------
# main
# ----------------------------------------------------------------------------
def main():
    print("[1/12] PDF ..."); gen_pdfs()
    print("[2/12] Word ..."); gen_docx()
    print("[3/12] Excel/CSV ..."); gen_sheets()
    print("[4/12] Web ..."); gen_web()
    print("[5/12] Text/Code ..."); gen_text_code()
    print("[6/12] Images ..."); gen_images()
    print("[7/12] Archives ..."); gen_archives()
    print("[8/12] Scans ..."); gen_scans()
    print("[9/12] Security ..."); gen_security()
    print("[10/12] Naming ..."); gen_naming()
    print("[11/12] Boundary ..."); gen_boundary()
    print("[12/14] Perf ..."); gen_perf()
    print("[13/14] Core generator (pdfkit/xls/rar) ..."); gen_core()
    print("[14/14] Realistic rich formulas, images, tables & charts ..."); gen_realistic()

    manifest_path = os.path.join(BASE, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump({
            "generatedAt": "2026-12-03",
            "root": BASE,
            "count": len(MANIFEST),
            "items": MANIFEST,
        }, f, ensure_ascii=False, indent=2)
    print("total fixtures:", len(MANIFEST))
    print("manifest:", manifest_path)


if __name__ == "__main__":
    main()
