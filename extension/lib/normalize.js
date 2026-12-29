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

export function deduplicateTree(tree, { mode = 'global' } = {}) {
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
        if (isExecutableUrl(node.url)) stats.nonSyncableBookmarks++;
        const key = canonicalUrl(node.url);
        if (!urls.has(key)) {
          urls.add(key);
          result.push({ title: node.title, url: node.url.trim() });
          stats.uniqueBookmarks++;
        }
      } else {
        const children = clean(node.children);
        if (children.length) result.push({ title: node.title, children });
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
