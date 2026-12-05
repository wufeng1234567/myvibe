' Legacy VBScript wrapper kept for backwards compatibility; delegates directly to Node launch-desktop.mjs.
Option Explicit

Dim fso, shell, scriptDir, repoRoot, desktopDir, launcherMjs, nodeExe, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoRoot = fso.GetParentFolderName(scriptDir)
desktopDir = fso.BuildPath(repoRoot, "apps\desktop")
launcherMjs = fso.BuildPath(scriptDir, "launch-desktop.mjs")

nodeExe = "C:\Program Files\nodejs\node.exe"
If Not fso.FileExists(nodeExe) Then
  nodeExe = "node.exe"
End If

shell.CurrentDirectory = desktopDir
cmd = """" & nodeExe & """ """ & launcherMjs & """"
shell.Run cmd, 0, False
