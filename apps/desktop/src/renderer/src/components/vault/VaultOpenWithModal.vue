<template>
  <div v-if="visible" class="modal-mask" @click.self="$emit('close')">
    <div class="modal-card">
      <div class="section-bar" style="margin-bottom: 12px">
        <h3 style="margin: 0; font-size: 15px">选择打开应用</h3>
        <span v-if="ext" class="badge">{{ ext }}</span>
      </div>

      <div v-if="openers.length > 0" class="opener-list">
        <div v-for="app in openers" :key="app.appPath" class="opener-row">
          <button type="button" class="opener-main-btn" @click="$emit('open-with-app', app.appPath)">
            <LineIcon name="app-window" :size="15" />
            <div class="opener-info">
              <div class="opener-name">{{ app.appName }}</div>
              <div class="opener-path">{{ app.appPath }}</div>
            </div>
          </button>
          <button
            v-if="ext"
            type="button"
            class="chip"
            :class="{ active: isDefaultForCurrentExt(app) }"
            @click="$emit('toggle-default', isDefaultForCurrentExt(app) ? null : app.appPath)"
          >
            {{ isDefaultForCurrentExt(app) ? '当前默认' : '设为默认' }}
          </button>
        </div>
      </div>

      <div class="opener-actions">
        <button v-if="isElectron" type="button" class="btn btn-primary" @click="$emit('pick-custom-app')">
          <LineIcon name="plus" :size="14" />
          <span>浏览选择本地程序...</span>
        </button>
        <button type="button" class="btn" @click="$emit('open-system-dialog')">
          <LineIcon name="external" :size="14" />
          <span>系统打开方式面板</span>
        </button>
        <button type="button" class="btn" @click="$emit('open-system-default')">系统默认关联</button>
        <button type="button" class="btn" style="margin-left: auto" @click="$emit('close')">关闭</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 自由选择打开软件弹窗：
 * 支持一键调用已登记软件、为特定后缀固定首选软件、浏览任意 `.exe` 或唤起系统打开方式面板。
 */
import type { CustomOpenerApp } from "@myvibe/core";
import LineIcon from "../icons/LineIcon.vue";

const isElectron = window.myvibe.isElectron !== false;

const props = defineProps<{
  visible: boolean;
  ext: string;
  openers: CustomOpenerApp[];
}>();

defineEmits<{
  (e: "close"): void;
  (e: "open-with-app", appPath: string): void;
  (e: "pick-custom-app"): void;
  (e: "open-system-dialog"): void;
  (e: "open-system-default"): void;
  (e: "toggle-default", appPath: string | null): void;
}>();

function isDefaultForCurrentExt(app: CustomOpenerApp): boolean {
  const clean = props.ext.trim().toLowerCase();
  if (!clean) return false;
  return app.defaultForExts.includes(clean.startsWith(".") ? clean : `.${clean}`);
}
</script>
