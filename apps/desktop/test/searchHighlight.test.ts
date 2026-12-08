import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractSearchTerms, highlightPlainTextToHtml } from "../src/renderer/src/utils/highlight.js";

describe("desktop search highlight & CJK query segmentation", () => {
  it("extracts intact underscore compound alongside segmented CJK terms and ASCII sub-parts", () => {
    const terms = extractSearchTerms("海狮育才中心_高校交流分享_2026 自媒体宣推组");
    assert.ok(terms.includes("海狮育才中心_高校交流分享_2026"));
    assert.ok(terms.includes("自媒体宣推组"));
    assert.ok(terms.includes("海狮"));
    assert.ok(terms.includes("高校"));
    assert.ok(terms.includes("2026"));
    assert.ok(terms.includes("媒体"));
    // 长串必须排在短串前面，保证正则优先匹配整词
    assert.ok(terms.indexOf("海狮育才中心_高校交流分享_2026") < terms.indexOf("海狮"));
  });

  it("highlights full and partial CJK terms while safely escaping HTML markup", () => {
    const html = highlightPlainTextToHtml(
      "<script>alert(1)</script> 海狮育才中心 媒体运营考核 2026",
      "海狮育才中心_高校交流分享_2026 自媒体运营"
    );
    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(html.includes('<mark class="hl-mark">海狮</mark>'));
    assert.ok(html.includes('<mark class="hl-mark">媒体</mark>'));
    assert.ok(html.includes('<mark class="hl-mark">运营</mark>'));
    assert.ok(html.includes('<mark class="hl-mark">2026</mark>'));
  });
});
