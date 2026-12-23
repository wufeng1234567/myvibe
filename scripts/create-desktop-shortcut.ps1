<#
.SYNOPSIS
为 拾叶 · MyVibe 创建桌面一键启动快捷方式（静默热更新模式 + 统一暗藏青白叶图标）。
#>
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
# 独立图标文件名（与 Folio 完全同源同款），绕过 Windows 资源管理器旧缓存
$folioIcoPath = Join-Path $resourcesDir 'myvibe-folio.ico'
$localIconDir = Join-Path $env:LOCALAPPDATA 'MyVibe'
$localIcoPath = Join-Path $localIconDir 'myvibe-folio.ico'
$launcherJs = Join-Path $PSScriptRoot 'launch-desktop-dev.js'
$wscriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'

if (-not (Test-Path $folioIcoPath)) {
  throw "Desktop icon not found: $folioIcoPath"
}
if (-not (Test-Path $launcherJs)) {
  throw "Hot-reload launcher not found: $launcherJs"
}

if (-not (Test-Path $localIconDir)) {
  New-Item -ItemType Directory -Path $localIconDir -Force | Out-Null
}
Copy-Item -Path $folioIcoPath -Destination $localIcoPath -Force

$userDesktop = [Environment]::GetFolderPath('Desktop')
$shortcutName = "$([char]0x62FE)$([char]0x53F6) $([char]0x00B7) MyVibe.lnk"
$shortcutPath = Join-Path $userDesktop $shortcutName

# 原地更新快捷方式，保留桌面图标原有排布位置后再通知 Explorer 刷新图标缓存
$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut($shortcutPath)
$sc.TargetPath = $wscriptExe
$sc.Arguments = "//nologo //E:JScript `"$launcherJs`""
$sc.WorkingDirectory = $desktopDir
$sc.IconLocation = "$localIcoPath,0"
$sc.Description = "$([char]0x62FE)$([char]0x53F6) $([char]0x00B7) MyVibe $([char]0x672C)$([char]0x5730)$([char]0x53CC)$([char]0x6838)$([char]0x5DE5)$([char]0x4F5C)$([char]0x53F0)$([char]0xFF08)$([char]0x70ED)$([char]0x66F4)$([char]0x65B0)$([char]0xFF09)"
$sc.Save()

[Win32ShellNotify]::SHChangeNotify(0x00002000, 0x0005, $shortcutPath, [IntPtr]::Zero)
[Win32ShellNotify]::SHChangeNotify(0x00002000, 0x0005, $localIcoPath, [IntPtr]::Zero)
$ie4uinit = Join-Path $env:SystemRoot 'System32\ie4uinit.exe'
if (Test-Path $ie4uinit) {
  & $ie4uinit -show | Out-Null
}
[Win32ShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Host "ICON_FOLIO_ICO: $folioIcoPath ($((Get-Item $folioIcoPath).Length) bytes)"
Write-Host "ICON_LOCAL_ICO: $localIcoPath ($((Get-Item $localIcoPath).Length) bytes)"
Write-Host "LAUNCHER_JS: $launcherJs ($((Get-Item $launcherJs).Length) bytes)"
Write-Host "SHORTCUT: $shortcutPath ($((Get-Item $shortcutPath).Length) bytes)"
