import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canMove, createFolder, deleteNode, editNode, moveNode } from '../extension/lib/editorModel.js';
import { emptyTree } from '../extension/lib/normalize.js';

const a = { title: 'A', url: 'https://a.example/' };
const b = { title: 'B', url: 'https://b.example/' };
const root = (root, ...indices) => ({ root, indices });
const bar = (...indices) => root('toolbar', ...indices);
const tree = { ...emptyTree(), toolbar: [a, b, { title: 'Folder', children: [{ title: 'Nested', children: [] }] }] };

test('reorders siblings and moves between nested folders and roots without mutating the original', () => {
  const reordered = moveNode(tree, bar(0), bar(1), 'after');
  assert.deepEqual(reordered.toolbar.slice(0, 2), [b, a]);
  const nested = moveNode(reordered, bar(0), bar(2, 0), 'inside');
  assert.deepEqual(nested.toolbar[1].children[0].children, [b]);
  const mobile = moveNode(nested, bar(1, 0, 0), root('mobile'), 'inside');
  assert.deepEqual(mobile.mobile, [b]);
  assert.deepEqual(tree.toolbar.slice(0, 2), [a, b]);
});

test('prevents self, cycle and invalid-root moves', () => {
  for (const [from, to, where] of [
    [bar(2), bar(2, 0), 'inside'], [bar(2), bar(2, 0), 'before'], [bar(2), bar(2), 'inside'],
    [bar(), bar(0), 'before'], [bar(0), bar(1), 'inside'], [bar(0), root('invalid'), 'inside'],
  ]) {
    assert.equal(canMove(tree, from, to, where), false);
    assert.throws(() => moveNode(tree, from, to, where), /No se puede mover/);
  }
});

test('edits titles and URLs, creates empty folders and deletes nested content', () => {
  const edited = editNode(tree, bar(0), { title: ' Nuevo ', url: ' https://new.example/ ' });
  assert.deepEqual(edited.toolbar[0], { title: 'Nuevo', url: 'https://new.example/' });
  const renamed = editNode(edited, bar(2), { title: 'Renamed' });
  assert.equal(renamed.toolbar[2].title, 'Renamed');
  const created = createFolder(renamed, bar(2), ' Empty ');
  assert.deepEqual(created.toolbar[2].children[1], { title: 'Empty', children: [] });
  assert.deepEqual(deleteNode(created, bar(2)).toolbar, edited.toolbar.slice(0, 2));
  for (const url of ['', 'no scheme', 'java\tscript:alert(1)', '\u0000 data:text/plain,demo']) {
    assert.throws(() => editNode(tree, bar(0), { title: 'A', url }), /URL/);
  }
  assert.throws(() => createFolder(tree, bar(), ' '), /nombre/);
  assert.throws(() => deleteNode(tree, bar()), /raíz/);
});

test('GitHub Pages serves exact copies of the extension editor and all its dependencies', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  for (const file of ['editor.html', 'editor.js', 'editor.css', 'options.css', 'lib/bookmarksHtml.js',
    'lib/editorModel.js', 'lib/github.js', 'lib/normalize.js', 'lib/webExtension.js']) {
    assert.equal(await read('../docs/' + (file === 'editor.html' ? 'index.html' : file)), await read('../extension/' + file), file);
  }
});
