<template>
  <!-- Excel / CSV 多工作表数据网格（自动切至命中工作表并高亮单元格） -->
  <div class="sheet-stage">
    <div v-if="sheets.length > 1" class="file-tabs" style="margin-bottom: 8px">
      <button
        v-for="(sh, idx) in sheets"
        :key="sh.name"
        type="button"
        class="file-tab"
        :class="{ active: activeSheetIdx === idx }"
        @click="emit('update:activeSheetIdx', idx)"
      >
        {{ sh.name }}
      </button>
    </div>
    <div v-if="currentSheet && (currentSheet.rows.length > 0 || currentSheet.charts?.length)" class="sheet-table-wrap">
      <!-- Excel 工作表内嵌统计图表画廊（柱状图/折线图/饼图/面积图/散点图矢量渲染） -->
      <div v-if="currentSheet.charts && currentSheet.charts.length > 0" class="sheet-charts-grid">
        <div
          v-for="(ch, cIdx) in currentSheet.charts"
          :key="`${ch.title}-${cIdx}`"
          class="sheet-chart-card"
          v-html="ch.svg"
        />
      </div>
      <table v-if="currentSheet.rows.length > 0" class="sheet-table">
        <thead>
          <tr>
            <th class="sheet-row-idx">#</th>
            <th v-for="(_, cIdx) in currentSheet.rows[0]" :key="cIdx">
              {{ toColumnLetters(cIdx) }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, rIdx) in currentSheet.rows" :key="rIdx">
            <td class="sheet-row-idx">{{ rIdx + 1 }}</td>
            <template v-for="(cell, cIdx) in row" :key="cIdx">
              <td
                v-if="!isMergedCoveredCell(rIdx, cIdx)"
                :rowspan="getMergeSpan(rIdx, cIdx)?.rowspan"
                :colspan="getMergeSpan(rIdx, cIdx)?.colspan"
                :class="{ 'merged-cell': Boolean(getMergeSpan(rIdx, cIdx)) }"
              >
                {{ cell }}
              </td>
            </template>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else class="inline-preview-box empty-inline-hint">当前工作表为空</div>
  </div>
</template>

<script setup lang="ts">
/**
 * 文件台电子表格查看器：
 * - 多工作表页签切换（页签索引由父组件持有，便于命中搜索词时自动切换）
 * - Excel 内嵌图表矢量画廊
 * - 基于合并单元格索引还原真实 `rowspan` / `colspan` 表格
 * 根节点即高亮宿主（`.sheet-stage`），父组件通过函数 ref 取其 `$el` 做 DOM 高亮。
 */
import type { VaultFileDetail } from "@myvibe/core";
import { computed } from "vue";

type VaultSheet = NonNullable<NonNullable<VaultFileDetail["preview"]>["sheets"]>[number];

const props = defineProps<{
  sheets: VaultSheet[];
  activeSheetIdx: number;
}>();

const emit = defineEmits<{
  (e: "update:activeSheetIdx", idx: number): void;
}>();

const currentSheet = computed<VaultSheet | null>(
  () => props.sheets[props.activeSheetIdx] || props.sheets[0] || null
);

/** 构建当前工作表的合并单元格索引，实现真实跨行跨列 `rowspan` / `colspan` 表格还原 */
const sheetMergeIndex = computed(() => {
  const anchors = new Map<string, { rowspan: number; colspan: number }>();
  const covered = new Set<string>();
  const merges = currentSheet.value?.merges || [];
  for (const m of merges) {
    anchors.set(`${m.r}:${m.c}`, { rowspan: m.rowspan, colspan: m.colspan });
    for (let r = m.r; r < m.r + m.rowspan; r += 1) {
      for (let c = m.c; c < m.c + m.colspan; c += 1) {
        if (r === m.r && c === m.c) continue;
        covered.add(`${r}:${c}`);
      }
    }
  }
  return { anchors, covered };
});

function isMergedCoveredCell(rIdx: number, cIdx: number): boolean {
  return sheetMergeIndex.value.covered.has(`${rIdx}:${cIdx}`);
}

function getMergeSpan(rIdx: number, cIdx: number): { rowspan: number; colspan: number } | undefined {
  return sheetMergeIndex.value.anchors.get(`${rIdx}:${cIdx}`);
}

/** 0 基列号转 Excel 列字母（0 → A，26 → AA） */
function toColumnLetters(index: number): string {
  let n = index + 1;
  let letters = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}
</script>
