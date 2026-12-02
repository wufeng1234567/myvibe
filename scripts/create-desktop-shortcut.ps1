$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$desktopDir = Join-Path $repoRoot 'apps\desktop'
$resourcesDir = Join-Path $desktopDir 'resources'
$icoPath = Join-Path $resourcesDir 'myvibe.ico'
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

function Render-MyVibeIconPngBytes {
  param([int]$Size)

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = [Math]::Max(1, [int][Math]::Round($Size * 0.04))
    $rectSize = $Size - ($pad * 2)
    $radius = [float]([Math]::Max(3.0, $Size * 0.22))
    $bgPath = New-RoundedRectPath -X $pad -Y $pad -W $rectSize -H $rectSize -R $radius

    $gradBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
      (New-Object System.Drawing.PointF(0, 0)),
      (New-Object System.Drawing.PointF($Size, $Size)),
      [System.Drawing.ColorTranslator]::FromHtml('#14B8A6'),
      [System.Drawing.ColorTranslator]::FromHtml('#0F766E')
    )
    $g.FillPath($gradBrush, $bgPath)

    $borderWidth = [float]([Math]::Max(1.0, $Size * 0.025))
    $borderPen = New-Object System.Drawing.Pen([System.Drawing.ColorTranslator]::FromHtml('#0D5C56'), $borderWidth)
    $g.DrawPath($borderPen, $bgPath)

    $fontSize = [float]([Math]::Max(9.0, $Size * 0.54))
    $font = New-Object System.Drawing.Font('Microsoft YaHei UI', $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $textBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center

    $layoutRect = New-Object System.Drawing.RectangleF(0, ($Size * 0.02), $Size, $Size)
    $g.DrawString([char]0x53F6, $font, $textBrush, $layoutRect, $sf)

    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    return $ms.ToArray()
  } finally {
    $g.Dispose()
    $bmp.Dispose()
  }
}

$sizes = @(256, 64, 48, 32, 16)
$frames = @()
foreach ($s in $sizes) {
  $bytes = Render-MyVibeIconPngBytes -Size $s
  $frames += ,@($s, $bytes)
  if ($s -eq 256) {
    [System.IO.File]::WriteAllBytes($pngPath, $bytes)
  }
}

# Build multi-resolution .ico with PNG-encoded frames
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
[System.IO.File]::WriteAllBytes($icoPath, $icoStream.ToArray())
$bw.Dispose()
$icoStream.Dispose()

if (-not (Test-Path $electronExe)) {
  throw "Electron executable not found at: $electronExe. Run pnpm rebuild electron first."
}

$userDesktop = [Environment]::GetFolderPath('Desktop')
$shortcutName = "$([char]0x62FE)$([char]0x53F6) $([char]0x00B7) MyVibe.lnk"
$shortcutPath = Join-Path $userDesktop $shortcutName

$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut($shortcutPath)
$sc.TargetPath = $electronExe
$sc.Arguments = "`"$desktopDir`""
$sc.WorkingDirectory = $desktopDir
$sc.IconLocation = "$icoPath,0"
$sc.Description = "MyVibe Dual-Core Local Workbench"
$sc.Save()

Write-Host "ICON_PNG: $pngPath ($( (Get-Item $pngPath).Length ) bytes)"
Write-Host "ICON_ICO: $icoPath ($( (Get-Item $icoPath).Length ) bytes)"
Write-Host "SHORTCUT: $shortcutPath ($( (Get-Item $shortcutPath).Length ) bytes)"
