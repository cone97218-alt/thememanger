import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTagInList,
  deleteTagFromList,
  flattenTagTree,
  getDescendantTagIdsFromList,
  getTagAncestryFromList,
  getTagThemeSetFromList,
  reorderTagsInList,
} from '../src/store/tagTree.ts';
import type { TagItem } from '../src/types.ts';

describe('tagTree N-level hierarchy', () => {
  it('auto-builds nested path segments and deduplicates existing parents', () => {
    const tags: TagItem[] = [];
    const leaf1 = createTagInList(tags, '风格 / 暗色 / 极简');
    const leaf2 = createTagInList(tags, '风格 / 暗色 / 赛博');

    assert.ok(leaf1 && leaf2);
    assert.equal(tags.length, 4);
    assert.equal(leaf1.parentId, leaf2.parentId);

    const chain = getTagAncestryFromList(tags, leaf1.id);
    assert.deepEqual(
      chain.map((t) => t.name),
      ['风格', '暗色', '极简'],
    );
  });

  it('promotes direct children to grandparent when deleting a middle tag', () => {
    const tags: TagItem[] = [];
    const leaf = createTagInList(tags, 'A / B / C')!;
    const root = tags.find((t) => t.name === 'A')!;
    const mid = tags.find((t) => t.name === 'B')!;

    const next = deleteTagFromList(tags, mid.id);
    assert.equal(next.length, 2);
    assert.equal(next.find((t) => t.id === leaf.id)?.parentId, root.id);
  });

  it('handles cyclic parentId references without infinite recursion', () => {
    const tags: TagItem[] = [
      { id: 't1', name: 'One', parentId: 't2', themes: ['ThemeA'] },
      { id: 't2', name: 'Two', parentId: 't1', themes: ['ThemeB'] },
    ];
    const desc = getDescendantTagIdsFromList(tags, 't1');
    assert.deepEqual(desc.sort(), ['t1', 't2']);

    const themes = getTagThemeSetFromList(tags, 't1');
    assert.deepEqual(Array.from(themes).sort(), ['ThemeA', 'ThemeB']);
  });

  it('reorders siblings within the same parent level only', () => {
    const tags: TagItem[] = [
      { id: 'r1', name: 'Root1', parentId: null, themes: [] },
      { id: 'r2', name: 'Root2', parentId: null, themes: [] },
      { id: 'c1', name: 'Child1', parentId: 'r1', themes: [] },
    ];
    reorderTagsInList(tags, 'r2', 'r1');
    assert.deepEqual(
      tags.filter((t) => t.parentId === null).map((t) => t.id),
      ['r2', 'r1'],
    );

    // Cross-level reorder should be ignored
    reorderTagsInList(tags, 'c1', 'r2');
    assert.equal(tags[0].id, 'r2');
  });

  it('flattens tree in depth-first order with accurate depth and hasChildren', () => {
    const tags: TagItem[] = [];
    createTagInList(tags, '暗色 / 护眼');
    createTagInList(tags, '浅色');
    const flat = flattenTagTree(tags);
    assert.deepEqual(
      flat.map((n) => ({ name: n.tag.name, depth: n.depth, hasChildren: n.hasChildren })),
      [
        { name: '暗色', depth: 0, hasChildren: true },
        { name: '护眼', depth: 1, hasChildren: false },
        { name: '浅色', depth: 0, hasChildren: false },
      ],
    );
  });
});
