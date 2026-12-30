<#
.SYNOPSIS
为 拾叶 · MyVibe 创建桌面一键启动快捷方式（支持正式免安装版 MyVibe.exe 与开发热更新双入口）。
#>
param(
  [ValidateSet('auto', 'exe', 'dev', 'both')]
  [string]$Mode = 'auto',
  [string]$TargetDir = ''
)
$ErrorActionPreference = 'Stop'

if (-not ('Win32ShellNotify' -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win32ShellNotify {
  [DllImport("shell32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern void SHChangeNotify(int wEventId, int uFlags, string dwItem1, IntPtr dwItem2);
}
"@
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$desktopDir = Join-Path $repoRoot 'apps\desktop'
$resourcesDir = Join-Path $desktopDir 'resources'
$unpackedDir = Join-Path $desktopDir 'release\win-unpacked'
$packagedExe = Join-Path $unpackedDir 'MyVibe.exe'
# 独立图标文件名（与 Folio 完全同源同款），绕过 Windows 资源管理器旧缓存
$folioIcoPath = Join-Path $resourcesDir 'myvibe-folio.ico'
$localIconDir = Join-Path $env:LOCALAPPDATA 'MyVibe'
$localIcoPath = Join-Path $localIconDir 'myvibe-folio.ico'
$launcherJs = Join-Path $PSScriptRoot 'launch-desktop-dev.js'
$wscriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'

if (-not (Test-Path $folioIcoPath)) {
  throw "Desktop icon not found: $folioIcoPath"
}
if (-not (Test-Path $localIconDir)) {
  New-Item -ItemType Directory -Path $localIconDir -Force | Out-Null
}
Copy-Item -Path $folioIcoPath -Destination $localIcoPath -Force

$resolvedMode = $Mode
if ($resolvedMode -eq 'auto') {
  $resolvedMode = if (Test-Path $packagedExe) { 'exe' } else { 'dev' }
}

$outDir = if ($TargetDir) { $TargetDir } else { [Environment]::GetFolderPath('Desktop') }
if (-not (Test-Path $outDir)) {
  New-Item -ItemType Directory -Path $outDir -Force | Out-Null
}

$baseTitle = "$([char]0x62FE)$([char]0x53F6) $([char]0x00B7) MyVibe"
$mainShortcut = Join-Path $outDir "$baseTitle.lnk"
$devShortcut = Join-Path $outDir "$baseTitle ($([char]0x70ED)$([char]0x66F4)$([char]0x65B0)).lnk"
$wsh = New-Object -ComObject WScript.Shell
$updatedPaths = @()

function Write-ExeShortcut([string]$lnkPath) {
  if (-not (Test-Path $packagedExe)) {
    throw "Packaged exe not found: $packagedExe (run 'node apps/desktop/scripts/pack-win.mjs --dir' first)"
  }
  $sc = $wsh.CreateShortcut($lnkPath)
  $sc.TargetPath = $packagedExe
  $sc.Arguments = ""
  $sc.WorkingDirectory = $unpackedDir
  $sc.IconLocation = "$localIcoPath,0"
  $sc.Description = "$baseTitle"
  $sc.Save()
  return $lnkPath
}

function Write-DevShortcut([string]$lnkPath) {
  if (-not (Test-Path $launcherJs)) {
    throw "Hot-reload launcher not found: $launcherJs"
  }
  $sc = $wsh.CreateShortcut($lnkPath)
  $sc.TargetPath = $wscriptExe
  $sc.Arguments = "//nologo //E:JScript `"$launcherJs`""
  $sc.WorkingDirectory = $desktopDir
  $sc.IconLocation = "$localIcoPath,0"
  $sc.Description = "$baseTitle ($([char]0x70ED)$([char]0x66F4)$([char]0x65B0))"
  $sc.Save()
  return $lnkPath
}

if ($resolvedMode -eq 'exe') {
  $updatedPaths += (Write-ExeShortcut $mainShortcut)
} elseif ($resolvedMode -eq 'dev') {
  $updatedPaths += (Write-DevShortcut $mainShortcut)
} else {
  $updatedPaths += (Write-ExeShortcut $mainShortcut)
  $updatedPaths += (Write-DevShortcut $devShortcut)
}

foreach ($p in $updatedPaths) {
  [Win32ShellNotify]::SHChangeNotify(0x00002000, 0x0005, $p, [IntPtr]::Zero)
}
[Win32ShellNotify]::SHChangeNotify(0x00002000, 0x0005, $localIcoPath, [IntPtr]::Zero)
$ie4uinit = Join-Path $env:SystemRoot 'System32\ie4uinit.exe'
if (Test-Path $ie4uinit) {
  & $ie4uinit -show | Out-Null
}
[Win32ShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Host "MODE: $resolvedMode"
foreach ($p in $updatedPaths) {
  Write-Host "SHORTCUT: $p ($((Get-Item $p).Length) bytes)"
}
