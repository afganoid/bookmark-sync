import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deduplicateTree, emptyTree } from '../extension/lib/normalize.js';
import { applyBrowserTree, readBrowserTree } from '../extension/lib/browserBookmarks.js';

const managed = { id: '8', title: 'Managed', folderType: 'managed', unmodifiable: 'managed', children: [] };
const bookmark = (title, url = 'https://example.com/') => ({ title, url });

function browser({ mobile = false, rejectUrl, roots = [
    { id: '1', title: 'Barre de favoris', children: [{ id: '4', ...bookmark('Antes') }] },
    { id: '2', title: 'Autres favoris', children: [] },
    ...(mobile ? [{ id: '3', title: 'Favoris mobiles', children: [] }] : []),
    structuredClone(managed),
  ] } = {}) {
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

test('declares both background entry points and a Firefox MV3 add-on ID', async () => {
  const manifest = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url)));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.background, {
    service_worker: 'background.js', scripts: ['background.js'], type: 'module',
  });
  assert.deepEqual(manifest.browser_specific_settings.gecko, {
    id: 'bookmark-sync@afganoid.github.io', strict_min_version: '121.0',
  });
});

test('finds Firefox roots by ID and deduplicates the menu without moving it into Other Bookmarks', async () => {
  const unique = bookmark('Menú', 'https://menu.example/');
  const menuTitle = 'Marcadores del menú (Bookmark Sync)';
  const { roots, calls, api } = browser({ roots: [
    { id: 'menu________', title: 'Menü', children: [
      { id: 'menu-child-1', ...unique },
      { id: 'separator', type: 'separator', title: '', url: undefined },
      { id: 'menu-child-2', ...bookmark('Repetido') },
    ] },
    { id: 'toolbar_____', title: 'Lesezeichen-Symbolleiste', children: [{ id: 'toolbar-child', ...bookmark('Barra') }],
      url: undefined },
    { id: 'unfiled_____', title: 'Weitere Lesezeichen', children: [{ id: 'other-child', ...bookmark('Otros', 'https://other.example/') }] },
    { id: 'mobile______', title: 'Mobile Lesezeichen', children: [{ id: 'mobile-child', ...bookmark('Móvil', 'https://mobile.example/') }] },
  ] });
  const initial = await readBrowserTree(api);
  assert.deepEqual(initial, {
    toolbar: [bookmark('Barra')],
    other: [bookmark('Otros', 'https://other.example/'), { title: menuTitle, children: [unique, bookmark('Repetido')] }],
    mobile: [bookmark('Móvil', 'https://mobile.example/')],
  });
  const { tree, stats } = deduplicateTree(initial);
  assert.equal(stats.duplicatesRemoved, 1);
  await applyBrowserTree(tree, api, initial);
  assert.deepEqual(await readBrowserTree(api), tree);
  assert.deepEqual(calls, [
    ['create', 'menu________', 'Menú'], ['remove', 'menu-child-1'], ['remove', 'menu-child-2'],
  ]);
  assert.deepEqual(roots[0].children.map(({ title }) => title), ['', 'Menú']);

  const chromium = browser();
  await applyBrowserTree(tree, chromium.api);
  assert.deepEqual(await readBrowserTree(chromium.api), tree);
  assert.equal(chromium.roots[1].children[1].title, menuTitle);
  await applyBrowserTree(emptyTree(), api, tree);
  assert.deepEqual(await readBrowserTree(api), emptyTree());
  assert.equal(roots.length, 4);
});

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
