import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  normalizeProfileDont,
  normalizeProfileWhen,
  parseProfileEntries,
  serializeProfileEntries
} from "../src/persona/personaStorage.js";

describe("personaStorage profile bracket & dont roundtrip", () => {
  it("normalizes nested 【】 wrappers in when and （禁：...） wrappers in dont", () => {
    assert.equal(normalizeProfileWhen("【【寻找模型或渠道时】】"), "寻找模型或渠道时");
    assert.equal(normalizeProfileWhen("  【】  "), undefined);
    assert.equal(normalizeProfileDont("（禁：（禁：禁乱改））"), "禁乱改");
    assert.equal(normalizeProfileDont("禁重复"), "禁重复");
  });

  it("repairs legacy corrupted profile lines with repeated 】 and duplicate （禁：...）", () => {
    const legacy = [
      "# 开发者核心画像（PROFILE）",
      "",
      "## 高频雷区与禁忌",
      '<!-- persona-rule:{"id":"rule-dup-bracket","hits":6,"when":"【寻找模型或服务获取渠道时】"} -->',
      "- `[domain:arch]` 【【寻找模型或服务获取渠道时】】】】】】优先挖掘官方免费额度",
      '<!-- persona-rule:{"id":"rule-dup-dont","hits":3,"when":"指导零基础用户点软件界面时","dont":"禁凭记忆报不存在的菜单项"} -->',
      "- 【指导零基础用户点软件界面时】操作指引须用真实菜单名（禁：禁凭记忆报不存在的菜单项）（禁：禁凭记忆报不存在的菜单项）",
      ""
    ].join("\n");

    const parsed = parseProfileEntries(legacy);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].when, "寻找模型或服务获取渠道时");
    assert.equal(parsed[0].rule, "优先挖掘官方免费额度");
    assert.equal(parsed[1].when, "指导零基础用户点软件界面时");
    assert.equal(parsed[1].rule, "操作指引须用真实菜单名");
    assert.equal(parsed[1].dont, "禁凭记忆报不存在的菜单项");

    const serializedOnce = serializeProfileEntries(parsed);
    const parsedTwice = parseProfileEntries(serializedOnce);
    const serializedTwice = serializeProfileEntries(parsedTwice);
    assert.equal(serializedTwice, serializedOnce);
  });

  it("preserves literal leading 【...】 in rule when metadata already defines a different when", () => {
    const md = [
      "# 开发者核心画像（PROFILE）",
      "",
      "## 工作流与工程习惯",
      '<!-- persona-rule:{"id":"rule-literal","hits":2,"when":"写日志时"} -->',
      "- 【写日志时】【INFO】前缀保持统一（禁：禁随意改级别）",
      ""
    ].join("\n");
    const parsed = parseProfileEntries(md);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].when, "写日志时");
    assert.equal(parsed[0].rule, "【INFO】前缀保持统一");
    assert.equal(parsed[0].dont, "禁随意改级别");
  });
});
