/**
 * PDF 页面轻量栅格化渲染器（Windows 原生 WinRT Windows.Data.Pdf）：
 * - 仅将扫描件或富排版 PDF 页面渲染为 PNG DataURL，供多模态视觉大模型直接识图理解
 * - 不做任何本地文本识别，全部图文/公式/图表语义理解交由统一大模型网关完成
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const WINRT_PDF_RASTER_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$targetPath = $env:MYVIBE_PDF_TARGET
if (-not $targetPath -or -not (Test-Path -LiteralPath $targetPath)) {
  throw 'PDF target file does not exist.'
}
$maxPages = 4
if ($env:MYVIBE_PDF_MAX_PAGES) {
  [void][int]::TryParse($env:MYVIBE_PDF_MAX_PAGES, [ref]$maxPages)
}
if ($maxPages -lt 1) { $maxPages = 4 }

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
[Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null

$abs = (Resolve-Path -LiteralPath $targetPath).Path
$sf = Await-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($abs)) ([Windows.Storage.StorageFile])
$pdf = Await-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($sf)) ([Windows.Data.Pdf.PdfDocument])
$count = [Math]::Min([int]$pdf.PageCount, $maxPages)
$images = New-Object System.Collections.ArrayList

for ($i = 0; $i -lt $count; $i++) {
  $page = $pdf.GetPage([uint32]$i)
  $mem = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  try {
    $opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
    $opts.DestinationWidth = [uint32][Math]::Min(1800, [Math]::Max(1200, [int]($page.Size.Width * 1.5)))
    Await-Action ($page.RenderToStreamAsync($mem, $opts))
    $size = [uint32]$mem.Size
    $mem.Seek(0)
    $reader = New-Object Windows.Storage.Streams.DataReader($mem.GetInputStreamAt(0))
    [void](Await-Op ($reader.LoadAsync($size)) ([uint32]))
    $bytes = New-Object byte[] $size
    $reader.ReadBytes($bytes)
    $b64 = [Convert]::ToBase64String($bytes)
    [void]$images.Add(("data:image/png;base64," + $b64))
  } finally {
    if ($mem) { try { $mem.Dispose() } catch {} }
    if ($page) { try { $page.Dispose() } catch {} }
  }
}

Write-Output ("MYVIBE_PDF_PAGES:" + (@{ pages = @($images) } | ConvertTo-Json -Compress -Depth 4))
`.replaceAll("__BT__", String.fromCharCode(96));

const ENCODED_PDF_RASTER_CMD = Buffer.from(WINRT_PDF_RASTER_SCRIPT, "utf16le").toString("base64");

/** 将 PDF 前几页栅格化为 PNG DataURL 列表；非 Windows 环境返回空数组由调用方回退 */
export async function renderPdfPagesAsPngDataUrls(
  pdfPath: string,
  { maxPages = 4, timeoutMs = 30_000 }: { maxPages?: number; timeoutMs?: number } = {}
): Promise<string[]> {
  if (process.platform !== "win32") return [];
  const abs = path.resolve(pdfPath);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return [];

  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", ENCODED_PDF_RASTER_CMD],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 24 * 1024 * 1024,
        env: {
          ...process.env,
          MYVIBE_PDF_TARGET: abs,
          MYVIBE_PDF_MAX_PAGES: String(Math.max(1, maxPages))
        }
      }
    );

    const line = String(stdout || "")
      .split(/\r?\n/)
      .find((l) => l.startsWith("MYVIBE_PDF_PAGES:"));
    if (!line) return [];

    const parsed = JSON.parse(line.slice("MYVIBE_PDF_PAGES:".length)) as { pages?: unknown[] };
    return Array.isArray(parsed.pages)
      ? parsed.pages.filter((p): p is string => typeof p === "string" && p.startsWith("data:image/"))
      : [];
  } catch {
    return [];
  }
}
