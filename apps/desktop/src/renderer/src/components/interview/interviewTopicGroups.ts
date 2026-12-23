/**
 * 面试题知识点聚合映射：将题库中 280+ 碎片细标签收敛为 11 个高频大类，
 * 过滤掉「入门补全」等批次标签及 TS基础/Nest基础 等重复近义词，保持筛选浮层清爽易找。
 */
export interface InterviewTopicDef {
  id: string;
  label: string;
  pattern: RegExp;
}

export const INTERVIEW_TOPIC_GROUPS: InterviewTopicDef[] = [
  { id: "数据采集", label: "数据采集", pattern: /数据采集|数据清洗|爬虫|反爬|分页|excel|csv|海外社媒/i },
  { id: "TypeScript", label: "TypeScript", pattern: /typescript|^ts基础$|^ts$/i },
  { id: "JavaScript", label: "JavaScript", pattern: /javascript|^js$|^dom$|^promise$|^闭包$|^作用域$|^事件循环$|^异步$|^原型/i },
  { id: "Node.js", label: "Node.js", pattern: /node\.?js|stream|express/i },
  { id: "NestJS", label: "NestJS", pattern: /nest/i },
  { id: "前端框架", label: "前端框架", pattern: /vue|react|前端|css|html|渲染|浏览器|虚拟dom/i },
  { id: "数据库 / SQL", label: "数据库 / SQL", pattern: /sql|数据库|事务|索引|sqlite|redis|postgres|upsert/i },
  { id: "网络 / HTTP", label: "网络 / HTTP", pattern: /http|网络|tcp|https|cors|cookie|websocket|sse|状态码|tls|dns/i },
  { id: "算法", label: "算法", pattern: /算法|复杂度|哈希|lru|树|动态规划|排序|手写/i },
  { id: "AI 工程", label: "AI 工程", pattern: /llm|rag|agent|prompt|ai|模型|流式|token|embedding|mcp|eval/i },
  { id: "工程与排障", label: "工程与排障", pattern: /工程工具|git|npm|docker|测试|排障|监控|日志|安全|鉴权|项目面|行为面|性能|高并发|缓存/i }
];

const TOPIC_MAP = new Map(INTERVIEW_TOPIC_GROUPS.map((g) => [g.id, g]));

export function matchesInterviewTopic(tags: string[], topicId: string): boolean {
  const def = TOPIC_MAP.get(topicId);
  if (!def) return tags.includes(topicId);
  return tags.some((t) => def.pattern.test(t));
}

export function buildInterviewTopicOptions(
  questions: Array<{ tags?: string[] }>
): Array<{ tag: string; count: number }> {
  return INTERVIEW_TOPIC_GROUPS.map((group) => {
    const count = questions.reduce(
      (acc, q) => acc + ((q.tags || []).some((t) => group.pattern.test(t)) ? 1 : 0),
      0
    );
    return { tag: group.id, count };
  }).filter((item) => item.count > 0);
}
