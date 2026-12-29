import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalUrl, deduplicateTree, emptyTree, isExecutableUrl, mergeTrees, mergeTreesThreeWay, rootForName } from '../extension/lib/normalize.js';

const bookmark = (url, title = url) => ({ title, url });
const folder = (title, ...children) => ({ title, children });

test('detects executable schemes despite capitalization or whitespace', () => {
  for (const url of [' JaVa\tscript:demo ', '\nVB\rSCRIPT:demo', 'DATA:text/plain,demo']) {
    assert.equal(isExecutableUrl(url), true);
  }
  for (const url of ['', 'https://example.org/javascript:demo', 'javascript.example:demo']) {
    assert.equal(isExecutableUrl(url), false);
  }
});

test('counts every local executable bookmark without removing the unique copies', () => {
  const script = bookmark('javascript:void(0)');
  const data = bookmark('data:text/plain,demo');
  const normal = bookmark('https://example.org');
  const { tree, stats } = deduplicateTree({ toolbar: [script, script, folder('Local', data, normal)] });
  assert.equal(stats.nonSyncableBookmarks, 3);
  assert.equal(stats.duplicatesRemoved, 1);
  assert.deepEqual(tree.toolbar, [script, folder('Local', data, normal)]);
});

test('normalizes URL origins and root slashes without changing path or query identity', () => {
  assert.equal(canonicalUrl('  HTTP://Example.COM:80  '), 'http://example.com/');
  assert.equal(canonicalUrl('HTTPS://Example.COM:443?X=1#top'), 'https://example.com/?X=1#top');
  assert.equal(canonicalUrl('HTTPS://Example.COM:8080/Ya/../Ab%2f?q=2&q=1'), 'https://example.com:8080/Ya/../Ab%2f?q=2&q=1');
  assert.equal(canonicalUrl('JAVASCRIPT:alert(1)'), 'javascript:alert(1)');
  assert.equal(canonicalUrl(' not a URL '), 'not a URL');
});

test('recognizes root names from Chromium and Firefox exports', () => {
  assert.equal(rootForName('  BARra de marcadores '), 'toolbar');
  assert.equal(rootForName('Favorites bar'), 'toolbar');
  assert.equal(rootForName('Bookmarks Toolbar'), 'toolbar');
  assert.equal(rootForName('Otros marcadores'), 'other');
  assert.equal(rootForName('Marcadores de dispositivos mo\u0301viles'), 'mobile');
  assert.equal(rootForName('Projects'), undefined);
});

const first = bookmark('https://Example.com', 'Primero');
const second = bookmark('https://example.com/p?x=2');
const duplicate = bookmark('HTTPS://EXAMPLE.COM:443/');
const sample = {
  toolbar: [first, folder('Bookmarks Bar', folder('Barra de marcadores', duplicate,
    folder('  Dev ', second))), folder('dEV', second)],
  other: [folder('Repetido', duplicate), folder('Vacía')],
  mobile: [second],
};

test('cleans nested roots, merges siblings, and removes global duplicates and empty folders', () => {
  assert.deepEqual(deduplicateTree(sample), {
    tree: { toolbar: [first, folder('  Dev ', second)], other: [], mobile: [] },
    stats: { originalBookmarks: 6, uniqueBookmarks: 2, duplicatesRemoved: 4, emptyFoldersRemoved: 2, nonSyncableBookmarks: 0 },
  });
  assert.equal(sample.toolbar.length, 3);
});

test('per-folder mode keeps useful copies in different folders or roots', () => {
  assert.deepEqual(deduplicateTree(sample, { mode: 'per-folder' }), {
    tree: { toolbar: [first, folder('  Dev ', second)], other: [folder('Repetido', duplicate)], mobile: [second] },
    stats: { originalBookmarks: 6, uniqueBookmarks: 4, duplicatesRemoved: 2, emptyFoldersRemoved: 1, nonSyncableBookmarks: 0 },
  });
});

test('repeated merges are idempotent in both modes and accept an empty backup', () => {
  for (const mode of ['global', 'per-folder']) {
    const options = { mode };
    const remote = { other: [folder('Repos', bookmark('https://github.com'))] };
    const firstSync = mergeTrees(sample, remote, options);
    assert.deepEqual(mergeTrees(firstSync.tree, remote, options).tree, firstSync.tree);
    assert.deepEqual(mergeTrees(firstSync.tree, firstSync.tree, options).tree, firstSync.tree);
    assert.deepEqual(mergeTrees(emptyTree(), emptyTree(), options), {
      tree: emptyTree(),
      stats: { originalBookmarks: 0, uniqueBookmarks: 0, duplicatesRemoved: 0, emptyFoldersRemoved: 0, nonSyncableBookmarks: 0 },
    });
  }
});

test('two browsers converge to the same stored order, including inside shared folders', () => {
  const a = bookmark('https://a.example/');
  const b = bookmark('https://b.example/');
  const c = bookmark('https://c.example/');
  const initialRemote = { ...emptyTree(), toolbar: [folder('List', b, a)] };
  const browserA = { ...emptyTree(), toolbar: [folder('LIST', a, b)] };
  const browserB = { ...emptyTree(), toolbar: [folder('list', a, c, b)] };

  const syncedA = mergeTrees(browserA, initialRemote).tree;
  assert.deepEqual(syncedA, initialRemote);
  const syncedB = mergeTrees(browserB, syncedA).tree;
  assert.deepEqual(syncedB, { ...emptyTree(), toolbar: [folder('List', b, a, c)] });
  const nextA = mergeTrees(syncedA, syncedB).tree;
  assert.deepEqual(nextA, syncedB);
  assert.deepEqual(mergeTrees(syncedB, nextA).tree, nextA);
});

test('three-way merge keeps local reorder, remote deletions and new entries on both sides', () => {
  const [a, b, c, d, e] = [...'abcde'].map((key) => bookmark(`https://${key}.example/`));
  const tree = (...children) => ({ ...emptyTree(), toolbar: [folder('List', ...children)] });
  const base = tree(a, b, c);
  assert.deepEqual(mergeTreesThreeWay(base, tree(c, b, a, d), tree(a, c, e)).tree, tree(c, e, a, d));
  assert.deepEqual(mergeTreesThreeWay(base, tree(c, b, a), tree(b, a, c)).tree, tree(b, a, c));
  assert.deepEqual(mergeTreesThreeWay(base, emptyTree(), base).tree, emptyTree());
  assert.deepEqual(mergeTreesThreeWay(base, emptyTree(), tree(a, b, c, d)).tree, tree(d));
});

test('three-way merge propagates a cross-root move while retaining unrelated remote work', () => {
  const baseline = { ...emptyTree(), toolbar: [first] };
  const local = { ...emptyTree(), other: [first] };
  const remote = { ...baseline, mobile: [second] };
  assert.deepEqual(mergeTreesThreeWay(baseline, local, remote).tree, { ...local, mobile: [second] });
});

test('three-way merge carries title edits to a concurrently moved URL without retaining the old copy', () => {
  const base = { ...emptyTree(), toolbar: [first] };
  const edited = { ...base, toolbar: [{ ...first, title: 'Edited' }, second] };
  const moved = { ...emptyTree(), other: [folder('Work', { ...first, url: 'https://example.com/' })] };
  const result = {
    ...emptyTree(), toolbar: [second], other: [folder('Work', { title: 'Edited', url: 'https://example.com/' })],
  };
  for (const mode of ['global', 'per-folder']) {
    assert.deepEqual(mergeTreesThreeWay(base, moved, edited, { mode }).tree, result);
    assert.deepEqual(mergeTreesThreeWay(base, edited, moved, { mode }).tree, result);
  }
  assert.equal(edited.toolbar[0].title, 'Edited');
  assert.equal(moved.other[0].children[0].title, first.title);
});
