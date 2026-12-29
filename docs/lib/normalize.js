export const rootKeys = ['toolbar', 'other', 'mobile'];

const rootNames = {
  toolbar: ['toolbar', 'bookmarks bar', 'bookmark bar', 'bookmarks toolbar', 'favorites bar',
    'bar of favorites', 'barra de marcadores', 'barra de favoritos', 'barra de herramientas de marcadores'],
  other: ['other', 'other bookmarks', 'other favorites', 'bookmarks menu', 'otros marcadores',
    'otros favoritos', 'menú de marcadores'],
  mobile: ['mobile', 'mobile bookmarks', 'mobile favorites', 'marcadores móviles',
    'marcadores de dispositivos móviles', 'favoritos móviles'],
};

const folded = (name) => (name ?? '').normalize('NFC').trim().toLowerCase();

export function rootForName(title) {
  return rootKeys.find((key) => rootNames[key].includes(folded(title)));
}

export function emptyTree() {
  return Object.fromEntries(rootKeys.map((key) => [key, []]));
}

export function isExecutableUrl(url) {
  return /^(?:javascript|vbscript|data):/i.test(url.trim().replace(/[\t\r\n]/g, ''));
}

export function canonicalUrl(url) {
  const value = url.trim();
  try {
    const parsed = new URL(value);
    const parts = /^[a-z][a-z\d+.-]*:\/\/([^/?#]*)([^?#]*)([?#][\s\S]*)?$/i.exec(value);
    if (!parts) return value.replace(/^[^:]+:/, parsed.protocol);
    const [, authority, path, suffix = ''] = parts;
    const userInfo = authority.slice(0, authority.lastIndexOf('@') + 1);
    return `${parsed.protocol}//${userInfo}${parsed.host}${path || '/'}${suffix}`;
  } catch {
    return value;
  }
}

export function deduplicateTree(tree, { mode = 'global', keepEmpty = false, syncableOnly = false } = {}) {
  const stats = {
    originalBookmarks: 0, uniqueBookmarks: 0, duplicatesRemoved: 0, emptyFoldersRemoved: 0, nonSyncableBookmarks: 0,
  };
  const globalUrls = new Set();

  function clean(nodes, root) {
    const urls = mode === 'per-folder' ? new Set() : globalUrls;
    const folders = new Map();
    const combined = [];

    function collect(siblings) {
      for (const node of siblings) {
        if ('url' in node) {
          combined.push(node);
        } else if (root && rootForName(node.title) === root) {
          collect(node.children);
        } else {
          const key = folded(node.title);
          if (!folders.has(key)) {
            const folder = { title: node.title, children: [] };
            folders.set(key, folder);
            combined.push(folder);
          }
          folders.get(key).children.push(...node.children);
        }
      }
    }

    collect(nodes);
    const result = [];
    for (const node of combined) {
      if ('url' in node) {
        stats.originalBookmarks++;
        if (isExecutableUrl(node.url)) {
          stats.nonSyncableBookmarks++;
          if (syncableOnly) continue;
        }
        const key = canonicalUrl(node.url);
        if (!urls.has(key)) {
          urls.add(key);
          result.push({ title: node.title, url: node.url.trim() });
          stats.uniqueBookmarks++;
        }
      } else {
        const children = clean(node.children);
        if (children.length || keepEmpty) result.push({ title: node.title, children });
        else stats.emptyFoldersRemoved++;
      }
    }
    return result;
  }

  const result = emptyTree();
  for (const key of rootKeys) result[key] = clean(tree[key] ?? [], key);
  stats.duplicatesRemoved = stats.originalBookmarks - stats.uniqueBookmarks;
  return { tree: result, stats };
}

export function mergeTrees(localTree, remoteTree, options) {
  const combined = emptyTree();
  for (const key of rootKeys) combined[key] = [...(remoteTree[key] ?? []), ...(localTree[key] ?? [])];
  return deduplicateTree(combined, options);
}

const nodeKey = (node) => 'url' in node ? 'url:' + canonicalUrl(node.url) : 'folder:' + folded(node.title);
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function bookmarkLocations(tree) {
  const locations = new Map();
  function walk(nodes, path) {
    for (const node of nodes) {
      if ('children' in node) walk(node.children, [...path, nodeKey(node)]);
      else {
        const key = canonicalUrl(node.url);
        if (locations.has(key)) locations.set(key, null);
        else locations.set(key, { path, nodes, node });
      }
    }
  }
  for (const root of rootKeys) walk(tree[root] ?? [], [root]);
  return locations;
}

export function mergeTreesThreeWay(baseline, local, remote, options) {
  const leftTree = structuredClone(local);
  const rightTree = structuredClone(remote);
  const [baseLocations, leftLocations, rightLocations] = [baseline, leftTree, rightTree].map(bookmarkLocations);
  for (const [key, base] of baseLocations) {
    const left = leftLocations.get(key);
    const right = rightLocations.get(key);
    if (!base || !left || !right) continue;
    const [stationary, moved] = same(base.path, left.path) ? [left, right] : [right, left];
    if (!same(stationary.path, base.path) || same(moved.path, base.path)) continue;
    if (moved.node.title === base.node.title) moved.node.title = stationary.node.title;
    stationary.nodes.splice(stationary.nodes.indexOf(stationary.node), 1);
  }

  function mergeList(base, left, right) {
    if (same(left, base)) return right;
    if (same(right, base) || same(left, right)) return left;

    const toMap = (nodes) => new Map(nodes.map((node) => [nodeKey(node), node]));
    const [baseMap, leftMap, rightMap] = [base, left, right].map(toMap);
    const merged = new Map();
    for (const key of new Set([...leftMap.keys(), ...rightMap.keys()])) {
      const [old, l, r] = [baseMap, leftMap, rightMap].map((map) => map.get(key));
      let node = same(l, old) ? r : same(r, old) ? l : r ?? l;
      if (node && 'children' in node && (l && r || old)) {
        const children = mergeList(old?.children ?? [], l?.children ?? [], r?.children ?? []);
        node = !children.length && (!l || !r) && node.title === old.title ? undefined : { title: node.title, children };
      }
      if (node) merged.set(key, node);
    }

    const leftOrder = [...leftMap.keys()].filter((key) => merged.has(key));
    const rightOrder = [...rightMap.keys()].filter((key) => merged.has(key));
    const existingOnBoth = (key) => leftMap.has(key) && rightMap.has(key) && baseMap.has(key);
    const baseOrder = [...baseMap.keys()].filter(existingOnBoth);
    const remoteReordered = !same(rightOrder.filter(existingOnBoth), baseOrder);
    const localReordered = !same(leftOrder.filter(existingOnBoth), baseOrder);
    const [primary, secondary] = localReordered && !remoteReordered
      ? [leftOrder, rightOrder] : [rightOrder, leftOrder];
    const order = [...primary];
    const present = new Set(order);
    let cursor = 0;
    for (const key of secondary) {
      if (present.has(key)) cursor = order.indexOf(key) + 1;
      else {
        order.splice(cursor++, 0, key);
        present.add(key);
      }
    }
    return order.map((key) => merged.get(key));
  }

  return deduplicateTree(Object.fromEntries(rootKeys.map((key) => [
    key, mergeList(baseline[key] ?? [], leftTree[key] ?? [], rightTree[key] ?? []),
  ])), options);
}
