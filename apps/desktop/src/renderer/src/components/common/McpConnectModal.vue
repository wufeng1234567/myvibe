<template>
  <div v-if="visible" class="modal-mask" @click.self="emit('close')">
    <div class="modal-card mcp-modal" role="dialog" aria-modal="true" aria-label="接入 DSH (MCP)">
      <div class="mcp-head">
        <h3>接入 DSH（MCP）</h3>
        <button type="button" class="btn btn-sm" @click="emit('close')">关闭</button>
      </div>

      <div v-if="loading" class="mcp-empty">正在读取本机路径…</div>
      <div v-else-if="!info || !info.available" class="mcp-warn">
        未找到 MCP 服务文件：<code>{{ info?.entryPath || "resources/mcp/dist/index.js" }}</code>
      </div>

      <template v-else>
        <div class="mcp-oneclick">
          <div class="mcp-oneclick-info">
            <div class="mcp-oneclick-title">
              {{ info.dshInstalled ? "检测到已接入 DSH" : info.dshDetected ? "一键写入 DSH 配置" : "未检测到本机 DSH 目录" }}
              <span v-if="info.dshInstalled" class="mcp-badge-ok">已接入</span>
            </div>
            <div class="mcp-oneclick-sub">
              自动写入并备份原配置，{{ info.bundled ? "内置运行时免装 Node.js；" : "" }}点完重启一下 DSH 即可使用。
            </div>
          </div>
          <button
            type="button"
            class="btn btn-primary"
            :disabled="installing"
            @click="onInstallToDsh"
          >
            {{ installing ? "写入中…" : info.dshInstalled ? "更新路径配置" : "一键接入 DSH" }}
          </button>
        </div>

        <div v-if="installResult" class="mcp-result" :class="installResult.ok ? 'is-ok' : 'is-err'">
          <template v-if="installResult.ok">
            已{{ installResult.action === "updated" ? "更新" : "写入" }}：<code>{{ installResult.configPath }}</code>
            <br />请完全退出并重新打开 DSH，就能在「连接器」里看到 <b>myvibe</b>。
          </template>
          <template v-else>
            写入失败：{{ installResult.error }}
          </template>
        </div>

        <details class="mcp-manual">
          <summary>手动填写参数（可选兜底）</summary>
          <div class="mcp-fields">
            <p class="mcp-steps">
              DSH → <b>连接器 → 添加 MCP 服务器</b> → 选 <b>「本地命令」</b>，复制下面几项后点保存：
            </p>
            <div class="mcp-row">
              <div class="mcp-label">名称</div>
              <div class="mcp-val">
                <code>{{ info.name }}</code>
                <button type="button" class="btn btn-sm" @click="copyText(info.name, '名称')">复制</button>
              </div>
            </div>
            <div class="mcp-row">
              <div class="mcp-label">命令</div>
              <div class="mcp-val">
                <code class="mcp-code-wrap">{{ info.command }}</code>
                <button type="button" class="btn btn-sm" @click="copyText(info.command, '命令')">复制</button>
              </div>
            </div>
            <div class="mcp-row">
              <div class="mcp-label">参数</div>
              <div class="mcp-val">
                <code class="mcp-code-wrap">{{ info.argsText }}</code>
                <button type="button" class="btn btn-sm" @click="copyText(info.argsText, '参数')">复制</button>
              </div>
            </div>
            <div class="mcp-row">
              <div class="mcp-label">环境变量</div>
              <div class="mcp-val">
                <pre class="mcp-pre">{{ info.envText }}</pre>
                <button type="button" class="btn btn-sm" @click="copyText(info.envText, '环境变量')">复制</button>
              </div>
            </div>
            <div class="mcp-foot">
              <span class="mcp-tip">
                {{ info.bundled ? "已内置运行时，免装 Node.js" : "开发模式：使用本机 Node" }}
              </span>
              <button type="button" class="btn btn-sm" @click="copyText(info.jsonSnippet, '完整 JSON 配置')">
                复制 JSON 配置
              </button>
            </div>
          </div>
        </details>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 「接入 DSH (MCP)」弹窗：默认提供零操作「一键接入 DSH」，下方折叠手动复制兜底。
 */
import { onBeforeUnmount, ref, watch } from "vue";
import type { McpConnectInfo, McpInstallToDshResult } from "../../../shared/updaterIpcContract.js";

const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{
  (e: "close"): void;
  (e: "notify", msg: string, isError?: boolean): void;
}>();

const loading = ref(false);
const installing = ref(false);
const info = ref<McpConnectInfo | null>(null);
const installResult = ref<McpInstallToDshResult | null>(null);

async function loadInfo(): Promise<void> {
  loading.value = true;
  try {
    info.value = await window.myvibe.getMcpConnectInfo();
  } catch (err) {
    emit("notify", `读取 MCP 路径失败：${err instanceof Error ? err.message : String(err)}`, true);
  } finally {
    loading.value = false;
  }
}

async function onInstallToDsh(): Promise<void> {
  if (installing.value) return;
  installing.value = true;
  installResult.value = null;
  try {
    const res = await window.myvibe.installMcpToDsh();
    installResult.value = res;
    if (res.ok) {
      emit("notify", res.action === "updated" ? "已更新 DSH 中的 MyVibe MCP 配置" : "已一键接入 DSH，重启 DSH 生效");
      await loadInfo();
    } else {
      emit("notify", `写入失败：${res.error || "未知错误"}`, true);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    installResult.value = { ok: false, action: "inserted", configPath: "", error: msg };
    emit("notify", `写入失败：${msg}`, true);
  } finally {
    installing.value = false;
  }
}

async function copyText(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    emit("notify", `已复制${label}`);
  } catch {
    emit("notify", `复制失败，请手动选中${label}`, true);
  }
}

function onKeyDown(e: KeyboardEvent): void {
  if (props.visible && e.key === "Escape") emit("close");
}

watch(
  () => props.visible,
  (open) => {
    if (open) {
      installResult.value = null;
      window.addEventListener("keydown", onKeyDown);
      void loadInfo();
    } else {
      window.removeEventListener("keydown", onKeyDown);
    }
  }
);

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeyDown);
});
</script>

<style scoped>
.mcp-modal {
  width: min(580px, calc(100vw - 32px));
  max-height: calc(100vh - 48px);
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 20px;
  background: var(--bg-canvas);
  color: var(--text-1);
  border: 1px solid var(--border-strong);
  border-radius: 12px;
}
.mcp-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.mcp-head h3 { margin: 0; font-size: 15px; }
.mcp-oneclick {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 14px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  flex-wrap: wrap;
}
.mcp-oneclick-info { flex: 1; min-width: 200px; display: flex; flex-direction: column; gap: 4px; }
.mcp-oneclick-title { font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 8px; }
.mcp-oneclick-sub { font-size: 12px; color: var(--text-2); line-height: 1.5; }
.mcp-badge-ok {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ok-bg);
  border: 1px solid var(--ok-border);
  color: var(--ok-text);
}
.mcp-result { font-size: 12px; line-height: 1.6; padding: 10px 12px; border-radius: 8px; word-break: break-all; }
.mcp-result.is-ok { background: var(--ok-bg); border: 1px solid var(--ok-border); color: var(--ok-text); }
.mcp-result.is-err { background: var(--danger-bg); border: 1px solid var(--danger-border); color: var(--danger-text); }
.mcp-manual { border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; }
.mcp-manual summary { cursor: pointer; font-size: 12.5px; color: var(--text-2); user-select: none; }
.mcp-steps { margin: 10px 0 6px; font-size: 12px; line-height: 1.6; color: var(--text-2); }
.mcp-fields { display: flex; flex-direction: column; gap: 8px; }
.mcp-row { display: flex; flex-direction: column; gap: 4px; }
.mcp-label { font-size: 12px; font-weight: 600; color: var(--text-2); }
.mcp-val {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
}
.mcp-val code, .mcp-pre {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-1);
  user-select: text;
}
.mcp-code-wrap { word-break: break-all; white-space: pre-wrap; }
.mcp-pre { white-space: pre-wrap; word-break: break-all; }
.mcp-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-top: 6px; border-top: 1px solid var(--border); flex-wrap: wrap; }
.mcp-tip { font-size: 12px; color: var(--text-2); }
.mcp-empty, .mcp-warn { font-size: 12.5px; padding: 10px 12px; border-radius: 8px; background: var(--bg-subtle); color: var(--text-2); }
.mcp-warn { border: 1px solid var(--warn-border); background: var(--warn-bg); color: var(--warn-text); word-break: break-all; }
</style>
