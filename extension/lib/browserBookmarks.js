import { emptyTree, rootForName, rootKeys } from './normalize.js';
import { webExtension } from './webExtension.js';

const ids = { toolbar: ['1', 'toolbar_____'], other: ['2', 'unfiled_____'], mobile: ['3', 'mobile______'] };
const types = { toolbar: 'bookmarks-bar', other: 'other', mobile: 'mobile' };
const mobileLabel = 'Marcadores móviles (Bookmark Sync)';
const menuLabel = 'Marcadores del menú (Bookmark Sync)';

const hasUrl = (node) => typeof node.url === 'string';
const serializable = (node) => node.type !== 'separator';
const readChildren = (nodes = []) => nodes.filter(serializable).map(readNode);

function readNode(node) {
  return hasUrl(node)
    ? { title: node.title, url: node.url }
    : { title: node.title, children: readChildren(node.children) };
}

function removeNode(api, node) {
  return hasUrl(node) || !serializable(node) ? api.remove(node.id) : api.removeTree(node.id);
}

function useRoot(nodes, key) {
  return nodes.find((node) => ids[key].includes(node.id) && !node.unmodifiable && !node.url)
    ?? nodes.find((node) => node.folderType === types[key] && !node.unmodifiable)
    ?? nodes.find((node) => !node.folderType && !node.unmodifiable && !node.url && rootForName(node.title) === key);
}

async function snapshot(api) {
  const [root] = await api.getTree();
  const nodes = root?.children ?? [];
  const roots = Object.fromEntries(rootKeys.map((key) => [key, useRoot(nodes, key)]));
  const menu = nodes.find((node) => node.id === 'menu________' && !node.unmodifiable);
  if (!roots.toolbar || !roots.other || roots.toolbar.id === roots.other.id) {
    throw new Error('No se encontraron las carpetas de marcadores editables del navegador.');
  }

  const tree = emptyTree();
  const menuChildren = [];
  for (const key of rootKeys) {
    for (const node of readChildren(roots[key]?.children)) {
      if (key === 'other' && !hasUrl(node) && node.title === mobileLabel) {
        tree.mobile.push(...node.children);
      } else if (key === 'other' && !hasUrl(node) && node.title === menuLabel) {
        menuChildren.push(...node.children);
      } else {
        tree[key].push(node);
      }
    }
  }
  menuChildren.push(...readChildren(menu?.children));
  if (menuChildren.length) tree.other.push({ title: menuLabel, children: menuChildren });
  return { tree, roots, menu };
}

export async function readBrowserTree(api = webExtension.bookmarks) {
  return (await snapshot(api)).tree;
}

export async function applyBrowserTree(tree, api = webExtension.bookmarks, expected) {
  const { tree: current, roots, menu } = await snapshot(api);
  if (expected && JSON.stringify(current) !== JSON.stringify(expected)) {
    throw new Error('Los marcadores locales cambiaron durante la operación. Vuelve a intentarlo.');
  }
  if (JSON.stringify(current) === JSON.stringify(tree)) return;

  const changes = [];
  function plan(root, next) {
    if (!root) return;
    const existing = root.children ?? [];
    if (JSON.stringify(readChildren(existing)) !== JSON.stringify(next)) {
      changes.push({ parentId: root.id, existing, next });
    }
  }
  const menuChildren = [];
  const other = tree.other.filter((node) => {
    if (!menu || hasUrl(node) || node.title !== menuLabel) return true;
    menuChildren.push(...node.children);
    return false;
  });
  if (!roots.mobile && tree.mobile.length) other.push({ title: mobileLabel, children: tree.mobile });
  plan(roots.toolbar, tree.toolbar);
  plan(roots.other, other);
  plan(roots.mobile, tree.mobile);
  plan(menu, menuChildren);
  const created = [];
  async function add(parentId, node, topLevel = false) {
    const bookmark = hasUrl(node);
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
    for (const child of existing.filter(serializable)) await removeNode(api, child);
  }
}
