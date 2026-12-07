import { getMainWin } from '../bridge/host';
import { appStore } from '../store/appStore';
import type { AvatarGalleryItem } from '../types';

const DB_NAME = 'ThemeCompanionGalleryDB';
const STORE_NAME = 'images';

let dbInstance: IDBDatabase | null = null;
const blobUrlCache = new Map<string, string>();
const inFlightIds = new Set<string>();

function openDB(): Promise<IDBDatabase> {
  if (dbInstance) return Promise.resolve(dbInstance);
  return new Promise((resolve, reject) => {
    const idb = getMainWin().indexedDB || window.indexedDB;
    const req = idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      dbInstance = req.result;
      resolve(dbInstance);
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * 按需从 IndexedDB 批量加载指定 ID 的本地图片为 ObjectURL（已缓存或加载中的自动跳过）
 */
export async function loadGalleryImageBlobs(ids: string[]): Promise<void> {
  const missing = Array.from(new Set(ids)).filter(
    (id) => id && !blobUrlCache.has(id) && !inFlightIds.has(id),
  );
  if (missing.length === 0) return;

  missing.forEach((id) => inFlightIds.add(id));
  try {
    const db = await openDB();
    let loadedAny = false;
    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_NAME], 'readonly');
      const store = tx.objectStore(STORE_NAME);
      for (const id of missing) {
        const req = store.get(id);
        req.onsuccess = () => {
          const rec = req.result as { id?: string; blob?: Blob } | undefined;
          if (rec?.id && rec.blob && !blobUrlCache.has(rec.id)) {
            blobUrlCache.set(rec.id, URL.createObjectURL(rec.blob));
            loadedAny = true;
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
    if (loadedAny) {
      appStore.galleryCacheVersion++;
    }
  } catch (err) {
    console.warn('[ThemeCompanion] 按需加载图库图片失败:', err);
  } finally {
    missing.forEach((id) => inFlightIds.delete(id));
  }
}

/**
 * 启动时仅预加载当前生效的头像覆盖项（避免将所有历史角色图库全量载入内存）
 */
export async function initAvatarGalleryDB(): Promise<void> {
  const overrideIds = Object.values(appStore.settings.avatar.avatarOverrides || {}).filter(Boolean);
  if (overrideIds.length > 0) {
    await loadGalleryImageBlobs(overrideIds);
  }
}

/**
 * 打开图库或切换角色时，按需加载当前角色的角色图库与用户图库
 */
export async function preloadCharacterGallery(charAvatar: string): Promise<void> {
  if (!charAvatar) return;
  const cfg = appStore.settings.avatar;
  const charItems = cfg.perCharacterGallery[charAvatar] || [];
  const userItems = cfg.perCharUserGallery[charAvatar] || [];
  const idbIds = [...charItems, ...userItems]
    .filter((i) => i && i.source === 'idb' && i.id)
    .map((i) => i.id);
  if (idbIds.length > 0) {
    await loadGalleryImageBlobs(idbIds);
  }
}

export async function saveGalleryImageBlob(file: File | Blob, name?: string): Promise<AvatarGalleryItem> {
  const db = await openDB();
  const id = `gal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_NAME], 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put({ id, name: name || '', blob: file });
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });

  const url = URL.createObjectURL(file);
  blobUrlCache.set(id, url);
  appStore.galleryCacheVersion++;

  return { id, source: 'idb', name: name || '' };
}

export async function deleteGalleryImageBlob(id: string): Promise<void> {
  const cached = blobUrlCache.get(id);
  if (cached) {
    URL.revokeObjectURL(cached);
    blobUrlCache.delete(id);
  }
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (_) {}
  appStore.galleryCacheVersion++;
}

export function resolveGalleryItemUrl(item: AvatarGalleryItem | undefined | null): string {
  if (!item) return '';
  if (item.source === 'url') return item.url || '';
  const cached = blobUrlCache.get(item.id);
  if (cached) return cached;
  void loadGalleryImageBlobs([item.id]);
  return '';
}

export function resolveOverrideUrl(targetKey: string): string {
  const overrideId = appStore.settings.avatar.avatarOverrides[targetKey];
  if (!overrideId) return '';
  if (targetKey.startsWith('__user_char__:')) {
    const charKey = targetKey.slice('__user_char__:'.length);
    const list = appStore.settings.avatar.perCharUserGallery[charKey] || [];
    const found = list.find((i) => i.id === overrideId);
    return resolveGalleryItemUrl(found);
  }
  const list = appStore.settings.avatar.perCharacterGallery[targetKey] || [];
  const found = list.find((i) => i.id === overrideId);
  return resolveGalleryItemUrl(found);
}

/**
 * 热重载卸载时释放全部内存 ObjectURL，防止内存泄漏
 */
export function disposeAvatarGalleryCache(): void {
  blobUrlCache.forEach((url) => {
    try {
      URL.revokeObjectURL(url);
    } catch (_) {}
  });
  blobUrlCache.clear();
  inFlightIds.clear();
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch (_) {}
    dbInstance = null;
  }
}
