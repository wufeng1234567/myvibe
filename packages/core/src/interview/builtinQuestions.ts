/**
 * 「模拟面试」40 道 AI 全栈内置精选题（4 板块 × 10 题，含 16 基础 + 14 进阶 + 10 压测）：
 * 按由浅入深顺序聚合 Basics（16 道基础题）、Part1（工程边界 + AI 工程）与 Part2（全栈核心 + 观测与安全）。
 * 所有题 id 唯一且匹配 INTERVIEW_ID_RE，结构与 InterviewQuestionSchema 对齐。
 */
import type { InterviewQuestion } from "../schemas/index.js";
import { BUILTIN_INTERVIEW_QUESTIONS_BASICS } from "./builtinQuestionsBasics.js";
import { BUILTIN_INTERVIEW_QUESTIONS_PART1 } from "./builtinQuestionsPart1.js";
import { BUILTIN_INTERVIEW_QUESTIONS_PART2 } from "./builtinQuestionsPart2.js";
import { BUILTIN_INTERVIEW_QUESTIONS_SPLIT } from "./builtinQuestionsSplit.js";

export const BUILTIN_INTERVIEW_QUESTIONS: InterviewQuestion[] = [
  ...BUILTIN_INTERVIEW_QUESTIONS_BASICS,
  ...BUILTIN_INTERVIEW_QUESTIONS_PART1,
  ...BUILTIN_INTERVIEW_QUESTIONS_PART2,
  ...BUILTIN_INTERVIEW_QUESTIONS_SPLIT,
];

export {
  BUILTIN_INTERVIEW_QUESTIONS_BASICS,
  BUILTIN_INTERVIEW_QUESTIONS_PART1,
  BUILTIN_INTERVIEW_QUESTIONS_PART2,
  BUILTIN_INTERVIEW_QUESTIONS_SPLIT,
};
