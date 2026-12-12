/**
 * 本机 Git 项目（旁路目录自动发现）列表的共享缓存：
 * 「从项目选文件」提取面板与「投递到项目」弹层共用同一份数据，避免重复发现。
 */
import type { DiscoveredGitRepo } from "@myvibe/core";
import { ref } from "vue";

const localGitRepos = ref<DiscoveredGitRepo[]>([]);

/** 读取（并按需加载）本机 Git 项目列表；`ensureLoaded` 仅在列表为空时触发发现，失败静默 */
export function useLocalGitRepos() {
  async function ensureLoaded(): Promise<void> {
    if (localGitRepos.value.length > 0) return;
    try {
      const repos = await window.myvibe.listLocalGitRepos();
      if (Array.isArray(repos)) localGitRepos.value = repos;
    } catch {
      // 忽略自动发现异常
    }
  }
  return { localGitRepos, ensureLoaded };
}
