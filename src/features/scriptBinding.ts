import { watch } from 'vue';
import { getMainWin, showToast } from '../bridge/host';
import { addThemeScriptBinding, appStore, registerExclusiveScriptCleaner } from '../store/appStore';

export interface HelperScriptInfo {
  id: string;
  name: string;
  enabled: boolean;
  folderName?: string;
}

interface RawScriptNode {
  type?: string;
  id?: string;
  name?: string;
  enabled?: boolean;
  content?: string;
  scripts?: RawScriptNode[];
}

interface TavernHelperScriptApi {
  getScriptTrees?: (opt: { type: 'global' | 'preset' | 'character' }) => RawScriptNode[];
  updateScriptTreesWith?: (
    updater: (trees: RawScriptNode[]) => RawScriptNode[],
    opt: { type: 'global' | 'preset' | 'character' },
  ) => RawScriptNode[];
}

function getTavernHelperApi(): TavernHelperScriptApi | null {
  const win = getMainWin();
  const api = win.TavernHelper as TavernHelperScriptApi | undefined;
  if (api && typeof api.getScriptTrees === 'function') {
    return api;
  }
  return null;
}

function normalizeScriptKey(raw: string): string {
  return raw
    .trim()
    .replace(/\.(json|js)$/i, '')
    .trim()
    .toLowerCase();
}

/**
 * 识别「美化管理」自身脚本，防止误绑定导致切换主题时将自身关闭
 */
function isSelfCompanionScript(node: RawScriptNode): boolean {
  const name = String(node.name || '').toLowerCase();
  const content = String(node.content || '');
  if (
    name.includes('theme-companion') ||
    name.includes('themecompanion') ||
    name.includes('美化管理')
  ) {
    return true;
  }
  if (
    content.includes('__ST_THEME_COMPANION_CLEANUP__') ||
    content.includes('cone97218-alt/thememanger') ||
    content.includes('st-theme-companion')
  ) {
    return true;
  }
  return false;
}

function matchesScriptRef(node: RawScriptNode, ref: string): boolean {
  const cleanRef = ref.trim();
  if (!cleanRef) return false;
  if (node.id && node.id === cleanRef) return true;
  if (node.name && node.name.trim() === cleanRef) return true;
  if (node.name && normalizeScriptKey(node.name) === normalizeScriptKey(cleanRef)) return true;
  return false;
}

/**
 * 读取酒馆助手全部全局脚本（自动展开文件夹，并排除美化管理自身）
 */
export function listGlobalHelperScripts(): HelperScriptInfo[] {
  const api = getTavernHelperApi();
  if (!api?.getScriptTrees) return [];

  let trees: RawScriptNode[] = [];
  try {
    trees = api.getScriptTrees({ type: 'global' }) || [];
  } catch {
    return [];
  }

  const list: HelperScriptInfo[] = [];
  const walk = (nodes: RawScriptNode[], folderName?: string) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      if (node.type === 'folder' && Array.isArray(node.scripts)) {
        walk(node.scripts, node.name || folderName);
      } else if (node.id && !isSelfCompanionScript(node)) {
        list.push({
          id: String(node.id),
          name: String(node.name || node.id),
          enabled: Boolean(node.enabled),
          folderName,
        });
      }
    }
  };
  walk(trees);
  return list;
}

/**
 * 将脚本 ID / 引用解析为友好显示名称
 */
export function resolveScriptDisplayName(scriptRef: string, scripts?: HelperScriptInfo[]): string {
  const pool = scripts || listGlobalHelperScripts();
  const found = pool.find(
    (s) =>
      s.id === scriptRef ||
      s.name === scriptRef ||
      normalizeScriptKey(s.name) === normalizeScriptKey(scriptRef),
  );
  if (!found) return scriptRef;
  return found.folderName ? `${found.folderName} / ${found.name}` : found.name;
}

/**
 * 根据当前激活的美化，自动开启该美化绑定的酒馆助手脚本，并关闭其他已纳入联动的脚本
 * - 未被任何美化绑定的脚本完全不受影响
 * - 无状态变化时绝不调用 updateScriptTreesWith，避免冗余重载
 */
export function syncHelperScriptsForTheme(themeName: string): {
  enabled: string[];
  disabled: string[];
} {
  const bindings = appStore.settings.scriptBindings || {};
  const allManagedRefs = new Set<string>();
  for (const refs of Object.values(bindings)) {
    if (Array.isArray(refs)) {
      refs.forEach((r) => {
        if (r && r.trim()) allManagedRefs.add(r.trim());
      });
    }
  }
  if (allManagedRefs.size === 0) {
    return { enabled: [], disabled: [] };
  }

  const api = getTavernHelperApi();
  if (!api?.getScriptTrees || !api.updateScriptTreesWith) {
    return { enabled: [], disabled: [] };
  }

  const activeRefs = (themeName && Array.isArray(bindings[themeName]) ? bindings[themeName] : [])
    .map((r) => r.trim())
    .filter(Boolean);
  const managedList = Array.from(allManagedRefs);

  const computeDesired = (node: RawScriptNode): boolean | null => {
    if (!node.id || isSelfCompanionScript(node)) return null;
    if (activeRefs.some((ref) => matchesScriptRef(node, ref))) return true;
    if (managedList.some((ref) => matchesScriptRef(node, ref))) return false;
    return null;
  };

  // 1. 先只读检查是否真的需要变更，零冗余写入
  let currentTrees: RawScriptNode[] = [];
  try {
    currentTrees = api.getScriptTrees({ type: 'global' }) || [];
  } catch {
    return { enabled: [], disabled: [] };
  }

  let needsUpdate = false;
  const checkTree = (nodes: RawScriptNode[], parentDisabled = false) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      if (node.type === 'folder' && Array.isArray(node.scripts)) {
        checkTree(node.scripts, parentDisabled || node.enabled === false);
      } else {
        const desired = computeDesired(node);
        if (desired === null) continue;
        if (Boolean(node.enabled) !== desired || (desired && parentDisabled)) {
          needsUpdate = true;
          return;
        }
      }
    }
  };
  checkTree(currentTrees);
  if (!needsUpdate) {
    return { enabled: [], disabled: [] };
  }

  // 2. 原子批量更新酒馆助手全局脚本树
  const enabledNames: string[] = [];
  const disabledNames: string[] = [];

  try {
    api.updateScriptTreesWith(
      (trees) => {
        const mutate = (nodes: RawScriptNode[]): boolean => {
          let hasEnabledChild = false;
          for (const node of nodes) {
            if (!node || typeof node !== 'object') continue;
            if (node.type === 'folder' && Array.isArray(node.scripts)) {
              const childEnabled = mutate(node.scripts);
              // 若文件夹内有需要启用的联动脚本，确保文件夹自身处于启用状态
              if (childEnabled && node.enabled === false) {
                node.enabled = true;
              }
              if (childEnabled) hasEnabledChild = true;
            } else {
              const desired = computeDesired(node);
              if (desired === null) continue;
              if (desired) hasEnabledChild = true;
              if (Boolean(node.enabled) !== desired) {
                node.enabled = desired;
                const label = String(node.name || node.id || '');
                if (desired) enabledNames.push(label);
                else disabledNames.push(label);
              }
            }
          }
          return hasEnabledChild;
        };
        mutate(trees);
        return trees;
      },
      { type: 'global' },
    );
  } catch (err) {
    console.warn('[ThemeCompanion] 同步酒馆助手脚本开关失败:', err);
  }

  return { enabled: enabledNames, disabled: disabledNames };
}

// ==========================================================
// 酒馆匣同批次推送自动检测窗口（美化 + 脚本一起推送时自动建立关联）
// ==========================================================
let _coPushTimer: ReturnType<typeof setInterval> | null = null;
let _lastPushedTheme: { name: string; at: number } | null = null;
const CO_PUSH_WINDOW_MS = 18_000;

export function getRecentlyPushedThemeName(windowMs = CO_PUSH_WINDOW_MS): string {
  if (!_lastPushedTheme) return '';
  if (Date.now() - _lastPushedTheme.at > windowMs) return '';
  return _lastPushedTheme.name;
}

/**
 * 收到酒馆匣推送美化时调用：记录当前脚本快照，在短窗口期内检测同批次一并推入的酒馆助手脚本并自动绑定
 */
export function startCoPushScriptDetector(themeName: string): void {
  if (!themeName) return;
  _lastPushedTheme = { name: themeName, at: Date.now() };

  if (_coPushTimer) {
    clearInterval(_coPushTimer);
    _coPushTimer = null;
  }

  const initialScripts = listGlobalHelperScripts();
  const knownIds = new Set(initialScripts.map((s) => s.id));
  const startedAt = Date.now();

  _coPushTimer = setInterval(() => {
    if (Date.now() - startedAt > CO_PUSH_WINDOW_MS) {
      if (_coPushTimer) {
        clearInterval(_coPushTimer);
        _coPushTimer = null;
      }
      return;
    }

    const current = listGlobalHelperScripts();
    const newlyAdded: HelperScriptInfo[] = [];
    for (const s of current) {
      if (!knownIds.has(s.id)) {
        knownIds.add(s.id);
        newlyAdded.push(s);
      }
    }

    if (newlyAdded.length > 0) {
      const boundNames: string[] = [];
      for (const s of newlyAdded) {
        addThemeScriptBinding(themeName, s.id);
        boundNames.push(s.name);
      }
      syncHelperScriptsForTheme(appStore.activeTheme);
      showToast('info', `已自动关联「${themeName}」与脚本：${boundNames.join('、')}`);
    }
  }, 1200);
}

/**
 * 计算仅与指定美化（单个或多个）关联、不被任何其他剩余美化共用的脚本引用与名称
 */
export function getExclusiveBoundScripts(
  themeNames: string | string[],
): { refs: string[]; labels: string[] } {
  const targetSet = new Set(
    (Array.isArray(themeNames) ? themeNames : [themeNames]).map((n) => n.trim()).filter(Boolean),
  );
  if (targetSet.size === 0) return { refs: [], labels: [] };

  const bindings = appStore.settings.scriptBindings || {};
  const candidateRefs = new Set<string>();
  const otherRefs = new Set<string>();

  for (const [tName, refs] of Object.entries(bindings)) {
    if (!Array.isArray(refs)) continue;
    const bucket = targetSet.has(tName) ? candidateRefs : otherRefs;
    refs.forEach((r) => {
      if (r && r.trim()) bucket.add(r.trim());
    });
  }
  if (candidateRefs.size === 0) return { refs: [], labels: [] };

  const allScripts = listGlobalHelperScripts();
  const otherNormKeys = new Set<string>();
  otherRefs.forEach((ref) => {
    otherNormKeys.add(ref);
    otherNormKeys.add(normalizeScriptKey(ref));
    const matched = allScripts.find((s) => matchesScriptRef(s, ref));
    if (matched) {
      otherNormKeys.add(matched.id);
      otherNormKeys.add(normalizeScriptKey(matched.name));
    }
  });

  const exclusiveRefs: string[] = [];
  const exclusiveLabels: string[] = [];
  const seenScriptIds = new Set<string>();

  for (const ref of candidateRefs) {
    const matched = allScripts.find((s) => matchesScriptRef(s, ref));
    const sharedByOther =
      otherNormKeys.has(ref) ||
      otherNormKeys.has(normalizeScriptKey(ref)) ||
      (matched && (otherNormKeys.has(matched.id) || otherNormKeys.has(normalizeScriptKey(matched.name))));
    if (sharedByOther) continue;

    if (matched) {
      if (seenScriptIds.has(matched.id)) continue;
      seenScriptIds.add(matched.id);
      exclusiveRefs.push(matched.id);
      exclusiveLabels.push(matched.name);
    } else {
      exclusiveRefs.push(ref);
      exclusiveLabels.push(ref);
    }
  }

  return { refs: exclusiveRefs, labels: exclusiveLabels };
}

/**
 * 从酒馆助手全局脚本树中删除指定引用对应的脚本（自动排除美化管理自身，不误删非空文件夹）
 */
export function removeHelperScriptsByRefs(refs: string[]): string[] {
  const cleanRefs = refs.map((r) => r.trim()).filter(Boolean);
  if (cleanRefs.length === 0) return [];

  const api = getTavernHelperApi();
  if (!api?.getScriptTrees || !api.updateScriptTreesWith) return [];

  const shouldRemove = (node: RawScriptNode): boolean => {
    if (!node.id || isSelfCompanionScript(node)) return false;
    return cleanRefs.some((ref) => matchesScriptRef(node, ref));
  };

  let currentTrees: RawScriptNode[] = [];
  try {
    currentTrees = api.getScriptTrees({ type: 'global' }) || [];
  } catch {
    return [];
  }

  let hasMatch = false;
  const check = (nodes: RawScriptNode[]) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      if (node.type === 'folder' && Array.isArray(node.scripts)) {
        check(node.scripts);
      } else if (shouldRemove(node)) {
        hasMatch = true;
        return;
      }
    }
  };
  check(currentTrees);
  if (!hasMatch) return [];

  const removedNames: string[] = [];
  try {
    api.updateScriptTreesWith(
      (trees) => {
        const filterNodes = (nodes: RawScriptNode[]): RawScriptNode[] => {
          const out: RawScriptNode[] = [];
          for (const node of nodes) {
            if (!node || typeof node !== 'object') continue;
            if (node.type === 'folder' && Array.isArray(node.scripts)) {
              node.scripts = filterNodes(node.scripts);
              out.push(node);
            } else if (shouldRemove(node)) {
              removedNames.push(String(node.name || node.id || ''));
            } else {
              out.push(node);
            }
          }
          return out;
        };
        return filterNodes(trees);
      },
      { type: 'global' },
    );
  } catch (err) {
    console.warn('[ThemeCompanion] 删除关联酒馆助手脚本失败:', err);
  }

  return removedNames;
}

/**
 * 启动美化 ↔ 酒馆助手脚本联动监听
 */
export function startScriptBindingWatcher(): () => void {
  registerExclusiveScriptCleaner((themeName) => {
    const { refs } = getExclusiveBoundScripts(themeName);
    if (refs.length === 0) return [];
    return removeHelperScriptsByRefs(refs);
  });

  const stopThemeWatch = watch(
    () => appStore.activeTheme,
    (next) => {
      if (next) {
        syncHelperScriptsForTheme(next);
      }
    },
  );

  const stopBindingsWatch = watch(
    () => appStore.settings.scriptBindings,
    () => {
      if (appStore.activeTheme) {
        syncHelperScriptsForTheme(appStore.activeTheme);
      }
    },
    { deep: true },
  );

  // 启动后延迟一次校准，确保当前激活美化的联动脚本状态与配置一致
  const initTimer = setTimeout(() => {
    if (appStore.activeTheme) {
      syncHelperScriptsForTheme(appStore.activeTheme);
    }
  }, 800);

  return () => {
    registerExclusiveScriptCleaner(null);
    clearTimeout(initTimer);
    if (_coPushTimer) {
      clearInterval(_coPushTimer);
      _coPushTimer = null;
    }
    stopThemeWatch();
    stopBindingsWatch();
  };
}
