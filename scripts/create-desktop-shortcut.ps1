<#
.SYNOPSIS
生成 拾叶 · MyVibe 多分辨率应用程序图标并在当前用户桌面创建一键启动快捷方式。
#>
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

if (-not ('Win32ShellNotify' -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win32ShellNotify {
  [DllImport("shell32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$desktopDir = Join-Path $repoRoot 'apps\desktop'
$resourcesDir = Join-Path $desktopDir 'resources'
$icoPath = Join-Path $resourcesDir 'myvibe.ico'
# 采用独立文件名绕过 Windows Explorer 按 (IconLocation, index) 键缓存旧图标的问题
$leafIcoPath = Join-Path $resourcesDir 'myvibe-leaf.ico'
$pngPath = Join-Path $resourcesDir 'myvibe.png'
$electronExe = Join-Path $desktopDir 'node_modules\electron\dist\electron.exe'

New-Item -ItemType Directory -Force -Path $resourcesDir | Out-Null

function New-RoundedRectPath {
  param([float]$X, [float]$Y, [float]$W, [float]$H, [float]$R)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $R * 2
  $path.AddArc($X, $Y, $d, $d, 180, 90)
  $path.AddArc($X + $W - $d, $Y, $d, $d, 270, 90)
  $path.AddArc($X + $W - $d, $Y + $H - $d, $d, $d, 0, 90)
  $path.AddArc($X, $Y + $H - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function New-MasterIconBitmap {
  # 4 倍超采样（1024px 画布 -> 256~16px 双三次降采样），保证圆角与叶脉贝塞尔曲线平滑锐利
  $masterSize = 1024
  $scale = 4.0
  $bmp = New-Object System.Drawing.Bitmap($masterSize, $masterSize, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $s = { param([float]$v) [float]($v * $scale) }

    # 1. Squircle background (#181F2B -> #0E131B) + subtle slate border (#3A4350)
    $bgPath = New-RoundedRectPath -X (& $s 4) -Y (& $s 4) -W (& $s 248) -H (& $s 248) -R (& $s 66)
    $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
      (New-Object System.Drawing.PointF(0, 0)),
      (New-Object System.Drawing.PointF($masterSize, $masterSize)),
      [System.Drawing.ColorTranslator]::FromHtml('#181F2B'),
      [System.Drawing.ColorTranslator]::FromHtml('#0E131B')
    )
    $g.FillPath($bgBrush, $bgPath)
    $bgPen = New-Object System.Drawing.Pen([System.Drawing.ColorTranslator]::FromHtml('#3A4350'), (& $s 3.2))
    $g.DrawPath($bgPen, $bgPath)

    # 2. Pure white geometric leaf silhouette
    $leafPen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, (& $s 16.5))
    $leafPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $leafPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $leafPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

    $leafPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $leafPath.AddBezier((& $s 66), (& $s 190), (& $s 66), (& $s 108), (& $s 118), (& $s 62), (& $s 191), (& $s 61))
    $leafPath.AddBezier((& $s 191), (& $s 61), (& $s 191), (& $s 138), (& $s 142), (& $s 189), (& $s 66), (& $s 190))
    $leafPath.CloseFigure()
    $g.DrawPath($leafPen, $leafPath)

    # 3. Smooth inner curved midrib vein
    $veinPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $veinPath.AddBezier((& $s 70), (& $s 186), (& $s 106), (& $s 146), (& $s 140), (& $s 118), (& $s 180), (& $s 94))
    $g.DrawPath($leafPen, $veinPath)

    # 4. Jade-teal bottom-right accent dot (#2DD4BF -> #14B8A6)
    $dotX = & $s (181 - 18)
    $dotY = & $s (182 - 18)
    $dotD = & $s 36
    $dotBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
      (New-Object System.Drawing.PointF((& $s 163), (& $s 164))),
      (New-Object System.Drawing.PointF((& $s 199), (& $s 200))),
      [System.Drawing.ColorTranslator]::FromHtml('#2DD4BF'),
      [System.Drawing.ColorTranslator]::FromHtml('#14B8A6')
    )
    $g.FillEllipse($dotBrush, $dotX, $dotY, $dotD, $dotD)

    $bgBrush.Dispose()
    $bgPen.Dispose()
    $bgPath.Dispose()
    $leafPen.Dispose()
    $leafPath.Dispose()
    $veinPath.Dispose()
    $dotBrush.Dispose()
  } finally {
    $g.Dispose()
  }
  return $bmp
}

function Resize-PngBytes {
  param([System.Drawing.Bitmap]$MasterBmp, [int]$Size)
  $target = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($target)
  try {
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($MasterBmp, (New-Object System.Drawing.Rectangle(0, 0, $Size, $Size)))
    $ms = New-Object System.IO.MemoryStream
    $target.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    return $ms.ToArray()
  } finally {
    $g.Dispose()
    $target.Dispose()
  }
}

$master = New-MasterIconBitmap
try {
  $sizes = @(256, 128, 64, 48, 32, 16)
  $frames = @()
  foreach ($sz in $sizes) {
    $bytes = Resize-PngBytes -MasterBmp $master -Size $sz
    $frames += ,@($sz, $bytes)
    if ($sz -eq 256) {
      [System.IO.File]::WriteAllBytes($pngPath, $bytes)
    }
  }
} finally {
  $master.Dispose()
}

# 写入包含 6 档 PNG 帧的标准 Windows 多分辨率 .ico 容器
$icoStream = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($icoStream)
$bw.Write([uint16]0)
$bw.Write([uint16]1)
$bw.Write([uint16]$frames.Count)

$offset = 6 + (16 * $frames.Count)
foreach ($frame in $frames) {
  $sz = [int]$frame[0]
  $data = [byte[]]$frame[1]
  $dim = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
  $bw.Write($dim)
  $bw.Write($dim)
  $bw.Write([byte]0)
  $bw.Write([byte]0)
  $bw.Write([uint16]1)
  $bw.Write([uint16]32)
  $bw.Write([uint32]$data.Length)
  $bw.Write([uint32]$offset)
  $offset += $data.Length
}
foreach ($frame in $frames) {
  $bw.Write([byte[]]$frame[1])
}
$bw.Flush()
$icoBytes = $icoStream.ToArray()
[System.IO.File]::WriteAllBytes($icoPath, $icoBytes)
[System.IO.File]::WriteAllBytes($leafIcoPath, $icoBytes)
$bw.Dispose()
$icoStream.Dispose()

if (-not (Test-Path $electronExe)) {
  throw "Electron executable not found at: $electronExe. Run pnpm rebuild electron first."
}

$userDesktop = [Environment]::GetFolderPath('Desktop')
$shortcutName = "$([char]0x62FE)$([char]0x53F6) $([char]0x00B7) MyVibe.lnk"
$shortcutPath = Join-Path $userDesktop $shortcutName

# 先删除旧 .lnk 再新建，配合 myvibe-leaf.ico 与 ie4uinit/SHChangeNotify 强制让桌面立即重绘新图标
if (Test-Path $shortcutPath) {
  Remove-Item -Force $shortcutPath
}

$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut($shortcutPath)
$sc.TargetPath = $electronExe
$sc.Arguments = "`"$desktopDir`""
$sc.WorkingDirectory = $desktopDir
$sc.IconLocation = "$leafIcoPath,0"
$sc.Description = "MyVibe Dual-Core Local Workbench"
$sc.Save()

$ie4uinit = Join-Path $env:SystemRoot 'System32\ie4uinit.exe'
if (Test-Path $ie4uinit) {
  & $ie4uinit -show | Out-Null
}
# 调用 Shell32 主动刷新桌面与资源管理器图标缓存
[Win32ShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Host "ICON_PNG: $pngPath ($((Get-Item $pngPath).Length) bytes)"
Write-Host "ICON_ICO: $icoPath ($((Get-Item $icoPath).Length) bytes)"
Write-Host "ICON_LEAF_ICO: $leafIcoPath ($((Get-Item $leafIcoPath).Length) bytes)"
Write-Host "SHORTCUT: $shortcutPath ($((Get-Item $shortcutPath).Length) bytes)"
