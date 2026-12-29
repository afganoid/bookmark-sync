import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBrowserTree, readBrowserTree } from '../extension/lib/browserBookmarks.js';
import { emptyTree } from '../extension/lib/normalize.js';

const managed = { id: '8', title: 'Managed', folderType: 'managed', unmodifiable: 'managed', children: [] };
const bookmark = (title, url = 'https://example.com/') => ({ title, url });

function browser({ mobile = false, rejectUrl } = {}) {
  const roots = [
    { id: '1', title: 'Barre de favoris', children: [{ id: '4', ...bookmark('Antes') }] },
    { id: '2', title: 'Autres favoris', children: [] },
    ...(mobile ? [{ id: '3', title: 'Favoris mobiles', children: [] }] : []),
    structuredClone(managed),
  ];
  const calls = [];
  const find = (nodes, id) => {
    for (const node of nodes) {
      if (node.id === id) return node;
      const nested = find(node.children ?? [], id);
      if (nested) return nested;
    }
  };
  const remove = (nodes, id) => {
    const index = nodes.findIndex((node) => node.id === id);
    if (index >= 0) nodes.splice(index, 1);
    else for (const node of nodes) remove(node.children ?? [], id);
  };

  return { roots, calls, api: {
    getTree: async () => [{ id: '0', children: structuredClone(roots) }],
    create: async ({ parentId, ...node }) => {
      calls.push(['create', parentId, node.title]);
      if ('url' in node && node.url === rejectUrl) throw new Error('URL rechazada');
      const result = { id: String(100 + calls.length), ...node };
      if (!('url' in result)) result.children = [];
      find(roots, parentId).children.push(result);
      return result;
    },
    remove: async (id) => { calls.push(['remove', id]); remove(roots, id); },
    removeTree: async (id) => { calls.push(['removeTree', id]); remove(roots, id); },
  } };
}

test('uses permanent root IDs, preserves managed roots and round-trips a mobile backup if the root is missing', async () => {
  for (const mobile of [false, true]) {
    const { roots, calls, api } = browser({ mobile });
    const original = await readBrowserTree(api);
    assert.deepEqual(original, { ...emptyTree(), toolbar: [bookmark('Antes')] });
    const next = { ...emptyTree(), mobile: [{ title: 'Trabajo', children: [bookmark('Después')] }] };
    await applyBrowserTree(next, api, original);
    assert.deepEqual(await readBrowserTree(api), next);
    const container = roots.find((root) => root.id === (mobile ? '3' : '2'));
    assert.equal(container.children[0].title, mobile ? 'Trabajo' : 'Marcadores móviles (Bookmark Sync)');
    assert.deepEqual(roots.at(-1), managed);
    calls.length = 0;
    await applyBrowserTree(next, api, next);
    assert.deepEqual(calls, []);
    await applyBrowserTree(emptyTree(), api, next);
    assert.deepEqual(await readBrowserTree(api), emptyTree());
  }
});

test('rejects stale snapshots and rolls back new nodes on a creation error without dropping existing bookmarks', async () => {
  const rejectUrl = 'bad:url';
  const { calls, api } = browser({ rejectUrl });
  const original = await readBrowserTree(api);
  const next = { ...emptyTree(), toolbar: [bookmark('Nueva'), { title: 'Carpeta', children: [bookmark('Error', rejectUrl)] }] };
  await assert.rejects(applyBrowserTree(next, api, emptyTree()), /marcadores locales cambiaron/);
  assert.deepEqual(calls, []);
  await assert.rejects(applyBrowserTree(next, api, original), /URL rechazada/);
  assert.deepEqual(await readBrowserTree(api), original);
  assert.ok(!calls.some((call) => call[1] === '4'));
});
