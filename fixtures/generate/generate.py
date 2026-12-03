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
    cmd = ["pandoc", md_path, "-o", out_path]
    if fmt:
        cmd += ["-t", fmt]
    if extra:
        cmd += extra
    r = subprocess.run(cmd, capture_output=True, text=True)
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
    print("[12/12] Perf ..."); gen_perf()
    print("[13] Core generator (pdfkit/xls/rar) ..."); gen_core()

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
