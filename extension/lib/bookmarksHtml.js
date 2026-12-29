import { emptyTree, rootForName, rootKeys } from './normalize.js';

const labels = { toolbar: 'Bookmarks Bar', other: 'Other Bookmarks', mobile: 'Mobile Bookmarks' };
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const escaped = Object.fromEntries(Object.entries(entities).map(([key, value]) => [value, `&${key};`]));
const escapeHtml = (value) => value.replace(/[&<>"'\u00a0]/g, (char) => escaped[char]);

function decode(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, key) => {
    if (key[0] !== '#') return Object.hasOwn(entities, key.toLowerCase()) ? entities[key.toLowerCase()] : entity;
    const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : '\ufffd';
  });
}

export function serializeBookmarksHtml(tree) {
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>', '<H1>Bookmarks</H1>', '<DL><p>',
  ];

  function append(nodes, indent) {
    for (const node of nodes) {
      if ('url' in node) {
        lines.push(`${indent}<DT><A HREF="${escapeHtml(node.url)}">${escapeHtml(node.title)}</A>`);
      } else {
        lines.push(`${indent}<DT><H3${node.toolbar ? ' PERSONAL_TOOLBAR_FOLDER="true"' : ''}>${escapeHtml(node.title)}</H3>`);
        lines.push(`${indent}<DL><p>`);
        append(node.children, indent + '    ');
        lines.push(`${indent}</DL><p>`);
      }
    }
  }

  append(rootKeys.map((key) => ({
    title: labels[key], toolbar: key === 'toolbar', children: tree[key] ?? [],
  })), '    ');
  lines.push('</DL><p>', '');
  return lines.join('\n');
}

function attributes(tag) {
  const result = new Map();
  for (const [, key, double, single, plain] of tag.matchAll(
    /([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  )) {
    result.set(key.toLowerCase(), decode(double ?? single ?? plain ?? ''));
  }
  return result;
}

export function parseBookmarksHtml(html) {
  if (!/^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype\s+netscape-bookmark-file-1\s*>/i.test(html)) {
    throw new Error('No es un archivo HTML de marcadores: falta la cabecera Netscape.');
  }
  const tree = emptyTree();
  const lists = [];
  let pending, entry;
  let sawList = false;
  const tokens = /<!--[\s\S]*?(?:-->|$)|<\/?[a-z!](?:"[^"]*"|'[^']*'|[^"'<>])*?>|[^<]+|</gi;

  for (const [token] of html.matchAll(tokens)) {
    if (token.startsWith('<!--')) continue;
    const tag = /^<(\/?)(dl|dt|dd|h3|a)(?=[\s/>])/i.exec(token);
    if (!tag) {
      if (entry && (token[0] !== '<' || token === '<')) entry.text += token;
      continue;
    }
    const [, close, rawName] = tag;
    const name = rawName.toLowerCase();
    const current = lists.at(-1);

    if (!close && name === 'dl') {
      sawList = true;
      lists.push(pending ?? current ?? tree.other);
      pending = undefined;
    } else if (close && name === 'dl') {
      if (!current || entry) throw new Error('El HTML de marcadores está incompleto.');
      lists.pop();
      pending = undefined;
    } else if (!close && (name === 'dt' || name === 'dd')) {
      pending = undefined;
    } else if (current && !close && (name === 'h3' || name === 'a')) {
      if (entry) throw new Error('El HTML de marcadores contiene entradas incompletas.');
      pending = undefined;
      entry = { name, attrs: attributes(token.slice(1 + name.length, -1)), text: '' };
    } else if (close && entry?.name === name) {
      const title = decode(entry.text);
      if (name === 'a') {
        const url = entry.attrs.get('href')?.replace(/^[\s\u0000-\u001f\u007f-\u009f]+|[\s\u0000-\u001f\u007f-\u009f]+$/g, '');
        if (!url) throw new Error('El HTML contiene un marcador sin URL.');
        if (!/^(?:javascript|vbscript|data):/i.test(url.replace(/[\t\r\n]/g, ''))) current.push({ title, url });
      } else {
        const key = lists.length === 1
          && (entry.attrs.get('personal_toolbar_folder')?.toLowerCase() === 'true'
            ? 'toolbar' : rootForName(title));
        if (key) pending = tree[key];
        else {
          pending = [];
          current.push({ title, children: pending });
        }
      }
      entry = undefined;
    }
  }

  if (!sawList || lists.length || entry) throw new Error('No es un archivo HTML de marcadores completo.');
  return tree;
}
