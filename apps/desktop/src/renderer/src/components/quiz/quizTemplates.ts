/**
 * 刷题标准 JSON 模板与示例题库：字段与 core quizNormalize 草稿清洗规则一致。
 * 支持复制、下载、一键导入示例，以及解析用户粘贴/选择的 .json 文件。
 */
export interface QuizImportFileData {
  name?: string;
  description?: string;
  sourceFile?: string;
  tags?: string[];
  questions: unknown[];
}

export const QUIZ_TEMPLATE_DATA = {
  name: "我的题库",
  description: "标准刷题模板（可删改后导入）",
  tags: ["模板"],
  sourceFile: "quiz-template.json",
  questions: [
    {
      type: "single",
      stem: "进程与线程的主要区别是什么？",
      options: [
        { key: "A", text: "进程是资源分配单位，线程是调度执行单位", explain: "地址空间与资源归属进程，CPU 调度执行以线程为单位。" },
        { key: "B", text: "两者完全等价", explain: "两者在资源隔离、切换开销和调度粒度上均有明显差异。" },
        { key: "C", text: "线程不能共享内存", explain: "同一进程内的线程默认共享堆内存和打开的文件描述符。" },
        { key: "D", text: "进程一定比线程多", explain: "一个进程可包含多个线程，通常线程数不少于进程数。" }
      ],
      answer: "A",
      explanation: "进程拥有独立地址空间，同一进程内线程共享大部分资源。",
      tags: ["操作系统"],
      source: "示例第 1 题"
    },
    {
      type: "multiple",
      stem: "以下哪些是线性数据结构？",
      options: ["A. 数组", "B. 链表", "C. 二叉树", "D. 栈"],
      answer: "ABD",
      explanation: "数组、链表、栈都是线性结构；二叉树是非线性树形结构。",
      tags: ["数据结构"]
    },
    {
      type: "judge",
      stem: "在 HTTP 中，GET 请求通常用于获取资源。",
      options: [{ key: "T", text: "对" }, { key: "F", text: "错" }],
      answer: "T",
      explanation: "GET 语义为获取资源，幂等。"
    },
    {
      type: "fill",
      stem: "中国首都是哪里？（支持等价答案：北京|北京市）",
      answer: "北京|北京市",
      explanation: "北京是中国的首都。"
    },
    {
      type: "fill",
      fillBlanks: 2,
      stem: "水的化学式是____，标准大气压下沸点是____℃。",
      answer: ["H2O|H₂O", "100"],
      explanation: "answer 数组第 i 项对应第 i 空，元素内 `|` 分隔同一空的等价答案。"
    },
    {
      type: "short",
      tags: ["计算题", "数学"],
      stem: "计算积分 $\\int_0^1 x^2\\,dx$ 的值，并写出过程。",
      answer: ["$\\frac{1}{3}$"],
      explanation: "原函数为 $\\frac{x^3}{3}$，代入上下限得 $\\frac{1}{3}$。\n\n$$\\int_0^1 x^2 dx = \\left[\\frac{x^3}{3}\\right]_0^1 = \\frac{1}{3}$$"
    },
    {
      type: "short",
      tags: ["简答题"],
      stem: "简述缓存穿透、击穿与雪崩的区别及常见对策。",
      answer: ["简述三点并给出对策"],
      explanation: "| 问题 | 成因 | 对策 |\n| --- | --- | --- |\n| 穿透 | 查不存在的数据 | 布隆过滤器/空值缓存 |\n| 击穿 | 热点 key 过期 | 互斥锁/逻辑过期 |\n| 雪崩 | 大量 key 同时过期 | 随机过期/多级缓存 |"
    }
  ]
};

export const SAMPLE_QUIZ_BANK = {
  name: "示例题库 · 综合小测",
  description: "内置示例：选择、判断、单/多空填空、简答与计算公式",
  tags: ["示例"],
  sourceFile: "builtin-sample-quiz.json",
  questions: [
    QUIZ_TEMPLATE_DATA.questions[0],
    QUIZ_TEMPLATE_DATA.questions[1],
    QUIZ_TEMPLATE_DATA.questions[2],
    QUIZ_TEMPLATE_DATA.questions[3],
    {
      type: "fill",
      fillBlanks: 2,
      stem: "二进制数 1010 转成十进制是____，对应的十六进制是____。",
      answer: ["10", "A|a"],
      explanation: "1010₂ = 10₁₀ = A₁₆。"
    },
    {
      type: "short",
      tags: ["计算题", "算法"],
      stem: "快速排序的平均时间复杂度是多少？写出递推式 $T(n)=2T(n/2)+O(n)$ 的含义。",
      answer: ["平均时间复杂度 O(n log n)"],
      explanation: "每次划分把问题规模减半，共有 $O(\\log n)$ 层递归，每层线性扫描 $O(n)$。\n\n$$T(n) = 2T(n/2) + O(n) \\Rightarrow T(n) = O(n \\log n)$$"
    },
    {
      type: "short",
      tags: ["简答题", "网络"],
      stem: "请用列表说明 TCP 三次握手的目的。",
      answer: ["同步序列号并确认双方收发能力"],
      explanation: "- 确认客户端发送与接收能力正常\n- 确认服务端发送与接收能力正常\n- 同步双方初始序列号 **ISN**"
    }
  ]
};

export function downloadQuizJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".json") ? filename : `${filename}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyQuizText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  document.body.removeChild(ta);
}

/** 解析用户粘贴或本地 .json 内容：接受题目数组或完整题库对象 */
export function parseQuizImportText(raw: string, fallbackName?: string): QuizImportFileData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`JSON 格式错误：${err instanceof Error ? err.message : String(err)}`);
  }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) throw new Error("题目数组为空");
    return { name: fallbackName || "导入的题库", questions: parsed };
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("JSON 必须是题目数组或包含 questions 的对象");
  }
  const obj = parsed as Record<string, unknown>;
  const list = Array.isArray(obj.questions) ? obj.questions : Array.isArray(obj.items) ? obj.items : null;
  if (!list || list.length === 0) throw new Error("未找到非空 questions 题目数组");
  return {
    name: typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : fallbackName || "导入的题库",
    description: typeof obj.description === "string" ? obj.description : undefined,
    sourceFile: typeof obj.sourceFile === "string" ? obj.sourceFile : undefined,
    tags: Array.isArray(obj.tags) ? obj.tags.map(String) : undefined,
    questions: list
  };
}
