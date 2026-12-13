// MyVibe zero-flicker JScript launcher for Windows Script Host (wscript.exe //nologo //E:JScript).
// Spawns node.exe directly on scripts/launch-desktop.mjs without opening a cmd console window.
(function () {
  var fso = new ActiveXObject("Scripting.FileSystemObject");
  var shell = new ActiveXObject("WScript.Shell");

  var scriptDir = fso.GetParentFolderName(WScript.ScriptFullName);
  var repoRoot = fso.GetParentFolderName(scriptDir);
  var desktopDir = fso.BuildPath(repoRoot, "apps\\desktop");
  var launcherMjs = fso.BuildPath(scriptDir, "launch-desktop.mjs");

  if (!fso.FileExists(launcherMjs)) {
    shell.Popup("Launcher script not found:\n" + launcherMjs, 0, "MyVibe Launcher Error", 16);
    WScript.Quit(1);
  }

  function resolveNodeExe() {
    var env = shell.Environment("PROCESS");
    var userEnv = shell.Environment("USER");
    var sysEnv = shell.Environment("SYSTEM");
    var candidates = [];

    function addBase(dir) {
      if (dir && dir.length > 0) {
        candidates.push(fso.BuildPath(dir, "node.exe"));
      }
    }

    addBase(env("NVM_SYMLINK") || userEnv("NVM_SYMLINK") || sysEnv("NVM_SYMLINK"));
    candidates.push("C:\\Program Files\\nodejs\\node.exe");
    addBase(env("ProgramFiles") ? fso.BuildPath(env("ProgramFiles"), "nodejs") : "");
    var nvmHome = env("NVM_HOME") || userEnv("NVM_HOME") || sysEnv("NVM_HOME");
    if (nvmHome) addBase(fso.BuildPath(nvmHome, "v22.20.0"));

    for (var i = 0; i < candidates.length; i++) {
      if (fso.FileExists(candidates[i])) return candidates[i];
    }
    return "node.exe";
  }

  var nodeExe = resolveNodeExe();
  shell.CurrentDirectory = desktopDir;
  var dryRun = false;
  var extraArgs = [];
  for (var a = 0; a < WScript.Arguments.Length; a++) {
    var arg = WScript.Arguments(a);
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--quick-note") extraArgs.push("--quick-note");
  }
  var cmd = "\"" + nodeExe + "\" \"" + launcherMjs + "\"" + (extraArgs.length ? " " + extraArgs.join(" ") : "");
  if (dryRun) {
    WScript.Echo("DRY_CMD=" + cmd);
    WScript.Quit(0);
  }

  shell.Run(cmd, 0, false);
})();
