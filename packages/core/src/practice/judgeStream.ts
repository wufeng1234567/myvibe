/**
 * 「古法编程」(`practice`) 判题沙箱零依赖运行时共用原语：
 * - 零外部与 `@myvibe/core` 运行时依赖，供隔离 Worker、函数跑子进程及父进程调度器共用
 * - 提供 UTF-8 码点边界安全截断、值预览格式化、隐藏用例错误脱敏及跨平台子进程树强杀
 */
import { execFile, type ChildProcess } from "node:child_process";
import { inspect } from "node:util";

/** 需在沙箱运行前剥离的 Node `process` 底层原生模块加载属性 */
export const PROCESS_BUILTIN_PROPS = ["getBuiltinModule", "binding", "_linkedBinding", "dlopen", "mainModule"] as const;

export const MAX_CASE_STREAM_BYTES = 16 * 1024;
export const MAX_TOTAL_STREAM_BYTES = 64 * 1024;
export const MAX_VALUE_PREVIEW_LEN = 240;
const TRUNCATED_SUFFIX = "\n...[truncated]";

/** 单条测试用例执行结果（供 `node_script` 与子进程函数判题共用） */
export interface CaseExecOutcome {
  passed: boolean;
  failureKind?: "wrong_answer" | "runtime_error" | "timeout";
  actualPreview?: string;
  expectedPreview?: string;
  stdout?: string;
  stderr?: string;
  errorMessage?: string;
}

/** 格式化未知异常为简洁错误文本 */
export const formatErr = (err: unknown): string => (err instanceof Error ? err.message || err.name : String(err));

/** 截断生成判题实测/预期值预览字符串，保留 `-0` 与常见集合/对象结构 */
export function formatValuePreview(value: unknown): string {
  let text: string;
  if (value === undefined) text = "undefined";
  else if (typeof value === "string") text = JSON.stringify(value);
  else if (typeof value === "number" || typeof value === "boolean" || value === null) text = Object.is(value, -0) ? "-0" : String(value);
  else text = inspect(value, { depth: 4, maxArrayLength: 20, maxStringLength: 160, breakLength: Infinity, compact: true });
  return text.length > MAX_VALUE_PREVIEW_LEN ? `${text.slice(0, MAX_VALUE_PREVIEW_LEN - 3)}...` : text;
}

/** 对隐藏用例失败信息脱敏，避免泄露隐藏输入、预期或堆栈 */
export function redactHiddenErrorMessage(kind: CaseExecOutcome["failureKind"]): string {
  if (kind === "timeout") return "隐藏用例执行超时";
  if (kind === "runtime_error") return "隐藏用例运行时异常";
  return "隐藏用例未通过（输出与预期不符）";
}

/** 强杀沙箱子进程及其衍生进程树（Windows 等待 `taskkill /T /F`，POSIX 同组 `SIGKILL`） */
export function killScriptChildTree(child: ChildProcess): Promise<void> {
  child.stdout?.destroy();
  child.stderr?.destroy();
  const pid = child.pid;
  if (process.platform === "win32" && typeof pid === "number" && pid > 0) {
    return new Promise<void>((resolve) => {
      let done = false;
      const settle = (): void => {
        if (done) return;
        done = true;
        clearTimeout(safetyTimer);
        resolve();
      };
      // Windows 必须等 taskkill 先遍历并强杀整棵进程树后再兜底 SIGKILL，防止主进程先死导致孙进程孤儿锁目录
      const safetyTimer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
        settle();
      }, 800);
      safetyTimer.unref?.();
      try {
        execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 4000 }, () => {
          try { child.kill("SIGKILL"); } catch { /* ignore */ }
          settle();
        }).unref?.();
      } catch {
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
        settle();
      }
    });
  }
  // POSIX 保持 detached: false（同属 worker 进程组），仅杀当前子进程以免误伤或漏杀孙进程
  try { child.kill("SIGKILL"); } catch { /* ignore */ }
  return Promise.resolve();
}

/** 将 UTF-8 Buffer 切片到不超过 maxBytes 的最后一个完整码点边界 */
function sliceUtf8Complete(buf: Buffer, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (buf.length <= maxBytes) return buf.toString("utf8");
  let end = maxBytes;
  // UTF-8 续字节高两位恒为 10xxxxxx，回退到被截断多字节字符的首字节位置即可完整剔除残片
  while (end > 0 && ((buf[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
  }
  return end > 0 ? buf.subarray(0, end).toString("utf8") : "";
}

/** 按 UTF-8 字节上限安全追加文本，超出时在码点边界截断并附加截断提示 */
export function appendUtf8Capped(cur: string, chunk: string, maxBytes: number): string {
  if (!chunk) return cur;
  const curBytes = Buffer.byteLength(cur, "utf8");
  if (curBytes >= maxBytes) return cur;
  const rem = maxBytes - curBytes;
  const buf = Buffer.from(chunk, "utf8");
  if (buf.length <= rem) return cur + chunk;
  return `${cur}${sliceUtf8Complete(buf, rem)}${TRUNCATED_SUFFIX}`;
}
