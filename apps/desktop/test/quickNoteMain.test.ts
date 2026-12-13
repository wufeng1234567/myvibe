import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { buildWinContextMenuCommand, decodeWinCmdOutput } from "../src/main/winContextMenu.js";
import { IPC_CHANNELS } from "../src/shared/ipcContract.js";
import {
  QUICK_NOTE_IPC_CHANNELS,
  hasQuickNoteArg
} from "../src/shared/quickNoteIpcContract.js";

describe("quick note main helpers & IPC channels", () => {
  it("detects --quick-note flag accurately across argv patterns", () => {
    assert.equal(hasQuickNoteArg([]), false);
    assert.equal(hasQuickNoteArg(["node.exe", "index.js"]), false);
    assert.equal(hasQuickNoteArg(["myvibe.exe", "--quick-note-extra"]), false);
    assert.equal(hasQuickNoteArg(["myvibe.exe", "--quick-note"]), true);
    assert.equal(hasQuickNoteArg(["electron.exe", ".", "--foo=1", "--quick-note"]), true);
  });

  it("builds packaged and dev repo Windows context menu commands silently", () => {
    const devCmd = buildWinContextMenuCommand({
      isPackaged: false,
      execPath: "D:\\myvibe\\apps\\desktop\\node_modules\\electron\\dist\\electron.exe",
      repoRoot: "D:\\myvibe",
      iconPath: "D:\\myvibe\\apps\\desktop\\resources\\myvibe-folio.ico"
    });
    const expectedLauncher = path.join("D:\\myvibe", "scripts", "launch-desktop-dev.js");
    assert.equal(
      devCmd.command,
      `wscript.exe //nologo //E:JScript "${expectedLauncher}" --quick-note`
    );
    assert.equal(devCmd.icon, `"D:\\myvibe\\apps\\desktop\\resources\\myvibe-folio.ico",0`);

    const pkgCmd = buildWinContextMenuCommand({
      isPackaged: true,
      execPath: "C:\\Program Files\\MyVibe\\MyVibe.exe",
      repoRoot: "C:\\Program Files\\MyVibe"
    });
    assert.equal(pkgCmd.command, `"C:\\Program Files\\MyVibe\\MyVibe.exe" --quick-note`);
    assert.equal(pkgCmd.icon, `"C:\\Program Files\\MyVibe\\MyVibe.exe",0`);
  });

  it("keeps QUICK_NOTE_IPC_CHANNELS unique and wired into IPC_CHANNELS", () => {
    const entries = Object.entries(QUICK_NOTE_IPC_CHANNELS);
    const values = entries.map(([, v]) => v);
    assert.equal(new Set(values).size, values.length);
    for (const [k, v] of entries) {
      assert.equal((IPC_CHANNELS as Record<string, string>)[k], v);
    }
  });

  it("decodes UTF-8 and GBK reg.exe output buffers accurately", () => {
    assert.equal(decodeWinCmdOutput("plain text"), "plain text");
    assert.equal(decodeWinCmdOutput(Buffer.from("已成功写入", "utf8")), "已成功写入");
    // 中文 Windows (CP936/GBK) 下 "找不到" 字节序列
    const gbkNotFound = Buffer.from([0xd5, 0xd2, 0xb2, 0xbb, 0xb5, 0xbd]);
    assert.equal(decodeWinCmdOutput(gbkNotFound), "找不到");
    assert.equal(decodeWinCmdOutput(null), "");
  });
});
