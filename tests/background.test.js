import test from 'node:test';
import assert from 'node:assert/strict';
import { serializeBookmarksHtml } from '../extension/lib/bookmarksHtml.js';
import { emptyTree } from '../extension/lib/normalize.js';

test('service worker schedules alarms, rejects concurrent operations, and protects local data on remote errors', async (t) => {
  const handlers = {};
  const event = (key) => ({ addListener: (fn) => { handlers[key] = fn; } });
  const config = { mode: 'gist', token: 'test', gistId: 'abc', autoSync: true, interval: 15 };
  const storage = { config };
  const alarms = [];
  let request, response;
  let writes = 0;

  t.mock.method(globalThis, 'fetch', (url, { method }) => {
    assert.equal(url, 'https://api.github.com/gists/abc');
    if (method !== 'GET') writes++;
    request?.();
    return response;
  });
  globalThis.chrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: storage[key] }),
        set: async (data) => Object.assign(storage, data),
      },
      onChanged: event('storage'),
    },
    runtime: { onMessage: event('message'), onStartup: event('startup'), onInstalled: event('installed') },
    alarms: {
      onAlarm: event('alarm'),
      create: async (name, options) => { alarms.push([name, options]); },
      clear: async (name) => { alarms.push([name]); },
    },
    bookmarks: {
      getTree: async () => [{ id: '0', children: [{ id: '1', children: [] }, { id: '2', children: [] }] }],
    },
  };
  t.after(() => { delete globalThis.chrome; });
  await import('../extension/background.js');
  await handlers.startup();
  assert.deepEqual(alarms, [['bookmark-sync', { periodInMinutes: 15 }]]);
  config.autoSync = false;
  await handlers.installed();
  assert.deepEqual(alarms.at(-1), ['bookmark-sync']);

  const send = (action) => new Promise((reply) => {
    assert.equal(handlers.message({ action }, undefined, reply), true);
  });
  assert.deepEqual(await send('scanLocal'), { ok: true, value: {
    originalBookmarks: 0, uniqueBookmarks: 0, duplicatesRemoved: 0, emptyFoldersRemoved: 0,
  } });
  let unblock;
  const started = new Promise((resolve) => { request = resolve; });
  response = new Promise((resolve) => { unblock = resolve; });
  const missing = send('download');
  await started;
  assert.match((await send('sync')).error, /otra operación/);
  unblock({ ok: true, json: async () => ({ public: false, files: {} }) });
  assert.match((await missing).error, /No hay un archivo/);
  assert.match(storage.lastSync.error, /No hay un archivo/);
  assert.equal(storage.lastSync.at, undefined);

  response = { ok: true, json: async () => ({ public: false, files: { 'bookmarks.html': { content: '<h1>Otro HTML</h1>' } } }) };
  assert.match((await send('sync')).error, /archivo HTML/);
  assert.equal(writes, 0);

  response = { ok: true, json: async () => ({ public: false, files: { 'bookmarks.html': { content: serializeBookmarksHtml(emptyTree()) } } }) };
  assert.equal((await send('sync')).ok, true);
  assert.equal(storage.lastSync.error, '');
  assert.equal(typeof storage.lastSync.at, 'number');
  assert.equal(writes, 0);
});
