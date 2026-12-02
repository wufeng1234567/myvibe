' 拾叶 · MyVibe 无黑框热更新启动器：
' 以隐藏控制台方式启动 electron-vite dev --watch，实现渲染层 Vue/CSS 秒级热更新（HMR）与主进程改动自动重载。
Option Explicit

Dim fso, shell, scriptDir, repoRoot, desktopDir, viteCli, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoRoot = fso.GetParentFolderName(scriptDir)
desktopDir = fso.BuildPath(repoRoot, "apps\desktop")
viteCli = fso.BuildPath(desktopDir, "node_modules\electron-vite\bin\electron-vite.js")

shell.CurrentDirectory = desktopDir
cmd = "cmd /c node """ & viteCli & """ dev --watch"
shell.Run cmd, 0, False
