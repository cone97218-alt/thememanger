<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { getMainDoc } from '../bridge/host';
import { dialogStore, resolveDialogCancel, resolveDialogConfirm } from '../store/dialogStore';

const inputRef = ref<HTMLInputElement | null>(null);

watch(
  () => dialogStore.open,
  async (open) => {
    if (open && dialogStore.mode === 'prompt') {
      await nextTick();
      inputRef.value?.focus();
      inputRef.value?.select();
    }
  },
);

function onKeyDown(ev: KeyboardEvent) {
  if (!dialogStore.open) return;
  if (ev.key === 'Escape') {
    ev.preventDefault();
    ev.stopPropagation();
    resolveDialogCancel();
  }
}

onMounted(() => {
  getMainDoc().addEventListener('keydown', onKeyDown, true);
});

onBeforeUnmount(() => {
  getMainDoc().removeEventListener('keydown', onKeyDown, true);
});
</script>

<template>
  <div
    v-if="dialogStore.open"
    class="tc-modal-mask tc-dialog-mask"
    @pointerdown.stop
    @mousedown.stop
    @touchstart.stop
    @click.stop.self="resolveDialogCancel"
  >
    <div class="tc-modal tc-dialog-box" @click.stop>
      <div class="tc-modal-header">
        <div class="tc-modal-title">
          <i :class="dialogStore.danger ? 'fa-solid fa-triangle-exclamation' : 'fa-solid fa-pen'"></i>
          <span>{{ dialogStore.title }}</span>
        </div>
        <button type="button" class="tc-icon-btn" title="取消" @click="resolveDialogCancel">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>

      <div class="tc-modal-body">
        <p v-if="dialogStore.message" class="tc-dialog-msg">{{ dialogStore.message }}</p>
        <input
          v-if="dialogStore.mode === 'prompt'"
          ref="inputRef"
          v-model="dialogStore.inputValue"
          type="text"
          class="tc-input"
          :placeholder="dialogStore.placeholder"
          @keyup.enter="resolveDialogConfirm"
        />
        <div class="tc-dialog-actions">
          <button type="button" class="tc-btn" @click="resolveDialogCancel">取消</button>
          <button
            type="button"
            class="tc-btn"
            :class="dialogStore.danger ? 'tc-btn-danger' : 'primary'"
            @click="resolveDialogConfirm"
          >
            {{ dialogStore.confirmText }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
