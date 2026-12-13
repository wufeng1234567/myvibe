/**
 * 「古法编程」内置题库 —— TypeScript 类型古法汇总出口 (`ts_basics`, 7 题)。
 */
import type { PracticeProblem } from "../schemas/index.js";
import { BUILTIN_TS_BASICS_PART1_PROBLEMS } from "./builtinTsBasicsPart1.js";
import { BUILTIN_TS_BASICS_PART2_PROBLEMS } from "./builtinTsBasicsPart2.js";
import { BUILTIN_TS_BASICS_STARTER_PROBLEMS } from "./builtinTsBasicsStarter.js";

export const BUILTIN_TS_BASICS_PROBLEMS: PracticeProblem[] = [
  ...BUILTIN_TS_BASICS_STARTER_PROBLEMS,
  ...BUILTIN_TS_BASICS_PART1_PROBLEMS,
  ...BUILTIN_TS_BASICS_PART2_PROBLEMS
];
