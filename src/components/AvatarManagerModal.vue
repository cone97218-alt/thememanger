<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { appStore } from '../store/appStore';
import {
  getCharacters,
  getCurrentCharacter,
  onSTEvent,
  type CharacterBrief,
} from '../bridge/st-api';
import AvatarGalleryTab from './AvatarGalleryTab.vue';
import AvatarStyleTab from './AvatarStyleTab.vue';

const activeTab = ref<'gallery' | 'style'>('gallery');
const characters = ref<CharacterBrief[]>([]);
const currentChar = ref<CharacterBrief | null>(null);

function syncActiveCharacter() {
  characters.value = getCharacters();
  currentChar.value = getCurrentCharacter();
}

let unsubChatChanged: (() => void) | null = null;

onMounted(() => {
  unsubChatChanged = onSTEvent('CHAT_CHANGED', syncActiveCharacter);
});

onBeforeUnmount(() => {
  unsubChatChanged?.();
});

watch(
  () => appStore.showAvatarModal,
  (open) => {
    if (open) {
      syncActiveCharacter();
    }
  },
  { immediate: true },
);

function close() {
  appStore.showAvatarModal = false;
}
</script>

<template>
  <div v-if="appStore.showAvatarModal" class="tc-modal-mask" @click.self="close">
    <div class="tc-modal">
      <div class="tc-modal-header">
        <div class="tc-modal-title">
          <i class="fa-solid fa-user-pen"></i>
          <span>头像管理</span>
        </div>
        <button type="button" class="tc-icon-btn" title="关闭" @click="close">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>

      <div class="tc-tabs">
        <button
          type="button"
          class="tc-tab"
          :class="{ active: activeTab === 'gallery' }"
          @click="activeTab = 'gallery'"
        >
          <i class="fa-solid fa-images"></i>
          <span>图库</span>
        </button>
        <button
          type="button"
          class="tc-tab"
          :class="{ active: activeTab === 'style' }"
          @click="activeTab = 'style'"
        >
          <i class="fa-solid fa-crop-simple"></i>
          <span>样式与裁剪</span>
        </button>
      </div>

      <div class="tc-modal-body">
        <AvatarGalleryTab v-if="activeTab === 'gallery'" :current-char="currentChar" />
        <AvatarStyleTab
          v-else
          :characters="characters"
          :current-char="currentChar"
        />
      </div>
    </div>
  </div>
</template>
