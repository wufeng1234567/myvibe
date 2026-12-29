import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  normalizeProfileDont,
  normalizeProfileWhen,
  parseProfileEntries,
  serializeProfileEntries
} from "../src/persona/personaStorage.js";
import { extractJsonObject } from "../src/persona/personaReflectPrompt.js";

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

describe("extractJsonObject tolerant JSON extraction", () => {
  it("strips think blocks and surrounding prose braces before extracting the JSON object", () => {
    // 用拼接构造思考块标签，避免文本生成阶段误吞特殊标签字面量
    const openThink = ["<", "think", ">"].join("");
    const closeThink = ["<", "/", "think", ">"].join("");
    const raw = [
      `${openThink}{not json} 先梳理候选规则是否可跨项目复用${closeThink}`,
      "前言 {note} 仍然包含一对花括号",
      '{"rules":[]}'
    ].join("\n");
    assert.deepEqual(extractJsonObject(raw), { rules: [] });
  });

  it("extracts fenced json blocks and ignores braces/escapes inside string literals", () => {
    const fenced = '```json\n{"rule":"含 {花括号} 与 \\"引号\\""}\n```';
    assert.deepEqual(extractJsonObject(fenced), { rule: '含 {花括号} 与 "引号"' });

    const raw = '前言 {"rule":"a } b \\" { c","ok":true} 尾声 {不是json}';
    assert.deepEqual(extractJsonObject(raw), { rule: 'a } b " { c', ok: true });

    // 外层本身就是合法 JSON 对象且字段内容含 ```json {} ``` 时，不能误截内层围栏
    const rawWithEmbeddedFence = JSON.stringify({ items: [{ content: "示例：\n```json\n{}\n```" }] });
    assert.deepEqual(extractJsonObject(rawWithEmbeddedFence), {
      items: [{ content: "示例：\n```json\n{}\n```" }]
    });

    // 非对象围栏（如纯数字）被跳过，继续命中后续对象围栏
    const multiFence = '```\n123\n```\n```json\n{"ok":true}\n```';
    assert.deepEqual(extractJsonObject(multiFence), { ok: true });
  });
});
