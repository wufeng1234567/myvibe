/**
 * 拾叶 · MyVibe 无黑框热更新桌面启动守护器：
 * - 隐藏控制台静默拉起 `electron-vite dev --watch`，将全部输出落盘至 `<MYVIBE_HOME>/desktop-launcher.log`
 * - 自动清理继承的 `ELECTRON_RUN_AS_NODE`，防止 Electron 误以纯 Node 模式运行
 * - 若 dev 模式意外早退且存在预构建产物（`out/main/index.js` + `out/renderer/index.html`），自动无缝降级直启 Electron
 * - 若两种模式均失败，则弹出原生 Windows 错误提示并指引日志路径，绝不静默“点完没反应”
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const desktopDir = path.join(repoRoot, "apps", "desktop");
const viteCli = path.join(desktopDir, "node_modules", "electron-vite", "bin", "electron-vite.js");
const electronExe = path.join(desktopDir, "node_modules", "electron", "dist", "electron.exe");
const prebuiltMain = path.join(desktopDir, "out", "main", "index.js");
const prebuiltRenderer = path.join(desktopDir, "out", "renderer", "index.html");
const myvibeHome = path.resolve(
  process.env.MYVIBE_HOME || process.env.BRICKS_ROOT || path.resolve(repoRoot, "..", "myvibe-data")
);
const logPath = path.join(myvibeHome, "desktop-launcher.log");

const MAX_LOG_BYTES = 256 * 1024;
const KEEP_LOG_BYTES = 64 * 1024;
const DEV_EARLY_EXIT_MS = 12_000;
const FALLBACK_EARLY_EXIT_MS = 8_000;
const ELECTRON_STARTED_RE = /starting electron app/i;
const STARTUP_CRASH_RE =
  /(?:cannot find module|syntaxerror|referenceerror|typeerror|err_module_not_found|failed to load|eaddrinuse|smoke_load_fail|uncaughtexception|fatal error)/i;

function trimLogIfOversized() {
  try {
    if (!fs.existsSync(logPath)) return;
    const st = fs.statSync(logPath);
    if (st.size <= MAX_LOG_BYTES) return;
    const buf = fs.readFileSync(logPath);
    fs.writeFileSync(logPath, buf.subarray(buf.length - KEEP_LOG_BYTES));
  } catch {
    // 日志裁剪异常不阻断启动
  }
}

function appendLog(line) {
  try {
    fs.mkdirSync(myvibeHome, { recursive: true });
    fs.appendFileSync(logPath, line.endsWith("\n") ? line : `${line}\n`, "utf8");
  } catch {
    // 日志写入异常静默兜底
  }
}

function buildCleanEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function toJScriptAsciiString(str) {
  return JSON.stringify(String(str)).replace(/[^\x20-\x7E]/g, (ch) => {
    return `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
}

function showWindowsFailurePopup(message) {
  if (process.platform !== "win32" || process.env.MYVIBE_LAUNCHER_NO_DIALOG === "1") return;
  const popupPath = path.join(os.tmpdir(), `myvibe-launch-err-${process.pid}.js`);
  const script = [
    'var shell = new ActiveXObject("WScript.Shell");',
    `shell.Popup(${toJScriptAsciiString(message)}, 0, ${toJScriptAsciiString("拾叶 · MyVibe 启动失败")}, 16);`
  ].join("\n");
  try {
    fs.writeFileSync(popupPath, script, "utf8");
    execFileSync("wscript.exe", ["//nologo", "//E:JScript", popupPath], {
      windowsHide: false,
      timeout: 60_000
    });
  } catch {
    // 弹窗失败时不抛出二次异常
  } finally {
    try {
      fs.rmSync(popupPath, { force: true });
    } catch {
      // 忽略清理异常
    }
  }
}

function hasPrebuiltArtifacts() {
  return fs.existsSync(electronExe) && fs.existsSync(prebuiltMain) && fs.existsSync(prebuiltRenderer);
}

if (process.argv.includes("--dry-run")) {
  console.log(
    JSON.stringify(
      {
        ok: true,
        nodeExe: process.execPath,
        repoRoot,
        desktopDir,
        viteCliExists: fs.existsSync(viteCli),
        electronExeExists: fs.existsSync(electronExe),
        prebuiltReady: hasPrebuiltArtifacts(),
        logPath
      },
      null,
      2
    )
  );
  process.exit(0);
}

trimLogIfOversized();
appendLog(
  `\n=== [${new Date().toISOString()}] Launch MyVibe Desktop (node=${process.execPath}, pid=${process.pid}) ===`
);

const cleanEnv = buildCleanEnv();
const isQuickNoteLaunch = process.argv.includes("--quick-note");

function launchPrebuiltFallback(reason) {
  if (!hasPrebuiltArtifacts()) {
    const msg = `热更新启动失败（${reason}），且未检测到预构建产物。\n\n请查看日志：${logPath}`;
    appendLog(`[error] ${msg}`);
    showWindowsFailurePopup(msg);
    process.exit(1);
  }

  appendLog(`[fallback] ${reason} -> launching prebuilt Electron (${electronExe})`);
  const startedAt = Date.now();
  let outputTail = "";
  const appendTail = (chunk) => {
    appendLog(chunk);
    outputTail = (outputTail + chunk).slice(-1500);
  };

  const electronArgs = isQuickNoteLaunch ? [".", "--quick-note"] : ["."];
  const child = spawn(electronExe, electronArgs, {
    cwd: desktopDir,
    env: cleanEnv,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"]
  });

  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", appendTail);
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", appendTail);

  child.on("error", (err) => {
    const msg = `直接启动 Electron 失败：${err.message}\n\n日志位置：${logPath}`;
    appendLog(`[error] ${msg}`);
    showWindowsFailurePopup(msg);
    process.exit(1);
  });

  child.on("close", (code) => {
    const elapsedMs = Date.now() - startedAt;
    appendLog(`[fallback] Electron exited (code=${String(code)}, elapsed=${elapsedMs}ms)`);
    if (code !== 0 && code !== null && elapsedMs < FALLBACK_EARLY_EXIT_MS) {
      const hex = `0x${(code >>> 0).toString(16).toUpperCase()}`;
      const tailHint = outputTail.trim() ? `\n\n最近输出：\n${outputTail.trim().slice(-400)}` : "";
      showWindowsFailurePopup(
        `桌面端未能正常启动（退出码 ${code} / ${hex}）。${tailHint}\n\n详细日志：${logPath}`
      );
      process.exit(1);
    }
    process.exit(code ?? 0);
  });
}

function launchHotReloadDev() {
  if (isQuickNoteLaunch && hasPrebuiltArtifacts()) {
    launchPrebuiltFallback("quick-note fast path");
    return;
  }
  if (!fs.existsSync(viteCli)) {
    launchPrebuiltFallback(`electron-vite CLI not found at ${viteCli}`);
    return;
  }

  const startedAt = Date.now();
  let electronStarted = false;
  let outputTail = "";
  const appendTail = (chunk) => {
    appendLog(chunk);
    outputTail = (outputTail + chunk).slice(-1500);
    if (!electronStarted && ELECTRON_STARTED_RE.test(outputTail)) {
      electronStarted = true;
    }
  };

  appendLog(`[dev] spawning electron-vite dev --watch (${viteCli})`);
  const devArgs = ["--no-warnings=ExperimentalWarning", viteCli, "dev", "--watch"];
  if (isQuickNoteLaunch) devArgs.push("--", "--quick-note");
  const child = spawn(process.execPath, devArgs, {
    cwd: desktopDir,
    env: cleanEnv,
    shell: false,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"]
  });

  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", appendTail);
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", appendTail);

  child.on("error", (err) => {
    launchPrebuiltFallback(`electron-vite spawn error: ${err.message}`);
  });

  child.on("close", (code, signal) => {
    const elapsedMs = Date.now() - startedAt;
    appendLog(
      `[dev] electron-vite exited (code=${String(code)}, signal=${String(signal)}, elapsed=${elapsedMs}ms, electronStarted=${electronStarted})`
    );
    if (code === 0) {
      process.exit(0);
    }

    const hasExplicitStartupCrash = STARTUP_CRASH_RE.test(outputTail);
    const isNativeCrashCode = typeof code === "number" && (code > 1 || code < 0);
    // 正常运行超过启动窗口后退出（Windows 托盘退出/热重载终止常映射为 code=1），静默结束绝不误弹“启动失败”
    if (elapsedMs >= DEV_EARLY_EXIT_MS && (electronStarted || !hasExplicitStartupCrash)) {
      process.exit(typeof code === "number" ? code : 0);
    }
    // Electron 已成功拉起且输出无致命启动报错（用户打开后很快主动关闭），同样静默退出；原生崩溃码绝不吞掉
    if (electronStarted && !hasExplicitStartupCrash && !isNativeCrashCode) {
      process.exit(typeof code === "number" ? code : 0);
    }

    // 仅在 Electron 未能启动的早退阶段或检测到明确启动期崩溃时，尝试降级预构建或弹出错误提示
    if (hasPrebuiltArtifacts()) {
      launchPrebuiltFallback(
        `electron-vite startup failure (code=${String(code)}, elapsed=${elapsedMs}ms, electronStarted=${electronStarted})`
      );
      return;
    }
    const hex = typeof code === "number" ? ` / 0x${(code >>> 0).toString(16).toUpperCase()}` : "";
    const tailHint = outputTail.trim() ? `\n\n最近输出：\n${outputTail.trim().slice(-400)}` : "";
    showWindowsFailurePopup(
      `拾叶 · MyVibe 启动异常结束（退出码 ${String(code)}${hex}）。${tailHint}\n\n详细日志：${logPath}`
    );
    process.exit(typeof code === "number" ? code : 1);
  });
}

launchHotReloadDev();
