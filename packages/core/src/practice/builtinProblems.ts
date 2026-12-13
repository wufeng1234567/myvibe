/**
 * 「古法编程」内置精选 TypeScript / Node 工程 / 算法题库汇总出口（共 19 题）。
 */
import type { PracticeProblem } from "../schemas/index.js";
import { BUILTIN_ALGORITHM_PROBLEMS } from "./builtinAlgorithm.js";
import { BUILTIN_NODE_ENG_PART1_PROBLEMS } from "./builtinNodeEngPart1.js";
import { BUILTIN_NODE_ENG_PART2_PROBLEMS } from "./builtinNodeEngPart2.js";
import { BUILTIN_TS_BASICS_PROBLEMS } from "./builtinTsBasics.js";

/** 内置精选练习题列表 */
export const BUILTIN_PRACTICE_PROBLEMS: PracticeProblem[] = [
  ...BUILTIN_TS_BASICS_PROBLEMS,
  ...BUILTIN_NODE_ENG_PART1_PROBLEMS,
  ...BUILTIN_NODE_ENG_PART2_PROBLEMS,
  ...BUILTIN_ALGORITHM_PROBLEMS
];
