import { parseBookmarksHtml, serializeBookmarksHtml } from './lib/bookmarksHtml.js';
import { canMove, createFolder, deleteNode, editNode, getNode, moveNode } from './lib/editorModel.js';
import { defaults, destinationKey, findBookmarkSyncGist, isConfigured, readRemote, writeRemote } from './lib/github.js';
import { emptyTree, rootKeys } from './lib/normalize.js';
import { webExtension } from './lib/webExtension.js';

const get = (id) => document.getElementById(id);
const extension = /^(?:chrome|moz)-extension:$/.test(location.protocol) ? webExtension : undefined;
const roots = { toolbar: 'Barra de marcadores', other: 'Otros marcadores', mobile: 'Marcadores móviles' };
const formFields = ['mode', 'token', 'gistId', 'owner', 'repo', 'branch', 'path'];
const storageKey = 'bookmark-sync-config';
const tokenKey = 'bookmark-sync-token';
let config, remote, tree, savedTree, edit, dragged;
let busy = false;
const closed = new Set();
const pathKey = ({ root, indices }) => [root, ...indices].join('/');
const isDirty = () => Boolean(tree && serializeBookmarksHtml(tree) !== savedTree);

function notice(message, error = false) {
  get('status').textContent = message;
  get('status').classList.toggle('error', error);
}

function refreshControls() {
  const dirty = isDirty();
  get('dirty').hidden = !dirty;
  get('save').disabled = busy || !dirty;
  get('reload').hidden = !extension || (!config && !busy);
  get('reload').disabled = busy;
  get('workspace').inert = busy;
  get('connection').inert = busy;
}

async function run(operation) {
  if (busy) return;
  busy = true;
  refreshControls();
  try {
    await operation();
  } catch (error) {
    notice(error.message, true);
  } finally {
    busy = false;
    refreshControls();
  }
}

function readForm() {
  return { ...defaults, ...Object.fromEntries(formFields.map((key) => [key, get(key).value.trim()])),
    path: get('path').value.trim() || defaults.path };
}

function destinationFields(source) {
  return Object.fromEntries(formFields.filter((key) => key !== 'token' && Object.hasOwn(source, key))
    .map((key) => [key, source[key]]));
}

function loadPageConfig() {
  const saved = JSON.parse(localStorage.getItem(storageKey));
  const destination = destinationFields(saved ?? {});
  if (saved && Object.hasOwn(saved, 'token')) {
    localStorage.setItem(storageKey, JSON.stringify(destination));
  }
  return { ...destination, token: sessionStorage.getItem(tokenKey) ?? '' };
}

function showFields() {
  const repo = get('mode').value === 'repo';
  get('gist-fields').hidden = repo;
  get('repo-fields').hidden = !repo;
}

function discardChanges() {
  return !isDirty() || confirm('¿Descartar los cambios sin guardar?');
}

async function load(target) {
  if (!isConfigured(target)) throw new Error('Completa el token y el destino de GitHub.');
  notice('Cargando marcadores…');
  const result = await readRemote(target);
  const next = result.html === null ? emptyTree() : parseBookmarksHtml(result.html);
  config = target;
  remote = result;
  tree = next;
  savedTree = serializeBookmarksHtml(tree);
  closed.clear();
  get('destination').textContent = config.mode === 'repo' ? config.owner + '/' + config.repo : 'Gist privado';
  get('workspace').hidden = false;
  render();
  notice(result.html === null ? 'El archivo todavía no existe. Crea una carpeta para empezar.' : 'Marcadores cargados.');
  if (!extension) {
    localStorage.setItem(storageKey, JSON.stringify(destinationFields(target)));
    sessionStorage.setItem(tokenKey, target.token);
  }
}

async function loadExtension() {
  const { config: saved } = await extension.storage.local.get('config');
  get('settings').hidden = isConfigured(saved);
  if (!isConfigured(saved)) throw new Error('Configura un destino de GitHub en la extensión.');
  return load({ ...defaults, ...saved });
}

function openDialog(path, kind) {
  const node = kind === 'edit' ? getNode(tree, path) : null;
  edit = { path, kind };
  get('dialog-title').textContent = !node ? 'Nueva carpeta' : 'url' in node ? 'Editar marcador' : 'Renombrar carpeta';
  get('title').value = node?.title ?? '';
  get('url').value = node?.url ?? '';
  get('url-field').hidden = node?.url === undefined;
  get('edit-error').textContent = '';
  get('edit-dialog').showModal();
  get('title').focus();
}

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function button(label, handler, accessibleLabel = label) {
  const node = element('button', '', label);
  node.type = 'button';
  node.setAttribute('aria-label', accessibleLabel);
  node.addEventListener('click', handler);
  return node;
}

function bindDrop(row, path, folder, root) {
  function position(event) {
    if (root) return 'inside';
    const { top, height } = row.getBoundingClientRect();
    const y = (event.clientY - top) / height;
    if (!folder) return y < .5 ? 'before' : 'after';
    return y < .25 ? 'before' : y > .75 ? 'after' : 'inside';
  }
  row.addEventListener('dragover', (event) => {
    const where = position(event);
    delete row.dataset.drop;
    if (!dragged || !canMove(tree, dragged, path, where)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    row.dataset.drop = where;
  });
  row.addEventListener('dragleave', (event) => {
    if (!row.contains(event.relatedTarget)) delete row.dataset.drop;
  });
  row.addEventListener('drop', (event) => {
    delete row.dataset.drop;
    const where = position(event);
    if (!dragged || !canMove(tree, dragged, path, where)) return;
    event.preventDefault();
    tree = moveNode(tree, dragged, path, where);
    dragged = undefined;
    closed.clear();
    render();
  });
}

function renderNode(node, path) {
  const root = path.indices.length === 0;
  const folder = 'children' in node;
  const name = node.title || node.url;
  const key = pathKey(path);
  const item = element('li', root ? 'bookmark-root' : '');
  const row = element('div', 'bookmark-row');
  row.dataset.path = key;
  item.append(row);
  if (!root) {
    row.draggable = true;
    row.append(element('span', 'bookmark-grip', '⠿'));
    row.addEventListener('dragstart', (event) => {
      dragged = path;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', key);
    });
    row.addEventListener('dragend', () => {
      dragged = undefined;
      for (const target of document.querySelectorAll('[data-drop]')) delete target.dataset.drop;
    });
  }
  let list;
  if (folder) {
    list = element('ul', 'bookmark-list');
    const toggle = button('', () => {
      if (closed.has(key)) closed.delete(key);
      else closed.add(key);
      updateToggle();
    });
    function updateToggle() {
      list.hidden = closed.has(key);
      toggle.textContent = list.hidden ? '▸' : '▾';
      toggle.setAttribute('aria-label', (list.hidden ? 'Expandir ' : 'Contraer ') + name);
      toggle.setAttribute('aria-expanded', String(!list.hidden));
    }
    updateToggle();
    row.append(toggle);
    item.append(list);
    node.children.forEach((child, index) => list.append(renderNode(child, { ...path, indices: [...path.indices, index] })));
  }
  const label = element('span', 'bookmark-label', name);
  if (!folder && node.title) label.append(element('span', 'bookmark-url', node.url));
  row.append(label);
  if (folder) row.append(button('Nueva carpeta', () => openDialog(path, 'create'), 'Nueva carpeta en ' + name));
  if (!root) {
    row.append(button('Editar', () => openDialog(path, 'edit'), 'Editar ' + name));
    row.append(button('Borrar', () => {
      if (node.children?.length && !confirm('¿Borrar esta carpeta y todo su contenido?')) return;
      tree = deleteNode(tree, path);
      closed.clear();
      render();
    }, 'Borrar ' + name));
  }
  bindDrop(row, path, folder, root);
  return item;
}

function render() {
  const list = element('ul', 'bookmark-list');
  for (const root of rootKeys) list.append(renderNode({ title: roots[root], children: tree[root] }, { root, indices: [] }));
  get('tree').replaceChildren(list);
  refreshControls();
}

get('edit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const { path, kind } = edit;
    const title = get('title').value;
    tree = kind === 'create' ? createFolder(tree, path, title) : editNode(tree, path, { title, url: get('url').value });
    closed.delete(pathKey(path));
    get('edit-dialog').close();
    render();
  } catch (error) {
    get('edit-error').textContent = error.message;
  }
});

get('cancel').addEventListener('click', () => get('edit-dialog').close());
get('mode').addEventListener('change', showFields);
get('connection').addEventListener('submit', (event) => {
  event.preventDefault();
  if (discardChanges()) void run(() => load(readForm()));
});
get('find').addEventListener('click', () => run(async () => {
  const gist = await findBookmarkSyncGist(readForm());
  if (!gist) throw new Error('No se encontró un Gist privado con bookmarks.html.');
  get('gistId').value = gist.gistId;
  notice('Gist detectado. Pulsa Cargar para abrirlo.');
}));
get('settings').addEventListener('click', () => run(() => extension.runtime.openOptionsPage()));
get('reload').addEventListener('click', () => { if (discardChanges()) void run(loadExtension); });
get('save').addEventListener('click', () => run(async () => {
  if (!isDirty()) return;
  const html = serializeBookmarksHtml(tree);
  notice('Guardando en GitHub…');
  if (extension) {
    const response = await extension.runtime.sendMessage({
      action: 'saveEditor', editor: { destination: destinationKey(config), previousHtml: remote.html, html },
    });
    if (!response?.ok) throw new Error(response?.error ?? 'No se pudo comunicar con la extensión.');
  } else {
    const latest = await readRemote(config);
    if (latest.html !== remote.html) throw new Error('El archivo cambió en GitHub. Recarga antes de guardar.');
    await writeRemote(config, html, latest);
  }
  remote = { html };
  savedTree = html;
  notice('Cambios guardados en GitHub.');
}));

window.addEventListener('beforeunload', (event) => {
  if (isDirty()) event.preventDefault();
});

if (extension) {
  void run(loadExtension);
} else {
  get('connection').hidden = false;
  let saved;
  try {
    saved = loadPageConfig();
  } catch {
    notice('No se pudo leer la configuración guardada.', true);
  }
  const initial = { ...defaults, ...saved };
  for (const key of formFields) get(key).value = initial[key];
  showFields();
  if (isConfigured(initial)) void run(() => load(initial));
}
