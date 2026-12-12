import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { highlightTypeScriptCode } from "../src/renderer/src/utils/tsSyntaxHighlight.js";

function stripHtmlTags(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

function unescapeHtml(html: string): string {
  return html
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function assertRoundTrip(src: string, opts?: { highlightAny?: boolean }): string {
  const html = highlightTypeScriptCode(src, opts);
  assert.equal(unescapeHtml(stripHtmlTags(html)), src);
  return html;
}

describe("TypeScript zero-dep syntax highlighter", () => {
  it("preserves exact 1:1 round-trip identity across generics, template literals, comments, CJK, and XSS payloads", () => {
    const samples = [
      "",
      "   \n\t\r\n",
      `// 注释 <img onerror=alert(1)> "quotes" 'single'
/* 多行注释
   包含 <b>HTML</b> 与 & 符号 */
export interface TreeNode<T extends Record<string, unknown>> {
  id: number;
  label: string;
  children?: Array<TreeNode<T>>;
}
export function renderTree<T>(root: TreeNode<T>, prefix = "节点"): string {
  const count = 1_000n;
  const hex = 0x1f;
  const sci = 3.14e-2;
  const msg = \`标题: \${prefix} -> \${foo("bar", { nested: \`inner \${hex + 1}\` })} & \${count} / \${sci}\`;
  const re = /^[a-z/]+$/gi;
  return re.test(msg) ? msg : "";
}
`,
      `<img onerror=alert(1)><script>alert("xss")</script> & 1 < 2 && 3 > 1`,
      `const x = a / b / c;\nconst obj = { any: 1, type: "ok" };\nobj.any;\nobj.type;`
    ];

    for (const src of samples) {
      const html = assertRoundTrip(src);
      assert.ok(!html.includes("<img "));
      assert.ok(!html.includes("<script>"));
    }
  });

  it("highlights keywords, builtin/PascalCase types, functions, numbers, comments, literals, and nested template expressions", () => {
    const src = [
      `import type { Record } from "./types";`,
      `// 注释`,
      `const ok: boolean = true;`,
      `const n = 0x1f + 3.14e-2 + 1_000n;`,
      `const s = \`head \${foo("bar")} tail\`;`,
      `export class MyBox<T> { run(): Promise<T> { return makeBox(); } }`
    ].join("\n");

    const html = assertRoundTrip(src);
    assert.ok(html.includes('<span class="ts-tok-kw">import</span>'));
    assert.ok(html.includes('<span class="ts-tok-kw">type</span>'));
    assert.ok(html.includes('<span class="ts-tok-type">Record</span>'));
    assert.ok(html.includes('<span class="ts-tok-cmt">// 注释</span>'));
    assert.ok(html.includes('<span class="ts-tok-type">boolean</span>'));
    assert.ok(html.includes('<span class="ts-tok-lit">true</span>'));
    assert.ok(html.includes('<span class="ts-tok-num">0x1f</span>'));
    assert.ok(html.includes('<span class="ts-tok-num">3.14e-2</span>'));
    assert.ok(html.includes('<span class="ts-tok-num">1_000n</span>'));
    assert.ok(html.includes('<span class="ts-tok-fn">foo</span>'));
    assert.ok(html.includes('<span class="ts-tok-str">"bar"</span>'));
    assert.ok(html.includes('<span class="ts-tok-type">MyBox</span>'));
    assert.ok(html.includes('<span class="ts-tok-type">Promise</span>'));
    assert.ok(html.includes('<span class="ts-tok-fn">makeBox</span>'));
  });

  it("highlights forbidden `any` unless opts.highlightAny === false and ignores member `.any`", () => {
    const src = `function bad(x: any): unknown { return obj.any; }`;
    const withWarn = assertRoundTrip(src);
    assert.ok(withWarn.includes('<span class="ts-tok-any">any</span>'));
    assert.ok(!withWarn.includes('.<span class="ts-tok-any">any</span>'));

    const muted = assertRoundTrip(src, { highlightAny: false });
    assert.ok(!muted.includes("ts-tok-any"));
    assert.ok(muted.includes('<span class="ts-tok-type">any</span>'));
  });
});
