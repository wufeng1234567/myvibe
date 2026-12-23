import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatBytes,
  friendlyUpdateError,
  normalizeReleaseNoteLines
} from "../src/main/ipc/updaterNotesHelper.js";

describe("updaterNotesHelper.normalizeReleaseNoteLines", () => {
  it("保留 Markdown 换行与列表结构并过滤空行", () => {
    const raw = "## 新功能\n- 支持无答案题库导入\n\n* 修复更新弹窗\n  - 子项说明\r\n";
    assert.deepEqual(normalizeReleaseNoteLines(raw), [
      "## 新功能",
      "- 支持无答案题库导入",
      "* 修复更新弹窗",
      "- 子项说明"
    ]);
  });

  it("解析 HTML <li>/<p>/<br> 并剥离标签防 XSS", () => {
    const raw =
      '<ul><li>新增<strong>刷题</strong>功能</li><li><script>alert(1)</script>修复&nbsp;闪退</li></ul><p>段落A<br>段落B</p><img src=x onerror=alert(1)>';
    const lines = normalizeReleaseNoteLines(raw);
    assert.deepEqual(lines, ["- 新增刷题功能", "- 修复 闪退", "段落A", "段落B"]);
    assert.ok(lines.every((l) => !l.includes("<") && !l.includes("script")));
  });

  it("支持 electron-updater ReleaseNoteInfo 数组并最多截取 40 条", () => {
    assert.deepEqual(
      normalizeReleaseNoteLines([
        { note: "<p>第一条</p>" },
        "第二条",
        { note: "" },
        null
      ]),
      ["第一条", "第二条"]
    );
    const many = Array.from({ length: 80 }, (_, i) => `- 第 ${i + 1} 条`).join("\n");
    assert.equal(normalizeReleaseNoteLines(many).length, 40);
    assert.deepEqual(normalizeReleaseNoteLines(null), []);
    assert.deepEqual(normalizeReleaseNoteLines(""), []);
  });
});

describe("updaterNotesHelper.friendlyUpdateError", () => {
  it("将网络错误映射为友好中文提示", () => {
    const msg = friendlyUpdateError(new Error("net::ERR_INTERNET_DISCONNECTED"));
    assert.ok(msg.includes("无法连接 GitHub"));
    assert.ok(!msg.includes("ERR_INTERNET_DISCONNECTED"));
  });

  it("识别 latest.yml 缺失、磁盘空间与权限错误", () => {
    assert.ok(friendlyUpdateError("Cannot find latest.yml in the latest release artifacts").includes("latest.yml"));
    assert.ok(friendlyUpdateError(new Error("ENOSPC: no space left on device")).includes("磁盘"));
    assert.ok(friendlyUpdateError(new Error("EPERM: operation not permitted")).includes("权限"));
  });

  it("空错误或超长错误有兜底且长度受控", () => {
    assert.ok(friendlyUpdateError(null).length > 0);
    assert.ok(friendlyUpdateError(new Error("")).length > 0);
    assert.ok(friendlyUpdateError(new Error("x".repeat(500))).length <= 161);
  });
});

describe("updaterNotesHelper.formatBytes", () => {
  it("格式化 B / KB / MB / GB", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(512 * 1024), "512 KB");
    assert.equal(formatBytes(2.4 * 1024 * 1024), "2.4 MB");
    assert.equal(formatBytes(1024 ** 3), "1 GB");
  });

  it("支持速度格式与异常输入兜底", () => {
    assert.equal(formatBytes(2.4 * 1024 * 1024, true), "2.4 MB/s");
    assert.equal(formatBytes(0, true), "0 B/s");
    assert.equal(formatBytes(-1), "");
    assert.equal(formatBytes(Number.NaN), "");
    assert.equal(formatBytes(undefined), "");
  });
});
