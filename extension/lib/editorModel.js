import { isExecutableUrl, rootKeys } from './normalize.js';

function nodesAt(tree, { root, indices }) {
  if (!rootKeys.includes(root)) throw new Error('Carpeta no válida.');
  let nodes = tree[root];
  for (const index of indices) {
    nodes = nodes?.[index]?.children;
    if (!nodes) throw new Error('Carpeta no válida.');
  }
  return nodes;
}

function parentOf({ root, indices }) {
  if (!indices.length) throw new Error('No se puede modificar una raíz.');
  return { root, indices: indices.slice(0, -1) };
}

export function getNode(tree, path) {
  const node = nodesAt(tree, parentOf(path))[path.indices.at(-1)];
  if (!node) throw new Error('No se encontró el elemento.');
  return node;
}

const contains = (parent, child) => parent.root === child.root
  && parent.indices.length <= child.indices.length
  && parent.indices.every((index, depth) => index === child.indices[depth]);

export function canMove(tree, from, to, position) {
  try {
    getNode(tree, from);
    if (contains(from, to)) return false;
    if (position === 'inside') nodesAt(tree, to);
    else if (position === 'before' || position === 'after') getNode(tree, to);
    else return false;
    return true;
  } catch {
    return false;
  }
}

export function moveNode(tree, from, to, position) {
  if (!canMove(tree, from, to, position)) throw new Error('No se puede mover el elemento a ese lugar.');
  const next = structuredClone(tree);
  const source = nodesAt(next, parentOf(from));
  const target = nodesAt(next, position === 'inside' ? to : parentOf(to));
  const sourceIndex = from.indices.at(-1);
  let targetIndex = position === 'inside' ? target.length : to.indices.at(-1) + Number(position === 'after');
  if (source === target && sourceIndex < targetIndex) targetIndex--;
  const [node] = source.splice(sourceIndex, 1);
  target.splice(targetIndex, 0, node);
  return next;
}

export function editNode(tree, path, { title, url }) {
  const next = structuredClone(tree);
  const node = getNode(next, path);
  if ('url' in node) {
    const value = url?.replace(/^[\s\u0000-\u001f\u007f-\u009f]+|[\s\u0000-\u001f\u007f-\u009f]+$/g, '');
    if (!value || isExecutableUrl(value)) throw new Error('Introduce una URL no vacía y no ejecutable.');
    try { new URL(value); } catch { throw new Error('Introduce una URL válida con su esquema.'); }
    node.url = value;
  } else if (!title.trim()) throw new Error('Introduce un nombre para la carpeta.');
  node.title = title.trim();
  return next;
}

export function createFolder(tree, path, title) {
  if (!title.trim()) throw new Error('Introduce un nombre para la carpeta.');
  const next = structuredClone(tree);
  nodesAt(next, path).push({ title: title.trim(), children: [] });
  return next;
}

export function deleteNode(tree, path) {
  getNode(tree, path);
  const next = structuredClone(tree);
  nodesAt(next, parentOf(path)).splice(path.indices.at(-1), 1);
  return next;
}
