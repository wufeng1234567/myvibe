/**
 * 纯本地零依赖离线 OCR 提取器（Windows 原生 WinRT Windows.Media.Ocr）：
 * - 直接复用系统语言包（优先 zh-Hans-CN / 用户默认语言，兼容中英文混排）
 * - 支持光栅图片 (.png/.jpg/.jpeg/.webp/.bmp/.gif/.tif/.tiff) 与无文本层扫描版 PDF (.pdf)
 * - 全程在本地子进程内离线识别，无任何外部网络请求、云端上传或三方二进制体积膨胀
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { LocalOcrPage, LocalOcrResult } from "../schemas/index.js";

const execFileAsync = promisify(execFile);

export const OCR_RASTER_IMAGE_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".bmp",
  ".gif",
  ".tif",
  ".tiff"
]);

export function isLocalOcrSupported(): boolean {
  return process.platform === "win32";
}

export function isLocalOcrTargetExt(ext: string): boolean {
  const clean = String(ext || "").toLowerCase();
  return clean === ".pdf" || OCR_RASTER_IMAGE_EXTS.has(clean);
}

/**
 * 清洗 Windows.Media.Ocr 输出在中文汉字之间插入的多余空格，
 * 同时保留英文单词之间与换行段落排版。
 */
export function normalizeOcrCjkSpacing(raw: string): string {
  if (!raw) return "";
  let out = raw.replace(/\r\n/g, "\n");
  for (let i = 0; i < 2; i += 1) {
    out = out.replace(/([\u3400-\u9fff\uf900-\ufaff])[ \t]+([\u3400-\u9fff\uf900-\ufaff])/g, "$1$2");
  }
  out = out
    .replace(/([\u3400-\u9fff\uf900-\ufaff])[ \t]+([，。！？；：、）】》”’])/g, "$1$2")
    .replace(/([（【《“‘])[ \t]+([\u3400-\u9fff\uf900-\ufaff])/g, "$1$2")
    .replace(/([，。！？；：、）】》”’])[ \t]+/g, "$1")
    .replace(/[ \t]+([（【《“‘])/g, "$1");
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && idx < arr.length - 1 && arr[idx - 1].length > 0))
    .join("\n")
    .trim();
}

const WINRT_OCR_POWERSHELL_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$targetPath = $env:MYVIBE_OCR_TARGET
if (-not $targetPath -or -not (Test-Path -LiteralPath $targetPath)) {
  throw 'Target file does not exist.'
}
$maxPages = 15
if ($env:MYVIBE_OCR_MAX_PAGES) {
  [void][int]::TryParse($env:MYVIBE_OCR_MAX_PAGES, [ref]$maxPages)
}
if ($maxPages -lt 1) { $maxPages = 15 }

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation__BT__1'
})[0]
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
})[0]

function Await-Op($op, [Type]$resultType) {
  $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  $task.Wait(-1) | Out-Null
  return $task.Result
}
function Await-Action($act) {
  $task = $asTaskAction.Invoke($null, @($act))
  $task.Wait(-1) | Out-Null
}

[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.FileAccessMode, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrResult, Windows.Media.Ocr, ContentType = WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType = WindowsRuntime] | Out-Null

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) {
  foreach ($tag in @('zh-Hans-CN', 'en-US')) {
    try {
      $lang = New-Object Windows.Globalization.Language($tag)
      if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) {
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
        if ($engine) { break }
      }
    } catch {}
  }
}
if (-not $engine) {
  throw 'Windows OCR engine is unavailable for installed languages.'
}

function Recognize-Bitmap($bmp) {
  $work = $bmp
  $converted = $false
  try {
    if ($work.BitmapPixelFormat -ne [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8) {
      $work = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($bmp, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8)
      $converted = $true
    }
    $res = Await-Op ($engine.RecognizeAsync($work)) ([Windows.Media.Ocr.OcrResult])
    if (-not $res -or -not $res.Lines) { return '' }
    $lines = @($res.Lines | ForEach-Object { $_.Text })
    return ($lines -join [Environment]::NewLine)
  } finally {
    if ($converted -and $work) {
      try { $work.Dispose() } catch {}
    }
  }
}

$abs = (Resolve-Path -LiteralPath $targetPath).Path
$ext = [System.IO.Path]::GetExtension($abs).ToLowerInvariant()
$sf = Await-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($abs)) ([Windows.Storage.StorageFile])
$pages = New-Object System.Collections.ArrayList

if ($ext -eq '.pdf') {
  $pdf = Await-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($sf)) ([Windows.Data.Pdf.PdfDocument])
  $count = [Math]::Min([int]$pdf.PageCount, $maxPages)
  for ($i = 0; $i -lt $count; $i++) {
    $page = $pdf.GetPage([uint32]$i)
    $mem = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    $bmp = $null
    try {
      $opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
      $targetW = [uint32][Math]::Min(2800, [Math]::Max(1600, [int]($page.Size.Width * 2)))
      $opts.DestinationWidth = $targetW
      Await-Action ($page.RenderToStreamAsync($mem, $opts))
      $mem.Seek(0)
      $dec = Await-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($mem)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $bmp = Await-Op ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $txt = Recognize-Bitmap $bmp
      [void]$pages.Add(@{ locator = "Page $($i + 1) (OCR)"; text = $txt })
    } finally {
      if ($bmp) { try { $bmp.Dispose() } catch {} }
      if ($mem) { try { $mem.Dispose() } catch {} }
      if ($page) { try { $page.Dispose() } catch {} }
    }
  }
} else {
  $stream = Await-Op ($sf.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $bmp = $null
  try {
    $dec = Await-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Await-Op ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $txt = Recognize-Bitmap $bmp
    [void]$pages.Add(@{ locator = 'OCR 文本'; text = $txt })
  } finally {
    if ($bmp) { try { $bmp.Dispose() } catch {} }
    if ($stream) { try { $stream.Dispose() } catch {} }
  }
}

$payload = @{
  engine = $engine.RecognizerLanguage.LanguageTag
  pages = @($pages)
} | ConvertTo-Json -Compress -Depth 5
Write-Output ("MYVIBE_OCR_JSON:" + $payload)
`.replaceAll("__BT__", String.fromCharCode(96));

const ENCODED_WINRT_OCR_CMD = Buffer.from(WINRT_OCR_POWERSHELL_SCRIPT, "utf16le").toString("base64");

export async function runLocalOcrOnFile(
  filePath: string,
  { maxPdfPages = 15, timeoutMs = 45_000 }: { maxPdfPages?: number; timeoutMs?: number } = {}
): Promise<LocalOcrResult> {
  if (!isLocalOcrSupported()) {
    return { supported: false, engine: "unsupported", pages: [], fullText: "" };
  }

  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    throw new Error(`OCR source file not found: "${absPath}"`);
  }

  const ext = path.extname(absPath).toLowerCase();
  if (!isLocalOcrTargetExt(ext)) {
    throw new Error(`Unsupported file extension for offline OCR: "${ext}"`);
  }

  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", ENCODED_WINRT_OCR_CMD],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        env: {
          ...process.env,
          MYVIBE_OCR_TARGET: absPath,
          MYVIBE_OCR_MAX_PAGES: String(Math.max(1, maxPdfPages))
        }
      }
    );

    const jsonLine = String(stdout || "")
      .split(/\r?\n/)
      .find((line) => line.startsWith("MYVIBE_OCR_JSON:"));
    if (!jsonLine) {
      return { supported: true, engine: "winrt-ocr", pages: [], fullText: "" };
    }

    const parsed = JSON.parse(jsonLine.slice("MYVIBE_OCR_JSON:".length)) as {
      engine?: string;
      pages?: Array<{ locator?: string; text?: string }>;
    };

    const rawPages = Array.isArray(parsed.pages) ? parsed.pages : [];
    const pages: LocalOcrPage[] = rawPages
      .map((p) => ({
        locator: String(p.locator || "OCR 文本"),
        text: normalizeOcrCjkSpacing(String(p.text || ""))
      }))
      .filter((p) => p.text.length > 0);

    const fullText = pages
      .map((p) => (pages.length > 1 ? `[${p.locator}]\n${p.text}` : p.text))
      .join("\n\n")
      .trim();

    return {
      supported: true,
      engine: String(parsed.engine || "winrt-ocr"),
      pages,
      fullText
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`离线 OCR 识别失败：${msg}`);
  }
}
