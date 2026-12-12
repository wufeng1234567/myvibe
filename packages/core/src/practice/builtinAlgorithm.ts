/**
 * 「古法编程」内置题库 —— 算法机试保底汇总出口 (`algorithm`, 6 题)。
 */
import type { PracticeProblem } from "../schemas/index.js";
import { BUILTIN_ALGORITHM_PART1_PROBLEMS } from "./builtinAlgorithmPart1.js";
import { BUILTIN_ALGORITHM_PART2_PROBLEMS } from "./builtinAlgorithmPart2.js";

export const BUILTIN_ALGORITHM_PROBLEMS: PracticeProblem[] = [
  ...BUILTIN_ALGORITHM_PART1_PROBLEMS,
  ...BUILTIN_ALGORITHM_PART2_PROBLEMS
];
