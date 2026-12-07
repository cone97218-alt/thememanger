<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  getChildTags,
  getRootTags,
  getTagAncestry,
  getTagThemeCount,
  reorderTags,
} from '../store/appStore';

const activeTagId = defineModel<string>({ required: true });

const draggingTagId = ref<string | null>(null);
const dragOverTagId = ref<string | null>(null);

const rootTags = computed(() => getRootTags());

const activeAncestry = computed(() => {
  if (!activeTagId.value || activeTagId.value === '__untagged__') return [];
  return getTagAncestry(activeTagId.value);
});

const activeRootId = computed(() => activeAncestry.value[0]?.id || '');

const currentSubtags = computed(() => {
  if (!activeTagId.value || activeTagId.value === '__untagged__') return [];
  return getChildTags(activeTagId.value);
});

function onTagDragStart(tagId: string, ev: DragEvent) {
  draggingTagId.value = tagId;
  if (ev.dataTransfer) {
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', tagId);
  }
}

function onTagDragOver(tagId: string) {
  if (draggingTagId.value && draggingTagId.value !== tagId) {
    dragOverTagId.value = tagId;
  }
}

function onTagDrop(targetTagId: string) {
  if (draggingTagId.value && draggingTagId.value !== targetTagId) {
    reorderTags(draggingTagId.value, targetTagId);
  }
  draggingTagId.value = null;
  dragOverTagId.value = null;
}

function onTagDragEnd() {
  draggingTagId.value = null;
  dragOverTagId.value = null;
}

function handleClickRootTag(tagId: string) {
  activeTagId.value = activeTagId.value === tagId ? '' : tagId;
}

function handleClickSubTag(tagId: string) {
  if (activeTagId.value === tagId) {
    const chain = activeAncestry.value;
    activeTagId.value = chain.length > 1 ? chain[chain.length - 2].id : '';
  } else {
    activeTagId.value = tagId;
  }
}
</script>

<template>
  <div v-if="rootTags.length > 0" class="tc-tags-section">
    <div class="tc-tags-row">
      <button
        type="button"
        class="tc-tag-chip"
        :class="{ active: activeTagId === '' }"
        @click="activeTagId = ''"
      >
        全部
      </button>
      <button
        v-for="tag in rootTags"
        :key="tag.id"
        type="button"
        class="tc-tag-chip"
        :class="{
          active: activeRootId === tag.id,
          'drag-over': dragOverTagId === tag.id,
        }"
        draggable="true"
        @dragstart="onTagDragStart(tag.id, $event)"
        @dragover.prevent="onTagDragOver(tag.id)"
        @drop.prevent="onTagDrop(tag.id)"
        @dragend="onTagDragEnd"
        @click="handleClickRootTag(tag.id)"
      >
        <span>{{ tag.name }}</span>
        <span class="tc-tag-num">{{ getTagThemeCount(tag.id) }}</span>
      </button>
      <button
        type="button"
        class="tc-tag-chip"
        :class="{ active: activeTagId === '__untagged__' }"
        @click="activeTagId = activeTagId === '__untagged__' ? '' : '__untagged__'"
      >
        未分类
      </button>
    </div>

    <div
      v-if="activeAncestry.length > 0 && (currentSubtags.length > 0 || activeAncestry.length > 1)"
      class="tc-breadcrumb"
    >
      <button type="button" class="tc-crumb" @click="activeTagId = ''">
        <i class="fa-solid fa-house"></i>
      </button>
      <template v-for="(node, idx) in activeAncestry" :key="node.id">
        <i class="fa-solid fa-angle-right tc-crumb-sep"></i>
        <button
          type="button"
          class="tc-crumb"
          :class="{ active: idx === activeAncestry.length - 1 }"
          @click="activeTagId = node.id"
        >
          {{ node.name }}
        </button>
      </template>
    </div>

    <div v-if="currentSubtags.length > 0" class="tc-tags-row tc-subtags-row">
      <button
        v-for="sub in currentSubtags"
        :key="sub.id"
        type="button"
        class="tc-tag-chip sub"
        :class="{
          active: activeTagId === sub.id,
          'drag-over': dragOverTagId === sub.id,
        }"
        draggable="true"
        @dragstart="onTagDragStart(sub.id, $event)"
        @dragover.prevent="onTagDragOver(sub.id)"
        @drop.prevent="onTagDrop(sub.id)"
        @dragend="onTagDragEnd"
        @click="handleClickSubTag(sub.id)"
      >
        <span>{{ sub.name }}</span>
        <span class="tc-tag-num">{{ getTagThemeCount(sub.id) }}</span>
      </button>
    </div>
  </div>
</template>
