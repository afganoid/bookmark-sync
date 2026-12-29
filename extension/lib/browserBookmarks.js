import { emptyTree, rootForName, rootKeys } from './normalize.js';

const ids = { toolbar: '1', other: '2', mobile: '3' };
const types = { toolbar: 'bookmarks-bar', other: 'other', mobile: 'mobile' };
const mobileLabel = 'Marcadores móviles (Bookmark Sync)';

function readNode(node) {
  return 'url' in node
    ? { title: node.title, url: node.url }
    : { title: node.title, children: (node.children ?? []).map(readNode) };
}

function removeNode(api, node) {
  return 'url' in node ? api.remove(node.id) : api.removeTree(node.id);
}

function useRoot(nodes, key) {
  return nodes.find((node) => node.id === ids[key] && !node.unmodifiable && !node.url)
    ?? nodes.find((node) => node.folderType === types[key] && !node.unmodifiable)
    ?? nodes.find((node) => !node.folderType && !node.unmodifiable && !node.url && rootForName(node.title) === key);
}

async function snapshot(api) {
  const [root] = await api.getTree();
  const nodes = root?.children ?? [];
  const roots = Object.fromEntries(rootKeys.map((key) => [key, useRoot(nodes, key)]));
  if (!roots.toolbar || !roots.other || roots.toolbar.id === roots.other.id) {
    throw new Error('No se encontraron las carpetas de marcadores editables del navegador.');
  }

  const tree = emptyTree();
  for (const key of rootKeys) {
    for (const node of roots[key]?.children ?? []) {
      if (key === 'other' && !('url' in node) && node.title === mobileLabel) {
        tree.mobile.push(...(node.children ?? []).map(readNode));
      } else {
        tree[key].push(readNode(node));
      }
    }
  }
  return { tree, roots };
}

export async function readBrowserTree(api = chrome.bookmarks) {
  return (await snapshot(api)).tree;
}

export async function applyBrowserTree(tree, api = chrome.bookmarks, expected) {
  const { tree: current, roots } = await snapshot(api);
  if (expected && JSON.stringify(current) !== JSON.stringify(expected)) {
    throw new Error('Los marcadores locales cambiaron durante la operación. Vuelve a intentarlo.');
  }
  if (JSON.stringify(current) === JSON.stringify(tree)) return;

  const changes = [];
  for (const key of rootKeys) {
    if (!roots[key]) continue;
    const existing = roots[key].children ?? [];
    const next = key === 'other' && !roots.mobile && tree.mobile.length
      ? [...tree.other, { title: mobileLabel, children: tree.mobile }]
      : tree[key];
    if (JSON.stringify(existing.map(readNode)) !== JSON.stringify(next)) {
      changes.push({ parentId: roots[key].id, existing, next });
    }
  }
  const created = [];
  async function add(parentId, node, topLevel = false) {
    const bookmark = 'url' in node;
    const result = await api.create({ parentId, title: node.title, ...(bookmark ? { url: node.url } : {}) });
    if (topLevel) created.push(bookmark ? { id: result.id, url: node.url } : { id: result.id });
    if (!bookmark) {
      for (const child of node.children) await add(result.id, child);
    }
  }

  try {
    for (const { parentId, next } of changes) {
      for (const child of next) await add(parentId, child, true);
    }
  } catch (error) {
    const rolledBack = await Promise.allSettled(created.map((node) => removeNode(api, node)));
    if (rolledBack.some((result) => result.status === 'rejected')) {
      throw new Error('No se pudo completar la copia local; revisa si quedaron marcadores temporales.');
    }
    throw error;
  }

  for (const { existing } of changes) {
    for (const child of existing) await removeNode(api, child);
  }
}
