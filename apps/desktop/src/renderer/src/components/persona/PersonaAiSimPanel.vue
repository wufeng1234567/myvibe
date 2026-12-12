<template>
  <!-- 视图 2：AI 视角动态路由模拟器 -->
  <div class="persona-ai-sim">
    <div class="persona-sim-bar">
      <input
        :value="intent"
        class="input"
        placeholder="模拟提问场景（如：写一个可折叠日志列表并提交 git...）"
        @input="emit('update:intent', ($event.target as HTMLInputElement).value)"
      />
      <span class="tip-anchor" data-tip="可选模拟目标项目，触发技术栈专项规则">
        <select v-model="cwdProxy" class="toolbar-select">
          <option value="">通用环境（不限项目）</option>
          <option v-for="repo in repos" :key="repo.path" :value="repo.path">
            {{ repo.name }}
          </option>
        </select>
      </span>
    </div>

    <div class="persona-sim-block">
      <div class="persona-sim-head">
        <strong>常驻底线层 · L0 Charter（每次启动会话必带）</strong>
        <span class="badge">
          {{ l0Preview?.l0Count || 0 }} 条规则 · 约 {{ l0Preview?.estimatedTokens || 0 }} tokens
        </span>
      </div>
      <pre class="persona-trace-pre">{{ l0Preview?.promptBlock || "（暂无常驻底线规则）" }}</pre>
    </div>

    <div class="persona-sim-block">
      <div class="persona-sim-head">
        <strong>任务动态召回层 · L1 Routed（仅按当前提问与项目过滤注入）</strong>
        <span class="badge">
          匹配域：{{ (l1Preview?.matchedDomains || []).join(", ") || "通用" }}
          <template v-if="l1Preview?.matchedStacks?.length">· 栈：{{ l1Preview.matchedStacks.join(", ") }}</template>
          · 约 {{ l1Preview?.estimatedTokens || 0 }} tokens
        </span>
      </div>
      <pre class="persona-trace-pre">{{ l1Preview?.promptBlock || "（暂无匹配的动态规则）" }}</pre>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 「AI 视角」模拟器面板：展示 L0 常驻层与 L1 动态召回层的编译预览。
 * 模拟提问与目标项目由壳层持有；输入变化 emit 给壳层做防抖重算。
 */
import type { CompiledPersonaContext, DiscoveredGitRepo } from "@myvibe/core";
import { computed } from "vue";

const props = defineProps<{
  intent: string;
  cwd: string;
  repos: DiscoveredGitRepo[];
  l0Preview: CompiledPersonaContext | null;
  l1Preview: CompiledPersonaContext | null;
}>();

const emit = defineEmits<{
  (e: "update:intent", v: string): void;
  (e: "update:cwd", v: string): void;
}>();

const cwdProxy = computed({
  get: () => props.cwd,
  set: (v: string) => emit("update:cwd", v)
});
</script>
