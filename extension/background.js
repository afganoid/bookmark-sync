import { applyBrowserTree, readBrowserTree } from './lib/browserBookmarks.js';
import { parseBookmarksHtml, serializeBookmarksHtml } from './lib/bookmarksHtml.js';
import {
  createGist, defaults, destinationKey, findBookmarkSyncGist, getAuthenticatedUser, githubClientId, isConfigured, pollDeviceFlow, readRemote,
  startDeviceFlow, testConnection, writeRemote,
} from './lib/github.js';
import { canonicalUrl, deduplicateTree, emptyTree, isExecutableUrl, mergeTrees, mergeTreesThreeWay, rootKeys } from './lib/normalize.js';
import { webExtension } from './lib/webExtension.js';

const alarmName = 'bookmark-sync';
let isSyncing = false;
let applyingBookmarks = false;
let mutationTimer;

async function fingerprint(html) {
  if (html === null) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(html));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function readBaseline(state, destination) {
  if (!state || state.destination !== destination) return undefined;
  if (Object.hasOwn(state, 'remoteFingerprint')) return state;
  const [localFingerprint, remoteFingerprint] = await Promise.all([
    fingerprint(state.localHtml ?? state.baselineHtml),
    fingerprint(state.remoteHtml),
  ]);
  const compact = { destination, baselineHtml: state.baselineHtml, localFingerprint, remoteFingerprint };
  await webExtension.storage.local.set({ syncState: compact });
  return compact;
}

function preserveLocalLinks(tree, local) {
  function restore(nodes, previous, orphans) {
    const result = structuredClone(nodes);
    const collect = (source, target) => {
      const urls = new Set();
      source.forEach((node, index) => {
        if ('children' in node) {
          collect(node.children, target?.find((folder) => 'children' in folder && folder.title === node.title)?.children);
        } else if (isExecutableUrl(node.url) && !urls.has(canonicalUrl(node.url))) {
          urls.add(canonicalUrl(node.url));
          if (target) target.splice(index, 0, node);
          else orphans.push(node);
        }
      });
    };
    collect(previous, result);
    return [...result, ...orphans];
  }
  return Object.fromEntries(rootKeys.map((key) => [key, restore(tree[key], local[key], [])]));
}

async function applyTree(tree, local) {
  applyingBookmarks = true;
  try {
    await applyBrowserTree(tree, undefined, local);
  } finally {
    applyingBookmarks = false;
  }
}

async function configureAlarm() {
  const { config } = await webExtension.storage.local.get('config');
  if (config?.autoSync && isConfigured(config)) {
    const periodInMinutes = Math.max(5, Number(config.interval) || defaults.interval);
    await webExtension.alarms.create(alarmName, { periodInMinutes });
  } else {
    await webExtension.alarms.clear(alarmName);
  }
}

async function backgroundAlarmSetup() {
  try {
    await configureAlarm();
  } catch (error) {
    console.error('No se pudo programar la sincronización.', error);
  }
}

async function run(action, input, deviceCode, editor) {
  if (action === 'startDeviceFlow') return startDeviceFlow(githubClientId);
  if (action === 'pollDeviceFlow') return pollDeviceFlow(githubClientId, deviceCode);
  const { config: saved } = await webExtension.storage.local.get('config');
  const config = { ...defaults, ...saved, ...input };
  const options = { mode: config.dedupMode };
  if (action === 'testConnection') return testConnection(config);
  if (action === 'createGist') return { gistId: await createGist(config, serializeBookmarksHtml(emptyTree())) };
  if (action === 'getUser') return getAuthenticatedUser(config);
  if (action === 'findGist') return findBookmarkSyncGist(config);

  const destination = destinationKey(config);
  const { syncState } = await webExtension.storage.local.get('syncState');
  const baseline = await readBaseline(syncState, destination);
  const syncOptions = { ...options, keepEmpty: true, syncableOnly: true };
  const clean = (tree) => deduplicateTree(tree, syncOptions).tree;
  if (action === 'saveEditor') {
    if (editor.destination !== destination) throw new Error('Cambió el destino de GitHub. Vuelve a abrir el editor.');
    const remote = await readRemote(config);
    if (remote.html !== editor.previousHtml) throw new Error('El archivo cambió en GitHub. Recarga antes de guardar.');
    parseBookmarksHtml(editor.html);
    let base = baseline;
    if (!base && remote.html !== null) {
      const baselineHtml = serializeBookmarksHtml(clean(parseBookmarksHtml(remote.html)));
      if (serializeBookmarksHtml(clean(await readBrowserTree())) === baselineHtml) {
        const [localFingerprint, remoteFingerprint] = await Promise.all([fingerprint(baselineHtml), fingerprint(remote.html)]);
        base = { destination, baselineHtml, localFingerprint, remoteFingerprint };
      }
    }
    await writeRemote(config, editor.html, remote);
    await webExtension.storage.local.set({
      lastSyncedHtml: editor.html,
      ...(base ? { syncState: base } : {}),
    });
    return { html: editor.html };
  }

  const local = await readBrowserTree();
  if (action === 'scanLocal') return deduplicateTree(local, options).stats;
  if (action === 'cleanupLocal') {
    const { tree, stats } = deduplicateTree(local, options);
    await applyTree(tree, local);
    return { message: `Limpieza completada: ${stats.duplicatesRemoved} duplicados eliminados.` };
  }

  const remote = await readRemote(config);
  if (action === 'download' && remote.html === null) throw new Error('No hay un archivo de marcadores en GitHub.');
  const localTree = clean(local);
  const localHtml = serializeBookmarksHtml(localTree);
  const [localFingerprint, remoteFingerprint] = await Promise.all([fingerprint(localHtml), fingerprint(remote.html)]);
  const localChanged = localFingerprint !== baseline?.localFingerprint;
  const remoteChanged = remoteFingerprint !== baseline?.remoteFingerprint;
  if (action === 'sync' && !localChanged && !remoteChanged) {
    const { lastSync } = await webExtension.storage.local.get('lastSync');
    if (lastSync?.error) await webExtension.storage.local.set({ lastSync: { at: Date.now(), error: '' } });
    return { message: 'No hay cambios para sincronizar.' };
  }
  if (action === 'sync' && baseline && remote.html === null && remoteChanged) {
    throw new Error('Ya no existe el archivo de marcadores en GitHub. Usa Subir para restaurarlo.');
  }
  const remoteTree = remote.html === null || action === 'upload' ? emptyTree() : clean(parseBookmarksHtml(remote.html));
  let result;
  if (action === 'upload' || (action === 'sync' && !remoteChanged)) result = localTree;
  else if (action === 'download' || !localChanged) result = remoteTree;
  else if (baseline) result = mergeTreesThreeWay(parseBookmarksHtml(baseline.baselineHtml), localTree, remoteTree, syncOptions).tree;
  else result = mergeTrees(localTree, remoteTree, syncOptions).tree;

  const html = serializeBookmarksHtml(result);
  const shouldWrite = action === 'upload' || (action === 'sync' && localChanged);
  if (shouldWrite && remote.html !== html) await writeRemote(config, html, remote);
  const shouldApply = action === 'download' || (action === 'sync' && (!baseline || remoteChanged));
  let appliedFingerprint = localFingerprint;
  if (shouldApply) {
    const appliedTree = preserveLocalLinks(result, local);
    await applyTree(appliedTree, local);
    appliedFingerprint = await fingerprint(serializeBookmarksHtml(clean(appliedTree)));
  }
  await webExtension.storage.local.set({
    lastSync: { at: Date.now(), error: '' },
    syncState: {
      destination, baselineHtml: html, remoteFingerprint: shouldWrite ? await fingerprint(html) : remoteFingerprint,
      localFingerprint: appliedFingerprint,
    },
  });
  return { message: 'Operación completada.' };
}

const accountActions = new Set(['getUser', 'findGist', 'startDeviceFlow', 'pollDeviceFlow']);

async function dispatch(action, input, deviceCode, editor) {
  if (accountActions.has(action)) return run(action, input, deviceCode);
  if (isSyncing) throw new Error('Hay otra operación en curso. Vuelve a intentarlo.');
  isSyncing = true;
  try {
    return await run(action, input, deviceCode, editor);
  } catch (error) {
    if (['sync', 'upload', 'download'].includes(action)) {
      const { lastSync } = await webExtension.storage.local.get('lastSync');
      await webExtension.storage.local.set({ lastSync: { ...lastSync, error: error.message } });
    }
    throw error;
  } finally {
    isSyncing = false;
  }
}

const actions = new Set(['sync', 'upload', 'download', 'saveEditor', 'cleanupLocal', 'scanLocal', 'testConnection', 'createGist', ...accountActions]);
webExtension.runtime.onMessage.addListener(({ action, config, deviceCode, editor } = {}, _sender, reply) => {
  if (!actions.has(action)) return false;
  dispatch(action, action === 'saveEditor' ? undefined : config, deviceCode, editor).then(
    (value) => reply({ ok: true, value }),
    (error) => reply({ ok: false, error: error.message }),
  );
  return true;
});

webExtension.runtime.onInstalled.addListener(backgroundAlarmSetup);

async function automaticallySync() {
  try {
    const { config } = await webExtension.storage.local.get('config');
    if (!config?.autoSync || !isConfigured(config) || isSyncing) return;
    await dispatch('sync');
  } catch {
    // dispatch records the error for the popup.
  }
}

webExtension.runtime.onStartup.addListener(async () => {
  await Promise.all([backgroundAlarmSetup(), automaticallySync()]);
});
webExtension.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.config) void backgroundAlarmSetup();
});
webExtension.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === alarmName) return automaticallySync();
});

function scheduleMutationSync() {
  clearTimeout(mutationTimer);
  mutationTimer = setTimeout(() => {
    if (isSyncing) scheduleMutationSync();
    else void automaticallySync();
  }, 5000);
}

for (const event of ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered']) {
  webExtension.bookmarks[event]?.addListener(() => {
    if (!applyingBookmarks) scheduleMutationSync();
  });
}
