<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { appStore } from '../store/appStore';
import type { CharacterBrief } from '../bridge/st-api';
import { getMainWin, showToast } from '../bridge/host';
import { resolveOverrideUrl, saveGalleryImageBlob } from '../features/avatarGallery';
import type { AvatarCropRule } from '../types';

const props = defineProps<{
  characters: CharacterBrief[];
  currentChar: CharacterBrief | null;
}>();

const selectedCropKey = ref<string>('__global__');
const isFreeCropMode = ref(false);
const cropImgRef = ref<HTMLImageElement | null>(null);
const cropBox = ref({ x: 15, y: 10, w: 70, h: 70 });

let dragMode: 'move' | 'resize' | null = null;
let dragStartX = 0;
let dragStartY = 0;
let dragStartBox = { x: 0, y: 0, w: 0, h: 0 };
let dragContainerRect: DOMRect | null = null;

watch(
  () => [appStore.showAvatarModal, props.currentChar?.avatar] as const,
  ([open, avatar]) => {
    if (open) {
      selectedCropKey.value = avatar || '__global__';
      isFreeCropMode.value = false;
    }
  },
  { immediate: true },
);

const currentCrop = computed<AvatarCropRule>(() => {
  const cfg = appStore.settings.avatar;
  if (selectedCropKey.value === '__global__') {
    return cfg.defaultCrop;
  }
  return cfg.perCharacterCrop[selectedCropKey.value] || { ...cfg.defaultCrop };
});

const previewSrc = computed(() => {
  void appStore.galleryCacheVersion;
  const key =
    selectedCropKey.value === '__global__'
      ? props.currentChar?.avatar || ''
      : selectedCropKey.value;
  if (key) {
    const overridden = resolveOverrideUrl(key);
    if (overridden) return overridden;
    return `/characters/${encodeURIComponent(key)}`;
  }
  return '';
});

const previewImgStyle = computed(() => ({
  objectPosition: `${currentCrop.value.posX}% ${currentCrop.value.posY}%`,
  transformOrigin: `${currentCrop.value.posX}% ${currentCrop.value.posY}%`,
  transform: `scale(${currentCrop.value.scale})`,
}));

const previewBoxStyle = computed(() => {
  const cfg = appStore.settings.avatar;
  const w = cfg.sizePx > 0 ? Math.min(Math.max(cfg.sizePx, 48), 140) : 88;
  return {
    width: `${w}px`,
    aspectRatio: cfg.aspectRatio === 'auto' ? '1 / 1' : cfg.aspectRatio.replace('/', ' / '),
    borderRadius: cfg.borderRadiusPx >= 0 ? `${cfg.borderRadiusPx}px` : '10px',
  };
});

function updateCrop(patch: Partial<AvatarCropRule>) {
  const cfg = appStore.settings.avatar;
  if (selectedCropKey.value === '__global__') {
    cfg.defaultCrop = { ...cfg.defaultCrop, ...patch };
  } else {
    const prev = cfg.perCharacterCrop[selectedCropKey.value] || { ...cfg.defaultCrop };
    cfg.perCharacterCrop[selectedCropKey.value] = { ...prev, ...patch };
  }
}

function resetCurrentCrop() {
  const cfg = appStore.settings.avatar;
  if (selectedCropKey.value === '__global__') {
    cfg.defaultCrop = { posX: 50, posY: 50, scale: 1 };
  } else {
    delete cfg.perCharacterCrop[selectedCropKey.value];
  }
  showToast('info', '已重置');
}

function startFreeCrop() {
  if (!previewSrc.value) {
    showToast('warning', '暂无可裁剪图片');
    return;
  }
  cropBox.value = { x: 15, y: 10, w: 70, h: 70 };
  isFreeCropMode.value = true;
}

function getClientXY(ev: MouseEvent | TouchEvent) {
  if ('touches' in ev && ev.touches.length > 0) {
    return { cx: ev.touches[0].clientX, cy: ev.touches[0].clientY };
  }
  const m = ev as MouseEvent;
  return { cx: m.clientX, cy: m.clientY };
}

function onCropPointerDown(mode: 'move' | 'resize', ev: MouseEvent | TouchEvent) {
  ev.preventDefault();
  ev.stopPropagation();
  const imgEl = cropImgRef.value;
  if (!imgEl) return;
  dragContainerRect = imgEl.getBoundingClientRect();
  dragMode = mode;
  const { cx, cy } = getClientXY(ev);
  dragStartX = cx;
  dragStartY = cy;
  dragStartBox = { ...cropBox.value };

  const win = getMainWin();
  const onMove = (e: MouseEvent | TouchEvent) => {
    if (!dragMode || !dragContainerRect) return;
    const { cx: nx, cy: ny } = getClientXY(e);
    const dxPct = ((nx - dragStartX) / dragContainerRect.width) * 100;
    const dyPct = ((ny - dragStartY) / dragContainerRect.height) * 100;

    if (dragMode === 'move') {
      const nextX = Math.min(Math.max(0, dragStartBox.x + dxPct), 100 - dragStartBox.w);
      const nextY = Math.min(Math.max(0, dragStartBox.y + dyPct), 100 - dragStartBox.h);
      cropBox.value = { ...dragStartBox, x: nextX, y: nextY };
    } else {
      const nextW = Math.min(Math.max(15, dragStartBox.w + dxPct), 100 - dragStartBox.x);
      const nextH = Math.min(Math.max(15, dragStartBox.h + dyPct), 100 - dragStartBox.y);
      cropBox.value = { ...dragStartBox, w: nextW, h: nextH };
    }
  };

  const onUp = () => {
    dragMode = null;
    win.removeEventListener('mousemove', onMove);
    win.removeEventListener('mouseup', onUp);
    win.removeEventListener('touchmove', onMove);
    win.removeEventListener('touchend', onUp);
  };

  win.addEventListener('mousemove', onMove);
  win.addEventListener('mouseup', onUp);
  win.addEventListener('touchmove', onMove, { passive: false });
  win.addEventListener('touchend', onUp);
}

function saveVisualCrop() {
  const b = cropBox.value;
  const centerX = Math.round(b.x + b.w / 2);
  const centerY = Math.round(b.y + b.h / 2);
  const scale = Number(Math.min(2.5, Math.max(1, 100 / Math.max(b.w, b.h))).toFixed(2));
  appStore.settings.avatar.enabled = true;
  updateCrop({ posX: centerX, posY: centerY, scale });
  isFreeCropMode.value = false;
  showToast('success', '已应用视觉裁剪');
}

async function saveCanvasCrop() {
  const imgEl = cropImgRef.value;
  if (!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) {
    showToast('error', '图片尚未加载完成');
    return;
  }
  try {
    const b = cropBox.value;
    const sx = (b.x / 100) * imgEl.naturalWidth;
    const sy = (b.y / 100) * imgEl.naturalHeight;
    const sw = (b.w / 100) * imgEl.naturalWidth;
    const sh = (b.h / 100) * imgEl.naturalHeight;

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sw));
    canvas.height = Math.max(1, Math.round(sh));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 不可用');
    ctx.drawImage(imgEl, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((res) => resolve(res), 'image/png'),
    );
    if (!blob) throw new Error('生成裁剪图片失败');

    const targetChar =
      selectedCropKey.value === '__global__'
        ? props.currentChar?.avatar || ''
        : selectedCropKey.value;
    if (!targetChar) {
      showToast('warning', '请先进入角色聊天');
      return;
    }
    const item = await saveGalleryImageBlob(blob, `crop_${Date.now()}.png`);
    if (!appStore.settings.avatar.perCharacterGallery[targetChar]) {
      appStore.settings.avatar.perCharacterGallery[targetChar] = [];
    }
    appStore.settings.avatar.perCharacterGallery[targetChar].unshift(item);
    appStore.settings.avatar.avatarOverrides[targetChar] = item.id;
    isFreeCropMode.value = false;
    showToast('success', '实体裁剪已存入图库并应用');
  } catch (err: any) {
    showToast('error', `实体裁剪失败：${err?.message || err}`);
  }
}
</script>

<template>
  <div class="tc-section">
    <div class="tc-row-inline">
      <label class="tc-switch-row">
        <input v-model="appStore.settings.avatar.enabled" type="checkbox" />
        <span>自定义样式</span>
      </label>
      <label class="tc-switch-row">
        <input v-model="appStore.settings.avatar.disableAvatarZoom" type="checkbox" />
        <span>禁用点击放大</span>
      </label>
      <label class="tc-switch-row">
        <input v-model="appStore.settings.avatar.enableReplaceButton" type="checkbox" />
        <span>详情页替换按钮</span>
      </label>
    </div>

    <div class="tc-grid-3" :class="{ 'tc-disabled': !appStore.settings.avatar.enabled }">
      <label class="tc-field">
        <span>宽度 {{ appStore.settings.avatar.sizePx === 0 ? '默认' : `${appStore.settings.avatar.sizePx}px` }}</span>
        <input
          v-model.number="appStore.settings.avatar.sizePx"
          type="range"
          min="0"
          max="140"
          step="2"
        />
      </label>

      <label class="tc-field">
        <span>比例</span>
        <select v-model="appStore.settings.avatar.aspectRatio" class="tc-select">
          <option value="auto">默认</option>
          <option value="1/1">1:1</option>
          <option value="3/4">3:4</option>
          <option value="2/3">2:3</option>
        </select>
      </label>

      <label class="tc-field">
        <span>圆角 {{ appStore.settings.avatar.borderRadiusPx < 0 ? '默认' : `${appStore.settings.avatar.borderRadiusPx}px` }}</span>
        <input
          v-model.number="appStore.settings.avatar.borderRadiusPx"
          type="range"
          min="-1"
          max="60"
          step="1"
        />
      </label>
    </div>

    <div class="tc-divider"></div>

    <div class="tc-section">
      <div class="tc-form-row">
        <select v-model="selectedCropKey" class="tc-select tc-flex-1">
          <option value="__global__">全局默认</option>
          <option v-for="c in characters" :key="c.avatar" :value="c.avatar">
            {{ c.name }}
          </option>
        </select>
        <button
          type="button"
          class="tc-btn"
          :class="{ primary: isFreeCropMode }"
          title="自由裁剪"
          @click="isFreeCropMode ? (isFreeCropMode = false) : startFreeCrop()"
        >
          <i class="fa-solid fa-crop"></i>
        </button>
        <button type="button" class="tc-btn" title="重置" @click="resetCurrentCrop">
          <i class="fa-solid fa-rotate-left"></i>
        </button>
      </div>

      <div v-if="isFreeCropMode" class="tc-freecrop-wrap">
        <div class="tc-freecrop-stage">
          <img
            ref="cropImgRef"
            :src="previewSrc"
            crossorigin="anonymous"
            class="tc-freecrop-img"
            alt="crop source"
          />
          <div
            class="tc-freecrop-box"
            :style="{
              left: `${cropBox.x}%`,
              top: `${cropBox.y}%`,
              width: `${cropBox.w}%`,
              height: `${cropBox.h}%`,
            }"
            @mousedown="onCropPointerDown('move', $event)"
            @touchstart="onCropPointerDown('move', $event)"
          >
            <div
              class="tc-freecrop-handle"
              @mousedown="onCropPointerDown('resize', $event)"
              @touchstart="onCropPointerDown('resize', $event)"
            ></div>
          </div>
        </div>
        <div class="tc-row-inline">
          <button type="button" class="tc-btn primary tc-flex-1" @click="saveVisualCrop">
            <i class="fa-solid fa-eye"></i>
            <span>视觉裁剪</span>
          </button>
          <button type="button" class="tc-btn tc-flex-1" @click="saveCanvasCrop">
            <i class="fa-solid fa-scissors"></i>
            <span>实体裁剪</span>
          </button>
          <button type="button" class="tc-btn" title="取消" @click="isFreeCropMode = false">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
      </div>

      <div
        v-else
        class="tc-crop-workbench"
        :class="{ 'tc-disabled': !appStore.settings.avatar.enabled }"
      >
        <div class="tc-crop-preview-box" :style="previewBoxStyle">
          <img v-if="previewSrc" :src="previewSrc" :style="previewImgStyle" alt="preview" />
          <div v-else class="tc-crop-placeholder">
            <i class="fa-regular fa-user"></i>
          </div>
        </div>

        <div class="tc-crop-sliders">
          <label class="tc-field">
            <span>水平 {{ currentCrop.posX }}%</span>
            <input
              type="range"
              min="0"
              max="100"
              :value="currentCrop.posX"
              @input="updateCrop({ posX: Number(($event.target as HTMLInputElement).value) })"
            />
          </label>
          <label class="tc-field">
            <span>垂直 {{ currentCrop.posY }}%</span>
            <input
              type="range"
              min="0"
              max="100"
              :value="currentCrop.posY"
              @input="updateCrop({ posY: Number(($event.target as HTMLInputElement).value) })"
            />
          </label>
          <label class="tc-field">
            <span>缩放 {{ currentCrop.scale.toFixed(2) }}x</span>
            <input
              type="range"
              min="1"
              max="2.5"
              step="0.05"
              :value="currentCrop.scale"
              @input="updateCrop({ scale: Number(($event.target as HTMLInputElement).value) })"
            />
          </label>
        </div>
      </div>
    </div>
  </div>
</template>
