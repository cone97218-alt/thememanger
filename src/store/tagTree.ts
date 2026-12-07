import type { TagItem } from '../types';

export interface FlattenedTagNode {
  tag: TagItem;
  depth: number;
  hasChildren: boolean;
}

export function findTagByNameAndParent(
  tags: TagItem[],
  name: string,
  parentId: string | null,
): TagItem | undefined {
  return tags.find((t) => t.name === name && (t.parentId || null) === (parentId || null));
}

/**
 * 创建标签（支持 "父级/子级/孙级" 自动构建 N 级链条）
 */
export function createTagInList(
  tags: TagItem[],
  rawName: string,
  parentId: string | null = null,
): TagItem | null {
  const segments = rawName
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return null;

  let currentParentId: string | null = parentId || null;
  let lastTag: TagItem | null = null;

  for (const seg of segments) {
    const exist = findTagByNameAndParent(tags, seg, currentParentId);
    if (exist) {
      lastTag = exist;
      currentParentId = exist.id;
    } else {
      const tag: TagItem = {
        id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: seg,
        parentId: currentParentId,
        themes: [],
      };
      tags.push(tag);
      lastTag = tag;
      currentParentId = tag.id;
    }
  }

  return lastTag;
}

/**
 * 删除标签（其直接子标签自动提升至上一级，避免误删子树）
 */
export function deleteTagFromList(tags: TagItem[], tagId: string): TagItem[] {
  const target = tags.find((t) => t.id === tagId);
  const fallbackParent = target?.parentId ?? null;
  tags.forEach((t) => {
    if (t.parentId === tagId) {
      t.parentId = fallbackParent;
    }
  });
  return tags.filter((t) => t.id !== tagId);
}

/**
 * 同层级标签排序：将 sourceId 移动到 targetId 所在位置
 */
export function reorderTagsInList(tags: TagItem[], sourceId: string, targetId: string): void {
  if (!sourceId || !targetId || sourceId === targetId) return;
  const fromIdx = tags.findIndex((t) => t.id === sourceId);
  const toIdx = tags.findIndex((t) => t.id === targetId);
  if (fromIdx < 0 || toIdx < 0) return;
  if ((tags[fromIdx].parentId || null) !== (tags[toIdx].parentId || null)) return;
  const [moved] = tags.splice(fromIdx, 1);
  tags.splice(toIdx, 0, moved);
}

export function getRootTagsFromList(tags: TagItem[]): TagItem[] {
  const idSet = new Set(tags.map((t) => t.id));
  return tags.filter((t) => !t.parentId || !idSet.has(t.parentId));
}

export function getChildTagsFromList(tags: TagItem[], parentId: string): TagItem[] {
  return tags.filter((t) => t.parentId === parentId);
}

export function getDescendantTagIdsFromList(tags: TagItem[], tagId: string): string[] {
  const result: string[] = [];
  const visited = new Set<string>();
  const stack = [tagId];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    result.push(curr);
    for (const t of tags) {
      if (t.parentId === curr && !visited.has(t.id)) {
        stack.push(t.id);
      }
    }
  }
  return result;
}

export function getTagAncestryFromList(tags: TagItem[], tagId: string): TagItem[] {
  const byId = new Map(tags.map((t) => [t.id, t]));
  const chain: TagItem[] = [];
  const visited = new Set<string>();
  let curr = byId.get(tagId);
  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    chain.unshift(curr);
    curr = curr.parentId ? byId.get(curr.parentId) : undefined;
  }
  return chain;
}

export function getTagThemeSetFromList(tags: TagItem[], tagId: string): Set<string> {
  const descIds = new Set(getDescendantTagIdsFromList(tags, tagId));
  const set = new Set<string>();
  tags.forEach((t) => {
    if (descIds.has(t.id)) {
      t.themes.forEach((n) => set.add(n));
    }
  });
  return set;
}

export function flattenTagTree(tags: TagItem[]): FlattenedTagNode[] {
  const result: FlattenedTagNode[] = [];
  const visited = new Set<string>();

  const walk = (nodes: TagItem[], depth: number) => {
    for (const node of nodes) {
      if (visited.has(node.id)) continue;
      visited.add(node.id);
      const children = getChildTagsFromList(tags, node.id);
      result.push({ tag: node, depth, hasChildren: children.length > 0 });
      if (children.length > 0) {
        walk(children, depth + 1);
      }
    }
  };

  walk(getRootTagsFromList(tags), 0);
  return result;
}
