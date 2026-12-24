import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { selectL0CharterBuckets } from "../src/persona/personaCompiler.js";
import type { PersonaProfileItem } from "../src/schemas/index.js";

describe("personaCompiler selectL0CharterBuckets", () => {
  it("prioritizes anti_patterns red lines over high-hit workflow/communication rules before slicing", () => {
    const entries: PersonaProfileItem[] = [];
    for (let i = 0; i < 14; i++) {
      entries.push({
        id: `wf-${i}`,
        dimension: i % 2 === 0 ? "workflow" : "communication",
        scope: "global",
        rule: `常规偏好规则 ${i}`,
        hits: 20
      });
    }
    entries.push({
      id: "red-1",
      dimension: "anti_patterns",
      scope: "global",
      rule: "禁把密钥写进代码",
      hits: 2
    });
    entries.push({
      id: "pin-1",
      dimension: "workflow",
      scope: "domain:git",
      rule: "原子提交",
      hits: 1,
      pinned: true
    });

    const res = selectL0CharterBuckets(entries, 600);
    const ids = res.l0Candidates.map((e) => e.id);
    assert.ok(ids.includes("pin-1"), "pinned rule must be kept");
    assert.ok(ids.includes("red-1"), "anti_patterns red line must not be evicted by high-hit workflow rules");
    assert.ok(res.bucketLines[0]?.startsWith("- NEVER (Hard Red Lines):"), "red lines bucket stays first");
  });
});
