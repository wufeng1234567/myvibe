<template>
  <div v-if="images.length > 0" class="md-editor-img-bar">
    <span class="md-editor-img-label">
      <LineIcon name="file-image" :size="13" />
      <span>插图 ({{ images.length }})</span>
    </span>
    <div class="md-editor-img-list">
      <div
        v-for="(item, idx) in images"
        :key="`${idx}-${item.rawTarget}`"
        class="md-editor-img-chip"
      >
        <button
          type="button"
          class="md-editor-img-thumb"
          :data-tip="item.previewSrc ? '点击放大查看原图' : '暂未加载到预览图'"
          :disabled="!item.previewSrc"
          @click.stop="openPreview(idx)"
        >
          <img v-if="item.previewSrc" :src="item.previewSrc" :alt="item.alt" draggable="false" />
          <LineIcon v-else name="file-image" :size="14" />
        </button>
        <button
          type="button"
          class="md-editor-img-meta"
          :data-tip="`定位到正文：${item.alt}`"
          @click="$emit('locate', item)"
        >
          <span class="md-editor-img-name">#{{ idx + 1 }} {{ item.alt }}</span>
          <span class="md-editor-img-sub">{{ item.metaLabel }}</span>
        </button>
        <button
          type="button"
          class="md-editor-img-del"
          data-tip="从正文移除该图"
          aria-label="移除插图"
          @click.stop="$emit('remove', item)"
        >
          <LineIcon name="x" :size="12" />
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Markdown 编辑态紧凑插图缩略图栏：
 * - 点击缩略图直接调用全局图片灯箱看原图并联动多图切换
 * - 点击图文标题定位到正文对应行，点击右侧关闭图标可安全移除该插图
 */
import { openGlobalLightbox, type LightboxImageItem } from "../../utils/lightboxBus.js";
import type { MarkdownEditorImageItem } from "../../utils/markdownImageCodec.js";
import LineIcon from "../icons/LineIcon.vue";

const props = defineProps<{
  images: MarkdownEditorImageItem[];
}>();

defineEmits<{
  (e: "locate", item: MarkdownEditorImageItem): void;
  (e: "remove", item: MarkdownEditorImageItem): void;
}>();

function openPreview(clickedIdx: number) {
  const target = props.images[clickedIdx];
  if (!target?.previewSrc) return;
  const playable = props.images.filter((item) => Boolean(item.previewSrc));
  if (playable.length === 0) return;

  const lightboxItems: LightboxImageItem[] = playable.map((item) => ({
    src: item.previewSrc,
    title: item.alt,
    sub: item.metaLabel
  }));
  const activeIdx = Math.max(0, playable.indexOf(target));
  openGlobalLightbox(lightboxItems, activeIdx);
}
</script>
