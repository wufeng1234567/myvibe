/**
 * GlobalSearchModal 的题库 / 模拟面试补充检索与跨组件跳转事件常量：
 * - 纯函数按关键词过滤并映射为全局搜索结果项，避免主弹窗继续膨胀
 * - 缓存由弹窗按「每次打开」生命周期管理，输入时不再重复触发 IPC
 */
import type { InterviewQuestionListItem, QuizBankSummary } from "@myvibe/core";

export const SELECT_QUIZ_BANK_EVENT = "myvibe:select-quiz-bank";
export const SELECT_INTERVIEW_QUESTION_EVENT = "myvibe:select-interview-question";
export const NAVIGATE_TAB_EVENT = "myvibe:navigate-tab";

const EXTRA_SEARCH_LIMIT = 6;

export interface GlobalSearchExtraItem {
  uid: string;
  kind: "quiz" | "interview";
  id: string;
  title: string;
  sub: string;
  badge: string;
  icon: "book" | "terminal";
}

export interface GlobalSearchExtrasData {
  quizBanks: QuizBankSummary[];
  interviewQuestions: InterviewQuestionListItem[];
}

type Matcher = (haystack: string, lowerQuery: string) => boolean;

export async function fetchGlobalSearchExtras(): Promise<GlobalSearchExtrasData> {
  const [quizBanks, interviewQuestions] = await Promise.all([
    window.myvibe.listQuizBanks().catch(() => [] as QuizBankSummary[]),
    window.myvibe.listInterviewQuestions({}).catch(() => [] as InterviewQuestionListItem[])
  ]);
  return { quizBanks, interviewQuestions };
}

export function buildQuizSearchItems(
  banks: QuizBankSummary[],
  lowerQ: string,
  matcher: Matcher
): GlobalSearchExtraItem[] {
  if (!lowerQ) return [];
  return banks
    .filter((b) => matcher(`${b.name} ${b.description || ""} ${(b.tags || []).join(" ")}`, lowerQ))
    .slice(0, EXTRA_SEARCH_LIMIT)
    .map((b) => ({
      uid: `quiz:${b.id}`,
      kind: "quiz" as const,
      id: b.id,
      title: b.name,
      sub: b.description || b.sourceFile || `${b.questionCount} 题`,
      badge: `${b.questionCount} 题`,
      icon: "book" as const
    }));
}

export function buildInterviewSearchItems(
  items: InterviewQuestionListItem[],
  lowerQ: string,
  matcher: Matcher
): GlobalSearchExtraItem[] {
  if (!lowerQ) return [];
  return items
    .filter((q) => matcher(`${q.title} ${q.targetAbility} ${(q.tags || []).join(" ")}`, lowerQ))
    .slice(0, EXTRA_SEARCH_LIMIT)
    .map((q) => ({
      uid: `interview:${q.id}`,
      kind: "interview" as const,
      id: q.id,
      title: q.title,
      sub: q.targetAbility,
      badge: "面试题",
      icon: "terminal" as const
    }));
}
