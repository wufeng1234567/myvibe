/**
 * 桌面端自动化冒烟测试与可选多视图截图验收（仅当 `MYVIBE_SMOKE_TEST=1` 时激活）：
 * - 验证主进程、Preload 桥与渲染进程完整就绪并输出 `SMOKE_OK:{...}`
 * - 当设置 `MYVIBE_CAPTURE_DIR` 时依次采集文件台展开/收起、代码轮子、经验笔记、备份与「古法编程」多态截图
 */
import fs from "node:fs";
import path from "node:path";
import { app, type BrowserWindow } from "electron";

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 轮询等待指定 DOM 选择器出现，避免脆弱的固定盲等延迟 */
async function waitForSelector(win: BrowserWindow, selector: string, maxMs = 10_000): Promise<void> {
  const deadline = Date.now() + maxMs;
  const selectorLit = JSON.stringify(selector);
  while (Date.now() < deadline) {
    if (win.isDestroyed()) throw new Error(`SMOKE_WINDOW_DESTROYED while waiting for "${selector}"`);
    const found = (await win.webContents.executeJavaScript(
      `Boolean(document.querySelector(${selectorLit}))`
    )) as boolean;
    if (found) return;
    await delay(120);
  }
  throw new Error(`SMOKE_WAIT_TIMEOUT: selector "${selector}" did not appear within ${maxMs}ms`);
}

async function clickSelector(win: BrowserWindow, selector: string, required = false): Promise<void> {
  const selectorLit = JSON.stringify(selector);
  const clicked = (await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector(${selectorLit});
    if (!(el instanceof HTMLElement)) return false;
    el.click();
    return true;
  })()`)) as boolean;
  if (required && !clicked) {
    throw new Error(`SMOKE_CLICK_MISSING: required selector "${selector}" not found`);
  }
}

/** 依次切换核心视图并输出 PNG 视觉验收截图（按 data-tab-id 精准定位页签） */
export async function runSmokeAndOptionalCapture(win: BrowserWindow): Promise<void> {
  const captureDir = process.env.MYVIBE_CAPTURE_DIR;
  if (!captureDir) return;

  fs.mkdirSync(captureDir, { recursive: true });
  win.setContentSize(1280, 720);
  const saveShot = async (filename: string): Promise<void> => {
    await delay(280);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(captureDir, filename), img.toPNG());
  };

  await clickSelector(win, '.nav-item[data-tab-id="vault"]', true);
  await delay(180);
  await saveShot("vault-expanded.png");

  await clickSelector(win, '[data-testid="topbar-more-btn"]', true);
  await waitForSelector(win, ".topbar-popover.is-more");
  await saveShot("topbar-more-menu.png");

  await clickSelector(win, '.nav-item[data-tab-id="export"]', true);
  await delay(200);
  await saveShot("export.png");

  await clickSelector(win, '[data-testid="topbar-settings-btn"]', true);
  await waitForSelector(win, ".topbar-popover.is-settings");
  await saveShot("topbar-settings-menu.png");
  await clickSelector(win, '[data-testid="topbar-settings-btn"]', true);
  await delay(120);

  await clickSelector(win, '.nav-item[data-tab-id="bricks"]', true);
  await delay(220);
  await clickSelector(win, ".panel .item-card");
  await saveShot("bricks.png");

  await clickSelector(win, '.nav-item[data-tab-id="notes"]', true);
  await delay(220);
  await clickSelector(win, ".panel .item-card");
  await saveShot("notes.png");

  // 「古法编程」多态 1280x720 截图：宽敞编辑态 -> 题面抽屉 -> 全屏实测判题 -> AI 出题弹窗
  await clickSelector(win, '.nav-item[data-tab-id="practice"]', true);
  await waitForSelector(win, ".practice-problem-card");
  await waitForSelector(win, ".practice-code-highlight");
  await waitForSelector(win, '[data-testid="practice-run-btn"]:not([disabled])');

  await clickSelector(win, '[data-testid="practice-close-problem"]');
  await delay(220);
  await saveShot("practice-editor-spacious.png");

  await clickSelector(win, '[data-testid="practice-toggle-problem"]', true);
  await delay(260);
  await saveShot("practice-problem-drawer.png");

  await clickSelector(win, '[data-testid="practice-close-problem"]');
  await clickSelector(win, '[data-testid="practice-toggle-fullscreen"]', true);
  await delay(220);
  await clickSelector(win, '[data-testid="practice-run-btn"]', true);
  await waitForSelector(win, '[data-testid="practice-judge-result"]', 15_000);
  await saveShot("practice-fullscreen-judge.png");

  await clickSelector(win, '[data-testid="practice-toggle-fullscreen"]', true);
  await delay(240);
  await clickSelector(win, 'button[aria-label="展开题库栏"]');
  await waitForSelector(win, '[data-testid="practice-open-generate"]');
  await clickSelector(win, '[data-testid="practice-open-generate"]', true);
  await waitForSelector(win, ".practice-gen-modal, .modal-card");
  await delay(350);
  await saveShot("practice-generate-modal.png");

  // 退出前干净关闭弹窗，并切换至自由练手台验证运行输出再切回题库
  await clickSelector(win, ".modal-mask .btn");
  await delay(140);

  await clickSelector(win, '[data-testid="practice-mode-scratchpad"]', true);
  await waitForSelector(win, '[data-testid="scratchpad-run-btn"]');
  await clickSelector(win, '[data-testid="scratchpad-run-btn"]', true);
  await waitForSelector(win, '[data-testid="scratchpad-output-ready"]', 15_000);
  await saveShot("practice-scratchpad.png");

  // 验证练手台代码提示弹窗与 `log` -> `console.log(|)` 光标定位展开
  await win.webContents.executeJavaScript(`(() => {
    const ta = document.querySelector(".practice-scratchpad-editor .practice-code-textarea");
    if (!(ta instanceof HTMLTextAreaElement)) throw new Error("SMOKE_SCRATCHPAD_TEXTAREA_MISSING");
    ta.focus();
    ta.value = "const userScore = 100;\\nlog";
    ta.setSelectionRange(ta.value.length, ta.value.length);
    ta.dispatchEvent(new InputEvent("input", { bubbles: true }));
  })()`);
  await waitForSelector(win, '[data-testid="practice-completion-popup"]');
  await delay(140);
  await saveShot("practice-scratchpad-completion.png");

  const expandedOk = (await win.webContents.executeJavaScript(`(() => {
    const ta = document.querySelector(".practice-scratchpad-editor .practice-code-textarea");
    if (!(ta instanceof HTMLTextAreaElement)) return false;
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    return true;
  })()`)) as boolean;
  if (!expandedOk) throw new Error("SMOKE_COMPLETION_EXPAND_FAIL");
  await delay(120);
  const afterExpand = (await win.webContents.executeJavaScript(`(() => {
    const ta = document.querySelector(".practice-scratchpad-editor .practice-code-textarea");
    if (!(ta instanceof HTMLTextAreaElement)) return null;
    return { val: ta.value, sel: ta.selectionStart };
  })()`)) as { val: string; sel: number } | null;
  if (!afterExpand || !afterExpand.val.includes("console.log()") || afterExpand.sel !== afterExpand.val.indexOf("console.log()") + "console.log(".length) {
    throw new Error("SMOKE_COMPLETION_VERIFY_FAIL: " + JSON.stringify(afterExpand));
  }

  await clickSelector(win, '[data-testid="practice-mode-problems"]', true);
  await delay(120);
}

/** 为冒烟模式下的主窗口绑定超时熔断、加载失败检测与加载后自动验收退出逻辑 */
export function attachSmokeHandlers(win: BrowserWindow): void {
  let settled = false;
  // 非截图 CI 冒烟保持 15s 快速熔断；开启多态截图与实测判题时放宽至 45s
  const smokeTimeoutMs = process.env.MYVIBE_CAPTURE_DIR ? 45_000 : 15_000;
  const smokeTimer = setTimeout(() => {
    if (settled) return;
    settled = true;
    console.error("SMOKE_TIMEOUT");
    app.exit(1);
  }, smokeTimeoutMs);

  win.webContents.on("did-fail-load", (_event, code, desc) => {
    if (settled) return;
    settled = true;
    clearTimeout(smokeTimer);
    console.error("SMOKE_LOAD_FAIL", code, desc);
    app.exit(1);
  });

  win.webContents.on("console-message", (details) => {
    if (details.level === "error" || details.level === "warning") {
      console.error("RENDERER_CONSOLE:", details.message);
    }
  });

  win.webContents.once("did-finish-load", async () => {
    try {
      const status = await win.webContents.executeJavaScript("window.myvibe.getStatus()");
      await runSmokeAndOptionalCapture(win);
      console.log(`SMOKE_OK:${JSON.stringify(status)}`);
      if (!settled) {
        settled = true;
        clearTimeout(smokeTimer);
        app.quit();
      }
    } catch (err) {
      console.error("SMOKE_ERR:", err);
      if (!settled) {
        settled = true;
        clearTimeout(smokeTimer);
        app.exit(1);
      }
    }
  });
}
