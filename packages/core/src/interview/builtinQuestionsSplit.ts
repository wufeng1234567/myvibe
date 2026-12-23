/**
 * 「模拟面试」拆细独立题（从原复合拼盘题中拆分而来）：
 * 保证每道题只聚焦 1 个清晰的真实面试考点，便于逐个练习与追问。
 */
import type { InterviewQuestion } from "../schemas/index.js";

export const BUILTIN_INTERVIEW_QUESTIONS_SPLIT: InterviewQuestion[] = [
  {
    id: "ai-eng-markdown-streaming-jitter",
    title: "前端流式渲染 Markdown 出现「半截标签闪烁/抖动」怎么解决？",
    category: "ai_engineering",
    difficulty: "medium",
    sourceType: "builtin",
    tags: ["Markdown", "流式渲染", "前端基础", "AI 工程"],
    prompt:
      "AI 流式输出 Markdown 时遇到没闭合的代码块，界面老闪烁怎么办？",
    targetAbility:
      "能识别未闭合 Markdown 语法导致解析器误判的根因，并用补全闭合、帧节流与稳定渲染策略消除抖动。",
    answerSkeleton: [
      "未闭合容错：渲染前检测奇偶数量的代码围栏（```）或行内标记，在送入 Markdown 解析器前临时补全闭合符，防止整段后续文本突然变代码样式。",
      "按帧节流：用 requestAnimationFrame 把极高频的 token chunk 合并后再更新视图，避免每来一个字就触发一次整段 AST 重解析与重排。",
      "增量稳定性：已完成的段落/消息块做缓存或 memo，只重渲染最后一条正在生成中的块，降低抖动和 CPU 占用。",
    ],
    followUpAngles: [
      "代码块正在流式输出时，每次重渲染都会导致代码高亮闪烁，怎么优化？",
      "为什么不干脆等全部生成完再渲染 Markdown？体验和性能怎么取舍？",
    ],
    pitfalls: [
      "每收到 1 个 token 就直接用完整 Markdown 解析器重跑整段消息，闪烁且卡顿。",
      "只处理代码块 ```，忘了未闭合的表格、链接或数学公式同样会让排版跳变。",
    ],
  },
  {
    id: "fs-core-https-handshake",
    title: "HTTPS 一次完整握手经历了哪些步骤？证书校验到底在防什么？",
    category: "fullstack_core",
    difficulty: "medium",
    sourceType: "builtin",
    tags: ["HTTPS", "TLS", "计算机网络", "安全"],
    prompt:
      "脚本请求内部 HTTPS 报错，同事偷懒跳过证书校验会出啥事？",
    targetAbility:
      "说清对称/非对称加密的分工，以及 CA 证书链校验防中间人伪造的核心原理。",
    answerSkeleton: [
      "握手流程：TCP 三次握手后进行 TLS 握手（ClientHello → ServerHello + 发送证书 → 验证证书 → 密钥交换协商出对称会话密钥 → 后续通信全走对称加密）。",
      "加密分工：非对称加密开销大，只用于握手期安全协商密钥；后续传输海量业务数据统一用对称加密（如 AES-GCM）兼顾速度与完整性。",
      "证书校验防什么：校验 CA 签名链、域名匹配和有效期，防止中间人伪造一张假证书冒充目标网站窃听或篡改数据。",
    ],
    followUpAngles: [
      "脚本里偷懒写 verify=False 跳过证书校验会带来什么真实风险？",
      "TLS 1.3 相比 TLS 1.2 在握手耗时上主要优化了什么？",
      "TLS 握手里的 CA 证书校验到底在防止什么攻击？",
    ],
    pitfalls: [
      "以为 HTTPS 全程都在用 RSA 非对称加密传输正文。",
      "只说「防窃听」，漏掉证书校验核心防的是「中间人冒充篡改」。",
    ],
  },
  {
    id: "fs-core-cors-preflight",
    title: "跨域请求为什么会触发 OPTIONS 预检？带 Cookie 时怎么配才对？",
    category: "fullstack_core",
    difficulty: "medium",
    sourceType: "builtin",
    tags: ["CORS", "HTTP", "计算机网络", "Cookie"],
    prompt:
      "带 Cookie 调跨域接口老被拦，把允许源改成星号为啥还报错？",
    targetAbility:
      "理解同源策略与 CORS 预检触发条件，掌握带凭证跨域的正确响应头配置，而不是遇错盲目加 *。",
    answerSkeleton: [
      "触发条件：非简单请求（如使用 PUT/DELETE、自定义头 Authorization/X-Token，或 Content-Type 为 application/json）会在真正请求前先发一次 OPTIONS 预检询问服务器是否允许。",
      "服务端响应：返回 Access-Control-Allow-Origin/Methods/Headers，并可设 Access-Control-Max-Age 缓存预检结果减少额外往返。",
      "带 Cookie 坑：启用 credentials 时，Allow-Origin 绝不能写通配符 *，必须精确回显被允许的具体 Origin，并同时返回 Access-Control-Allow-Credentials: true。",
    ],
    followUpAngles: [
      "为什么用 curl 或后端请求同一个接口从来不会报 CORS 错？",
      "CORS 能不能拿来防止 CSRF 攻击？它到底保护谁？",
      "为什么带 Cookie 跨域时设置 Allow-Origin: * 还是会报错？",
    ],
    pitfalls: [
      "遇 CORS 报错直接写 Allow-Origin: *，结果带 Cookie 的请求反而直接失败。",
      "以为 CORS 是服务端安全防火墙，忘了它只是浏览器执行的跨源读保护。",
    ],
  },
  {
    id: "fs-core-dual-token-refresh",
    title: "双 Token 静默刷新怎么设计？多个请求同时 401 怎么只刷新一次？",
    category: "fullstack_core",
    difficulty: "medium",
    sourceType: "builtin",
    tags: ["JWT", "Refresh Token", "并发控制", "鉴权"],
    prompt:
      "同时 5 个请求遇到 Token 过期全报 401，怎么保证只刷新一次？",
    targetAbility:
      "掌握单飞锁（共享刷新 Promise）机制、刷新失败熔断与 Refresh Token 安全存放边界。",
    answerSkeleton: [
      "双 Token 分工：Access Token 短有效期（分钟级）用于日常请求；Refresh Token 长有效期并可由服务端吊销，存放在 HttpOnly Cookie 中。",
      "并发单飞锁：维护一个全局的 refreshPromise。首个 401 触发刷新并赋值该 Promise；后续同时到达的 401 不再发 refresh，而是 await 同一个 Promise，拿到新 Token 后各自重放原请求，finally 清空锁。",
      "防死循环：refresh 接口本身返回 401 时必须直接清空登录态跳登录页，绝不递归重刷；每个原请求最多重放 1 次。",
    ],
    followUpAngles: [
      "如果开启了 Refresh Token 轮换（每次刷新发新弃旧），不加锁并发刷新会发生什么灾难？",
      "重放原 POST 扣款请求前需要注意什么？",
    ],
    pitfalls: [
      "每个 401 拦截器各自调一次 refresh，并发下把新旧 Token 互相覆盖甚至触发账号注销。",
      "refresh 失败后拦截器又再次触发 refresh，陷入无限死循环。",
    ],
  },
  {
    id: "fs-core-xss-csrf-storage",
    title: "XSS 与 CSRF 有什么区别？Token 放 Cookie 还是 localStorage？",
    category: "fullstack_core",
    difficulty: "medium",
    sourceType: "builtin",
    tags: ["XSS", "CSRF", "Cookie", "安全"],
    prompt:
      "登录后的敏感 Token 应该存 Cookie 还是 localStorage？",
    targetAbility:
      "清晰区分两类攻击的本质与 Token 存储位置带来的风险权衡。",
    answerSkeleton: [
      "攻击区别：XSS 是攻击者想办法把恶意 JS 塞进你的页面里运行（能读页面、偷 localStorage）；CSRF 是诱导用户在已登录状态下访问恶意网站，利用浏览器自动带 Cookie 的机制冒充用户发请求。",
      "存储取舍：localStorage 不会自动随请求发（防 CSRF），但只要有一处 XSS 就能被 JS 直接读走；HttpOnly Cookie 禁止 JS 读取（防 XSS 偷 Token），因此敏感 Refresh Token 首选 HttpOnly Cookie。",
      "配套防护：给 Cookie 加 HttpOnly + Secure + SameSite=Lax/Strict；高危写操作额外加 CSRF Token 或校验 Origin/Referer；页面输出一律转义防 XSS。",
    ],
    followUpAngles: [
      "如果真的发生了 XSS，只给 Cookie 加 HttpOnly 就彻底安全了吗？攻击者还能做什么？",
      "SameSite=Lax 和 Strict 在从外部链接点回站内时体验有什么区别？",
      "用大白话说说 XSS 和 CSRF 的本质区别是什么？",
    ],
    pitfalls: [
      "把长期有效的 Refresh Token 直接明文存在 localStorage 里。",
      "混淆 XSS 与 CSRF，以为加了 CSRF Token 就能防 XSS。",
    ],
  },
  {
    id: "fs-core-node-cpu-blocking",
    title: "Node 单线程遇到大 JSON 解析或加密等 CPU 密集任务卡死服务怎么办？",
    category: "fullstack_core",
    difficulty: "hard",
    sourceType: "builtin",
    tags: ["Node.js", "Worker Threads", "性能", "阻塞"],
    prompt:
      "Node 某个接口同步解析大 JSON 把全站拖超时了，怎么解决？",
    targetAbility:
      "区分 I/O 异步与 CPU 同步阻塞，能合理选择 Worker Threads、任务分片或独立进程扩容。",
    answerSkeleton: [
      "根因：Node 的 I/O 靠底层异步驱动，但 JS 业务线程是单线程；同步解析大 JSON、正则回溯、同步加密或图片压缩会霸占主线程，让其他请求的回调和健康检查全排队超时。",
      "定位手段：通过 --cpu-prof 或火焰图找到耗时 >50ms 的同步长任务。",
      "改造方案：重计算放 Worker Threads（独立线程与堆内存，注意控制池大小防线程爆炸）或拆成独立微服务/队列异步处理；轻计算可用 setImmediate 分批让出事件循环。",
    ],
    followUpAngles: [
      "为什么把同步任务包进 async 函数里加个 await 还是会阻塞主线程？",
      "很小很快的计算任务也丢给 Worker Threads 为什么反而更慢？",
    ],
    pitfalls: [
      "误以为用了 async/await 就不会阻塞 CPU。",
      "在 Worker 里频繁小粒度 postMessage，序列化拷贝开销超过计算本身。",
    ],
  },
  {
    id: "fs-core-redis-cache-three-issues",
    title: "Redis 缓存穿透、击穿、雪崩有什么区别？各自怎么解？",
    category: "fullstack_core",
    difficulty: "medium",
    sourceType: "builtin",
    tags: ["Redis", "缓存穿透", "缓存击穿", "缓存雪崩", "AI 工程"],
    prompt:
      "整点抢购一到，数据库 CPU 直接打满，可能是哪类缓存故障？",
    targetAbility:
      "能一对一讲清三类缓存故障的触发机制与防线，并能迁移到 AI 结果缓存的 key 设计与失效策略。",
    answerSkeleton: [
      "穿透（查根本不存在的 key）：缓存和 DB 都没有，请求每次直打 DB → 用布隆过滤器拦截不存在的 key，或对空结果缓存一个短 TTL。",
      "击穿（单个热点 key 过期瞬间）：大量并发同时穿透到 DB → 加互斥锁只让 1 个请求回源重建，或用逻辑过期（后台异步刷新）。",
      "雪崩（大量 key 同时过期或 Redis 宕机）：TTL 加随机抖动错峰过期，叠加多级本地缓存、限流熔断与 Redis 高可用。",
      "AI 缓存注意点：缓存 key 必须包含模型版本、关键参数与输入 hash，模型升级或 prompt 改动时主动失效，避免返回过期答案。",
    ],
    followUpAngles: [
      "恶意用户每次构造不同的随机不存在 key 打进来，只靠「缓存空值」会不会把 Redis 内存打爆？",
      "布隆过滤器存在「误判为存在」的特性，会不会影响业务正确性？",
      "如果给 AI 热点 Prompt 做结果缓存，key 设计要注意什么？",
    ],
    pitfalls: [
      "把穿透、击穿、雪崩三个词混着说，解法张冠李戴。",
      "所有热点缓存设成一模一样的固定 TTL，整点同时过期造成雪崩。",
    ],
  },
  {
    id: "fs-core-stream-chat-race-condition",
    title: "快速切换会话或重发消息时，怎么防旧流式数据串进新会话？",
    category: "fullstack_core",
    difficulty: "hard",
    sourceType: "builtin",
    tags: ["竞态", "流式渲染", "AbortController", "会话切换"],
    prompt:
      "刚发消息就切到另一个会话，旧的流式回复串台了怎么防？",
    targetAbility:
      "能结合 AbortController 取消与 requestId/代际校验两道防线，彻底消灭异步流式状态串台。",
    answerSkeleton: [
      "问题本质：典型的异步竞态——旧请求的响应晚于新状态切换到达，回调直接写入当前共享 UI 状态造成串台。",
      "防线一（主动取消）：切走会话或重发时立即调用旧流的 AbortController.abort()，并通知后端中止上游生成，避免旧流继续吐字。",
      "防线二（归属校验）：每个请求绑定唯一 sessionId + requestId（或递增代际号），chunk 到达写入前必须校验当前活动 ID 是否匹配，不匹配直接丢弃，同时确保 finally 只清理属于本请求的 loading 状态。",
    ],
    followUpAngles: [
      "只用 if (currentSessionId === id) 判断、不调用 abort 取消旧请求会有什么隐患？",
      "如果用户切走会话 A 后又很快切回来，期望 A 还在后台继续生成，状态模型该怎么设计？",
    ],
    pitfalls: [
      "只比对会话 ID 不取消旧请求，导致后台还在消耗资源且重发同一会话时仍会串台。",
      "旧请求的 finally 无条件把 loading 设为 false，把新请求的加载状态提前关掉了。",
    ],
  },
  {
    id: "obs-sec-pii-secret-redaction",
    title: "调用外部 LLM 前怎么做 PII 与密钥脱敏，且需要时能安全还原？",
    category: "observability_security",
    difficulty: "hard",
    sourceType: "builtin",
    tags: ["PII 脱敏", "密钥安全", "LLM", "安全"],
    prompt:
      "用户输入里混着手机号和 API Key，发给外部模型前怎么脱敏？",
    targetAbility:
      "区分「绝对禁入的密钥」与「可还原占位符替换的 PII」，并覆盖日志、缓存、embedding 等旁路泄露面。",
    answerSkeleton: [
      "分级策略：API Key / 密码 / 私钥一律拦截或剔除，绝不发给模型（不是脱敏而是禁止进入上下文）；手机号、邮箱、身份证等业务 PII 用正则/NER 识别后替换为占位符（如 <PHONE_1>）。",
      "本地可还原：脱敏映射表只保留在服务端内存/本次请求作用域，模型返回结果后再在服务端把 <PHONE_1> 还原给当前授权用户，映射表绝不写进 prompt 或日志。",
      "旁路收口：除了主 prompt，Trace 日志、错误上报、缓存 key 和向量化 embedding 也必须走同一套脱敏管道，并在输出端做一次敏感信息回吐检测。",
    ],
    followUpAngles: [
      "如果模型把占位符 <PHONE_1> 改写成了「电话1」，导致还原失败怎么办？",
      "只用正则脱敏容易漏掉哪些 PII？和轻量本地 NER 模型怎么取舍？",
    ],
    pitfalls: [
      "把脱敏映射表顺手打进了调试日志，导致明文照样泄露。",
      "只给主对话 prompt 脱敏，忘了向量库 embedding 和 trace span 里还留着明文。",
    ],
  },
];
