import { applyBrowserTree, readBrowserTree } from './lib/browserBookmarks.js';
import { parseBookmarksHtml, serializeBookmarksHtml } from './lib/bookmarksHtml.js';
import {
  createGist, defaults, findBookmarkSyncGist, getAuthenticatedUser, githubClientId, pollDeviceFlow, readRemote,
  startDeviceFlow, testConnection, writeRemote,
} from './lib/github.js';
import { deduplicateTree, mergeTrees, emptyTree } from './lib/normalize.js';
import { webExtension } from './lib/webExtension.js';

const alarmName = 'bookmark-sync';
let isSyncing = false;

async function configureAlarm() {
  const { config } = await webExtension.storage.local.get('config');
  if (config?.autoSync) {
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

async function run(action, input, deviceCode) {
  if (action === 'startDeviceFlow') return startDeviceFlow(githubClientId);
  if (action === 'pollDeviceFlow') return pollDeviceFlow(githubClientId, deviceCode);
  const { config: saved } = await webExtension.storage.local.get('config');
  const config = { ...defaults, ...saved, ...input };
  const options = { mode: config.dedupMode };
  if (action === 'testConnection') return testConnection(config);
  if (action === 'createGist') return { gistId: await createGist(config, serializeBookmarksHtml(emptyTree())) };
  if (action === 'getUser') return getAuthenticatedUser(config);
  if (action === 'findGist') return findBookmarkSyncGist(config);

  const local = await readBrowserTree();
  if (action === 'scanLocal') return deduplicateTree(local, options).stats;
  if (action === 'cleanupLocal') {
    const { tree, stats } = deduplicateTree(local, options);
    await applyBrowserTree(tree, undefined, local);
    return { message: `Limpieza completada: ${stats.duplicatesRemoved} duplicados eliminados.` };
  }

  const remote = await readRemote(config);
  if (action === 'download' && remote.html === null) throw new Error('No hay un archivo de marcadores en GitHub.');
  const remoteTree = remote.html === null || action === 'upload' ? emptyTree() : parseBookmarksHtml(remote.html);
  const result = action === 'sync' ? mergeTrees(local, remoteTree, options)
    : deduplicateTree(action === 'upload' ? local : remoteTree, options);
  if (action !== 'download') await writeRemote(config, serializeBookmarksHtml(result.tree), remote);
  if (action !== 'upload') await applyBrowserTree(result.tree, undefined, local);
  await webExtension.storage.local.set({ lastSync: { at: Date.now(), error: '' } });
  return { message: 'Operación completada.' };
}

const accountActions = new Set(['getUser', 'findGist', 'startDeviceFlow', 'pollDeviceFlow']);

async function dispatch(action, input, deviceCode) {
  if (accountActions.has(action)) return run(action, input, deviceCode);
  if (isSyncing) throw new Error('Hay otra operación en curso. Vuelve a intentarlo.');
  isSyncing = true;
  try {
    return await run(action, input);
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

const actions = new Set(['sync', 'upload', 'download', 'cleanupLocal', 'scanLocal', 'testConnection', 'createGist', ...accountActions]);
webExtension.runtime.onMessage.addListener(({ action, config, deviceCode } = {}, _sender, reply) => {
  if (!actions.has(action)) return false;
  dispatch(action, config, deviceCode).then(
    (value) => reply({ ok: true, value }),
    (error) => reply({ ok: false, error: error.message }),
  );
  return true;
});

webExtension.runtime.onInstalled.addListener(backgroundAlarmSetup);
webExtension.runtime.onStartup.addListener(backgroundAlarmSetup);
webExtension.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.config) void backgroundAlarmSetup();
});
webExtension.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === alarmName && !isSyncing) void dispatch('sync').catch(() => {});
});
