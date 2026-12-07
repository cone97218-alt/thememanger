<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { appStore } from '../store/appStore';
import { getPowerUser, onSTEvent, type CharacterBrief } from '../bridge/st-api';
import { getMainDoc, getMainWin, showToast } from '../bridge/host';
import { triggerReplaceCharacterAvatar, triggerReplaceUserAvatar } from '../features/avatarStyle';
import {
  deleteGalleryImageBlob,
  preloadCharacterGallery,
  resolveGalleryItemUrl,
  saveGalleryImageBlob,
} from '../features/avatarGallery';
import type { AvatarGalleryItem } from '../types';

const props = defineProps<{
  currentChar: CharacterBrief | null;
}>();

const targetType = ref<'char' | 'user'>('char');
const showUrlBar = ref(false);
const urlInput = ref('');
const isCheckingUrl = ref(false);
const brokenItemIds = ref<Set<string>>(new Set());
const origImgBroken = ref(false);
const avatarBustVersion = ref(Date.now());
const galleryFileInput = ref<HTMLInputElement | null>(null);

const isGalleryBatch = ref(false);
const selectedGalleryIds = ref<string[]>([]);

const selectedCharAvatar = computed(() => props.currentChar?.avatar || '');

function refreshOriginalPreview() {
  origImgBroken.value = false;
  avatarBustVersion.value = Date.now();
}

let unsubPersonaChanged: (() => void) | null = null;
const replaceTimers: Array<ReturnType<typeof setTimeout>> = [];

function scheduleOriginalRefresh() {
  replaceTimers.forEach((t) => clearTimeout(t));
  replaceTimers.length = 0;
  replaceTimers.push(
    setTimeout(refreshOriginalPreview, 600),
    setTimeout(refreshOriginalPreview, 1800),
  );
}

onMounted(() => {
  unsubPersonaChanged = onSTEvent('PERSONA_CHANGED', () => {
    refreshOriginalPreview();
  });
});

onBeforeUnmount(() => {
  unsubPersonaChanged?.();
  replaceTimers.forEach((t) => clearTimeout(t));
});

watch(
  () => appStore.showAvatarModal,
  (open) => {
    if (open) {
      showUrlBar.value = false;
      urlInput.value = '';
      isGalleryBatch.value = false;
      selectedGalleryIds.value = [];
      refreshOriginalPreview();
    }
  },
);

watch([targetType, selectedCharAvatar], () => {
  isGalleryBatch.value = false;
  selectedGalleryIds.value = [];
  refreshOriginalPreview();
});

watch(
  () => [appStore.showAvatarModal, selectedCharAvatar.value] as const,
  ([open, avatar]) => {
    if (open && avatar) {
      void preloadCharacterGallery(avatar);
    }
  },
  { immediate: true },
);

const activeGalleryKey = computed(() => {
  if (!selectedCharAvatar.value) return '';
  return targetType.value === 'user'
    ? `__user_char__:${selectedCharAvatar.value}`
    : selectedCharAvatar.value;
});

const galleryList = computed<AvatarGalleryItem[]>(() => {
  void appStore.galleryCacheVersion;
  const key = selectedCharAvatar.value;
  if (!key) return [];
  return targetType.value === 'user'
    ? appStore.settings.avatar.perCharUserGallery[key] || []
    : appStore.settings.avatar.perCharacterGallery[key] || [];
});

const activeOverrideId = computed(() => {
  const key = activeGalleryKey.value;
  return key ? appStore.settings.avatar.avatarOverrides[key] || '' : '';
});

function appendCacheBust(url: string, bust: number): string {
  if (!url) return '';
  if (/^(data:|blob:)/i.test(url)) return url;
  const base = url.replace(/([?&])t=\d+(&?)/, (_, p1, p2) => (p2 ? p1 : '')).replace(/[?&]$/, '');
  return `${base}${base.includes('?') ? '&' : '?'}t=${bust}`;
}

function resolveNativeUserAvatarBaseUrl(): string {
  const doc = getMainDoc();

  const selectedPersona = doc.querySelector<HTMLElement>('#user_avatar_block .avatar-container.selected');
  const personaId = selectedPersona?.getAttribute('data-avatar-id');
  if (personaId) {
    return `/User Avatars/${encodeURIComponent(personaId)}`;
  }

  const chatUserImg = doc.querySelector<HTMLImageElement>('#chat .mes[is_user="true"] .avatar img');
  const chatSrc = chatUserImg?.getAttribute('src') || '';
  if (chatSrc && !chatSrc.startsWith('data:')) {
    return chatSrc;
  }

  const pu = getPowerUser();
  const defPersona = typeof pu?.default_persona === 'string' ? pu.default_persona : '';
  if (defPersona) {
    return `/User Avatars/${encodeURIComponent(defPersona)}`;
  }

  return '';
}

const nativeOriginalSrc = computed(() => {
  const bust = avatarBustVersion.value;
  if (targetType.value === 'user') {
    const base = resolveNativeUserAvatarBaseUrl();
    return base ? appendCacheBust(base, bust) : '';
  }
  if (!selectedCharAvatar.value) return '';
  return appendCacheBust(`/characters/${encodeURIComponent(selectedCharAvatar.value)}`, bust);
});

function getItemSrc(item: AvatarGalleryItem): string {
  void appStore.galleryCacheVersion;
  return resolveGalleryItemUrl(item);
}

function appendToActiveGallery(item: AvatarGalleryItem) {
  const ch = selectedCharAvatar.value;
  if (!ch) return;
  if (targetType.value === 'user') {
    if (!appStore.settings.avatar.perCharUserGallery[ch]) {
      appStore.settings.avatar.perCharUserGallery[ch] = [];
    }
    appStore.settings.avatar.perCharUserGallery[ch].unshift(item);
  } else {
    if (!appStore.settings.avatar.perCharacterGallery[ch]) {
      appStore.settings.avatar.perCharacterGallery[ch] = [];
    }
    appStore.settings.avatar.perCharacterGallery[ch].unshift(item);
  }
}

function handleGalleryCardClick(itemId: string) {
  if (isGalleryBatch.value) {
    if (!itemId) return;
    const idx = selectedGalleryIds.value.indexOf(itemId);
    if (idx >= 0) selectedGalleryIds.value.splice(idx, 1);
    else selectedGalleryIds.value.push(itemId);
    return;
  }
  selectGalleryItem(itemId);
}

function selectGalleryItem(itemId: string) {
  const key = activeGalleryKey.value;
  if (itemId && brokenItemIds.value.has(itemId)) {
    showToast('warning', '该图片已失效，无法应用');
    return;
  }
  if (!itemId) {
    if (targetType.value === 'user') {
      delete appStore.settings.avatar.avatarOverrides['__user__'];
      if (selectedCharAvatar.value) {
        delete appStore.settings.avatar.avatarOverrides[`__user_char__:${selectedCharAvatar.value}`];
      }
    } else if (key) {
      delete appStore.settings.avatar.avatarOverrides[key];
    }
    showToast('info', '已还原原图');
    return;
  }
  if (!key) return;
  appStore.settings.avatar.avatarOverrides[key] = itemId;
}

function markItemBroken(id: string) {
  const next = new Set(brokenItemIds.value);
  next.add(id);
  brokenItemIds.value = next;
}

function verifyImageUrl(url: string, timeoutMs = 6000): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    img.onload = () => finish(img.naturalWidth > 0);
    img.onerror = () => finish(false);
    img.src = url;
  });
}

function toggleGalleryBatch() {
  isGalleryBatch.value = !isGalleryBatch.value;
  selectedGalleryIds.value = [];
}

function selectAllGallery() {
  const all = galleryList.value.map((i) => i.id);
  if (all.length > 0 && all.every((id) => selectedGalleryIds.value.includes(id))) {
    selectedGalleryIds.value = [];
  } else {
    selectedGalleryIds.value = all;
  }
}

async function confirmBatchDeleteGallery() {
  const ids = new Set(selectedGalleryIds.value);
  if (ids.size === 0) return;
  const targets = galleryList.value.filter((i) => ids.has(i.id));
  for (const item of targets) {
    await handleRemoveGalleryItem(item);
  }
  selectedGalleryIds.value = [];
  isGalleryBatch.value = false;
  showToast('success', `已删除 ${targets.length} 张`);
}

function triggerUpload() {
  galleryFileInput.value?.click();
}

async function handleGalleryUpload(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = '';
  if (files.length === 0) return;

  if (!activeGalleryKey.value) {
    showToast('warning', '请先进入角色聊天');
    return;
  }

  let added = 0;
  for (const file of files) {
    try {
      const item = await saveGalleryImageBlob(file, file.name);
      appendToActiveGallery(item);
      added++;
    } catch (err: any) {
      showToast('error', `上传失败：${err?.message || err}`);
    }
  }
  if (added > 0) {
    showToast('success', `已添加 ${added} 张`);
  }
}

async function handleAddUrl() {
  const clean = urlInput.value.trim();
  if (!clean || isCheckingUrl.value) return;
  if (!activeGalleryKey.value) {
    showToast('warning', '请先进入角色聊天');
    return;
  }
  isCheckingUrl.value = true;
  const ok = await verifyImageUrl(clean);
  isCheckingUrl.value = false;
  if (!ok) {
    showToast('error', '图片链接无法加载，请检查地址或防盗链');
    return;
  }
  const item: AvatarGalleryItem = {
    id: `url_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    source: 'url',
    url: clean,
  };
  appendToActiveGallery(item);
  urlInput.value = '';
  showUrlBar.value = false;
  showToast('success', '已添加到图库');
}

async function handleRemoveGalleryItem(item: AvatarGalleryItem) {
  const key = activeGalleryKey.value;
  const ch = selectedCharAvatar.value;
  if (!key || !ch) return;

  if (appStore.settings.avatar.avatarOverrides[key] === item.id) {
    delete appStore.settings.avatar.avatarOverrides[key];
  }

  if (targetType.value === 'user') {
    if (appStore.settings.avatar.perCharUserGallery[ch]) {
      appStore.settings.avatar.perCharUserGallery[ch] =
        appStore.settings.avatar.perCharUserGallery[ch].filter((i) => i.id !== item.id);
    }
  } else if (appStore.settings.avatar.perCharacterGallery[ch]) {
    appStore.settings.avatar.perCharacterGallery[ch] =
      appStore.settings.avatar.perCharacterGallery[ch].filter((i) => i.id !== item.id);
  }

  if (item.source === 'idb') {
    await deleteGalleryImageBlob(item.id);
  }
}

function handleReplaceNative() {
  const doc = getMainDoc();
  const win = getMainWin();
  const inputId = targetType.value === 'user' ? 'avatar_upload_file' : 'add_avatar_button';
  const inputEl = doc.getElementById(inputId);
  if (inputEl) {
    inputEl.addEventListener('change', scheduleOriginalRefresh, { once: true });
  }
  win.addEventListener('focus', scheduleOriginalRefresh, { once: true });

  if (targetType.value === 'user') {
    triggerReplaceUserAvatar();
  } else {
    triggerReplaceCharacterAvatar();
  }
}
</script>

<template>
  <div class="tc-section">
    <div class="tc-row-between tc-wrap">
      <div class="tc-row-inline">
        <div class="tc-seg">
          <button
            type="button"
            class="tc-seg-btn"
            :class="{ active: targetType === 'char' }"
            @click="targetType = 'char'"
          >
            <i class="fa-solid fa-user"></i>
            <span>角色</span>
          </button>
          <button
            type="button"
            class="tc-seg-btn"
            :class="{ active: targetType === 'user' }"
            @click="targetType = 'user'"
          >
            <i class="fa-solid fa-id-badge"></i>
            <span>用户</span>
          </button>
        </div>
      </div>

      <div class="tc-row-inline">
        <button type="button" class="tc-tool-btn" title="上传图片" @click="triggerUpload">
          <i class="fa-solid fa-upload"></i>
        </button>
        <button
          type="button"
          class="tc-tool-btn"
          :class="{ active: showUrlBar }"
          title="添加链接"
          @click="showUrlBar = !showUrlBar"
        >
          <i class="fa-solid fa-link"></i>
        </button>
        <button
          type="button"
          class="tc-tool-btn"
          :class="{ active: isGalleryBatch }"
          title="批量删除"
          @click="toggleGalleryBatch"
        >
          <i class="fa-solid fa-list-check"></i>
        </button>
        <button
          type="button"
          class="tc-tool-btn"
          title="还原原图"
          @click="selectGalleryItem('')"
        >
          <i class="fa-solid fa-rotate-left"></i>
        </button>
        <button type="button" class="tc-tool-btn" title="替换原图" @click="handleReplaceNative">
          <i class="fa-solid fa-file-image"></i>
        </button>
        <input
          ref="galleryFileInput"
          type="file"
          accept="image/*"
          multiple
          style="display: none"
          @change="handleGalleryUpload"
        />
      </div>
    </div>

    <div v-if="!currentChar" class="tc-empty">请先进入角色聊天</div>

    <div v-if="showUrlBar" class="tc-form-row">
      <input
        v-model="urlInput"
        type="url"
        class="tc-input tc-flex-1"
        placeholder="输入图片 URL..."
        @keyup.enter="handleAddUrl"
      />
      <button
        type="button"
        class="tc-btn primary"
        :disabled="isCheckingUrl"
        title="添加"
        @click="handleAddUrl"
      >
        <i :class="isCheckingUrl ? 'fa-solid fa-spinner fa-spin' : 'fa-solid fa-check'"></i>
      </button>
    </div>

    <div v-if="isGalleryBatch" class="tc-batch-bar tc-batch-wrap">
      <span class="tc-batch-count">{{ selectedGalleryIds.length }}</span>
      <button type="button" class="tc-batch-btn" title="全选" @click="selectAllGallery">
        <i class="fa-solid fa-check-double"></i>
      </button>
      <button
        type="button"
        class="tc-batch-btn tc-danger"
        title="删除选中"
        @click="confirmBatchDeleteGallery"
      >
        <i class="fa-solid fa-trash"></i>
      </button>
      <button
        type="button"
        class="tc-batch-btn tc-batch-close"
        title="取消"
        @click="toggleGalleryBatch"
      >
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

    <div v-if="currentChar" class="tc-gallery-grid">
      <div
        v-if="!isGalleryBatch"
        class="tc-gallery-card"
        :class="{ active: !activeOverrideId }"
        title="还原原图"
        @click="selectGalleryItem('')"
      >
        <img
          v-if="nativeOriginalSrc && !origImgBroken"
          :src="nativeOriginalSrc"
          alt="original"
          @error="origImgBroken = true"
        />
        <div v-else class="tc-gallery-orig-placeholder">
          <i class="fa-solid fa-rotate-left"></i>
        </div>
        <span class="tc-gallery-badge">原图</span>
      </div>

      <div
        v-for="item in galleryList"
        :key="item.id"
        class="tc-gallery-card"
        :class="{
          active: !isGalleryBatch && activeOverrideId === item.id,
          'batch-picked': isGalleryBatch && selectedGalleryIds.includes(item.id),
        }"
        @click="handleGalleryCardClick(item.id)"
      >
        <img
          v-if="getItemSrc(item) && !brokenItemIds.has(item.id)"
          :src="getItemSrc(item)"
          :alt="item.name || 'avatar'"
          @error="markItemBroken(item.id)"
        />
        <div v-else class="tc-gallery-orig-placeholder" title="图片加载失败">
          <i
            :class="
              brokenItemIds.has(item.id)
                ? 'fa-solid fa-triangle-exclamation'
                : 'fa-regular fa-image'
            "
          ></i>
        </div>
        <span v-if="isGalleryBatch" class="tc-gallery-chk">
          <i
            :class="
              selectedGalleryIds.includes(item.id)
                ? 'fa-solid fa-square-check'
                : 'fa-regular fa-square'
            "
          ></i>
        </span>
        <button
          v-else
          type="button"
          class="tc-gallery-del"
          title="删除"
          @click.stop="handleRemoveGalleryItem(item)"
        >
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
    </div>
  </div>
</template>
