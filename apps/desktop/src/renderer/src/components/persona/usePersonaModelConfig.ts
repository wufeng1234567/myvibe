/**
 * 画像提炼模型配置组合式：
 * - 维护网关文本模型目录（SWR 缓存首帧）、本地提炼模型 / 推理档位选择
 * - 切换模型 / 档位时通过壳层注入的 `patchConfig` 持久化，并保持与 AI 网关配置同步
 */
import type { AiGatewayConfig, GatewayModelInfo, PersonaOverview } from "@myvibe/core";
import { computed, ref, watch, type Ref } from "vue";
import { runWithErrorToast } from "../../utils/errorToast.js";
import { toIpcPlain } from "../../utils/ipcPlain.js";
import {
  findModelShortName,
  formatReasoningLevel,
  resolveEffectiveModelEffort
} from "../../utils/modelFormat.js";
import { getCachedGatewayCatalog, warmGatewayCatalog } from "../../utils/workbenchSwrStore.js";

export interface PersonaModelConfigDeps {
  overview: Ref<PersonaOverview | null>;
  notify: (msg: string, isError?: boolean) => void;
  patchConfig: (patch: Record<string, unknown>, okMsg?: string) => Promise<void>;
}

export function usePersonaModelConfig(deps: PersonaModelConfigDeps) {
  const { overview, notify, patchConfig } = deps;

  const initialGatewayCatalog = getCachedGatewayCatalog();
  const aiConfig = ref<AiGatewayConfig | null>(null);
  const textModels = ref<GatewayModelInfo[]>(initialGatewayCatalog?.ok ? initialGatewayCatalog.models : []);
  const localReflectionModel = ref("");
  const localPersonaEffort = ref("");

  const effectivePersonaModelId = computed(
    () => localReflectionModel.value || aiConfig.value?.defaultTextModel || ""
  );
  const activePersonaModelObj = computed(
    () => textModels.value.find((m) => m.id === effectivePersonaModelId.value) || null
  );

  watch(
    [() => overview.value?.config.reflectionModel, activePersonaModelObj, aiConfig],
    ([cfgModel, modelObj, cfg]) => {
      if (cfgModel !== undefined) localReflectionModel.value = cfgModel || "";
      localPersonaEffort.value = resolveEffectiveModelEffort(modelObj, cfg);
    },
    { immediate: true, deep: true }
  );

  /** 静默刷新网关模型目录（失败忽略） */
  function refreshGatewayCatalog(): void {
    void warmGatewayCatalog()
      .then((cat) => {
        if (cat?.ok) textModels.value = cat.models;
      })
      .catch(() => {});
  }

  async function changeReflectionModel(modelId: string) {
    localReflectionModel.value = modelId;
    await patchConfig(
      { reflectionModel: modelId },
      modelId
        ? `已切换画像分析模型：${findModelShortName(modelId, textModels.value)}`
        : "画像分析已设为跟随默认文本"
    );
  }

  async function changePersonaEffort(level: string) {
    const modelId = activePersonaModelObj.value?.id;
    if (!modelId) return;
    localPersonaEffort.value = level;
    if (aiConfig.value) {
      aiConfig.value = {
        ...aiConfig.value,
        modelReasoningEfforts: { ...(aiConfig.value.modelReasoningEfforts || {}), [modelId]: level }
      };
    }
    const saved = await runWithErrorToast(notify, () =>
      window.myvibe.saveAiConfig(toIpcPlain({ modelReasoningEfforts: { [modelId]: level } }))
    );
    if (saved) {
      aiConfig.value = saved;
      localPersonaEffort.value = resolveEffectiveModelEffort(activePersonaModelObj.value, saved);
      notify(`已保留画像模型思考强度：${formatReasoningLevel(localPersonaEffort.value)}`);
    }
  }

  return {
    aiConfig,
    textModels,
    localReflectionModel,
    localPersonaEffort,
    activePersonaModelObj,
    refreshGatewayCatalog,
    changeReflectionModel,
    changePersonaEffort
  };
}
