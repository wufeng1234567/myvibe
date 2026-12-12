<template>
  <form
    class="persona-rule-form"
    :class="inline ? 'persona-rule-form-inline' : 'persona-item-card'"
    @submit.prevent="submit"
    @keydown="handleKeydown"
  >
    <div class="persona-form-row-2">
      <select v-model="draft.dimension" class="select persona-form-select">
        <option v-for="opt in DIMENSION_OPTIONS" :key="opt.value" :value="opt.value">
          {{ opt.label }}
        </option>
      </select>
      <div class="persona-form-scope-wrap">
        <select v-model="draft.scopePreset" class="select persona-form-select">
          <option v-for="opt in SCOPE_OPTIONS" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
        <input
          v-if="draft.scopePreset === '__custom__'"
          v-model="draft.customScope"
          class="input input-compact"
          placeholder="如 stack:electron"
        />
      </div>
    </div>
    <input
      ref="ruleInputRef"
      v-model="draft.rule"
      class="input input-compact"
      placeholder="规则正文 *（必填，简洁可执行的开发习惯）"
    />
    <div class="persona-form-row-2">
      <input
        v-model="draft.when"
        class="input input-compact"
        placeholder="触发条件（可选，如：设计按钮文案时）"
      />
      <input
        v-model="draft.dont"
        class="input input-compact"
        placeholder="明确反例（可选，如：禁冗长说明）"
      />
    </div>
    <div class="persona-form-footer">
      <label class="persona-pin-check">
        <input v-model="draft.pinned" type="checkbox" />
        <span>常驻置顶</span>
      </label>
      <div class="persona-form-btns">
        <button type="button" class="btn btn-sm persona-compact-btn" @click="emit('cancel')">取消</button>
        <button
          type="submit"
          class="btn btn-primary btn-sm persona-compact-btn"
          :disabled="saving || !draft.rule.trim()"
        >
          保存规则
        </button>
      </div>
    </div>
  </form>
</template>

<script setup lang="ts">
/**
 * 画像规则内联表单（新增 / 编辑共用）：
 * - 草稿由组件内部持有（`v-if` 挂载即以 `seed` 初始化，卸载即丢弃，无需外部重置）
 * - Esc 取消、Ctrl/Cmd+Enter 或 Ctrl/Cmd+S 提交；挂载后自动聚焦规则正文
 * - 保存动作通过 `submit` 事件交还父级执行 IPC
 */
import type { PersonaProfileItem } from "@myvibe/core";
import { nextTick, onMounted, reactive, ref } from "vue";
import {
  DIMENSION_OPTIONS,
  SCOPE_OPTIONS,
  createRuleDraft,
  type RuleFormDraft
} from "./personaFormatters.js";

const props = defineProps<{
  /** 编辑时传入已有规则；新增时留空 */
  seed?: Partial<PersonaProfileItem>;
  /** 嵌入规则卡片内的无边框样式 */
  inline?: boolean;
  saving: boolean;
}>();

const emit = defineEmits<{
  (e: "submit", draft: RuleFormDraft): void;
  (e: "cancel"): void;
}>();

const draft = reactive<RuleFormDraft>(createRuleDraft(props.seed));
const ruleInputRef = ref<HTMLInputElement | null>(null);

function submit() {
  if (props.saving) return;
  emit("submit", { ...draft });
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    emit("cancel");
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && (e.key === "Enter" || e.key.toLowerCase() === "s")) {
    e.preventDefault();
    e.stopPropagation();
    submit();
  }
}

onMounted(() => {
  void nextTick(() => ruleInputRef.value?.focus());
});
</script>

<style scoped src="./personaPaneShared.css"></style>
<style scoped>
.persona-rule-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--bg-sidebar);
  border-color: var(--border-strong);
}

.persona-rule-form-inline {
  padding: 0;
  border: none;
  background: transparent;
}

.persona-form-row-2 {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
}

/* 必须位于基础规则之后，窄容器下才能真正折叠为单列 */
@container (max-width: 430px) {
  .persona-form-row-2 {
    grid-template-columns: minmax(0, 1fr);
  }
}

.persona-form-scope-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.persona-form-select {
  height: 30px;
  padding: 3px 8px;
  font-size: 12px;
}

.persona-form-scope-wrap .persona-form-select {
  flex: 1;
  min-width: 0;
}

.persona-form-scope-wrap .input-compact {
  flex: 1;
  min-width: 0;
}

.persona-form-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.persona-pin-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-2);
  cursor: pointer;
  user-select: none;
}

.persona-pin-check input {
  accent-color: var(--btn-ink);
  cursor: pointer;
}

.persona-form-btns {
  display: flex;
  align-items: center;
  gap: 6px;
}
</style>
