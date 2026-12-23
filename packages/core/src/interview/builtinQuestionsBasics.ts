/**
 * 「模拟面试」16 道全栈与 AI 入门基础题（easy）汇聚入口：
 * 拆分为 Part1（全栈底座 + 工程边界）与 Part2（AI 工程 + 排障安全），每题均附带小白人话速懂卡与术语白话词典。
 */
import type { InterviewQuestion } from "../schemas/index.js";
import { BUILTIN_INTERVIEW_QUESTIONS_BASICS_PART1 } from "./builtinQuestionsBasicsPart1.js";
import { BUILTIN_INTERVIEW_QUESTIONS_BASICS_PART2 } from "./builtinQuestionsBasicsPart2.js";

export const BUILTIN_INTERVIEW_QUESTIONS_BASICS: InterviewQuestion[] = [
  ...BUILTIN_INTERVIEW_QUESTIONS_BASICS_PART1,
  ...BUILTIN_INTERVIEW_QUESTIONS_BASICS_PART2
];
