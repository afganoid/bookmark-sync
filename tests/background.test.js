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
  let request, response, localBookmarks = [];
  let expectedUrl = 'https://api.github.com/gists/abc';
  let expectedBody;
  let writes = 0;

  t.mock.method(globalThis, 'fetch', (url, { method, body }) => {
    assert.equal(url, expectedUrl);
    if (expectedBody) assert.deepEqual(JSON.parse(body), expectedBody);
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
      getTree: async () => [{ id: '0', children: [{ id: '1', children: localBookmarks }, { id: '2', children: [] }] }],
    },
  };
  t.after(() => { delete globalThis.chrome; });
  await import('../extension/background.js');
  await handlers.startup();
  assert.deepEqual(alarms, [['bookmark-sync', { periodInMinutes: 15 }]]);
  config.autoSync = false;
  await handlers.installed();
  assert.deepEqual(alarms.at(-1), ['bookmark-sync']);

  const send = (action, input) => new Promise((reply) => {
    assert.equal(handlers.message({ action, ...input }, undefined, reply), true);
  });
  assert.deepEqual(await send('scanLocal'), { ok: true, value: {
    originalBookmarks: 0, uniqueBookmarks: 0, duplicatesRemoved: 0, emptyFoldersRemoved: 0, nonSyncableBookmarks: 0,
  } });
  localBookmarks = [{ title: 'Solo local', url: 'javascript:void(0)' }];
  assert.equal((await send('scanLocal')).value.nonSyncableBookmarks, 1);
  localBookmarks = [];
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

  function respond(url, payload, status = 200) {
    expectedUrl = url;
    response = { ok: status === 200, status, json: async () => payload };
  }
  respond('https://api.github.com/user', { login: 'octocat', name: 'Octocat', avatar_url: '' });
  assert.deepEqual(await send('getUser'), { ok: true, value: { login: 'octocat', name: 'Octocat', avatarUrl: '' } });
  respond('https://api.github.com/user', {}, 401);
  assert.match((await send('getUser')).error, /HTTP 401/);

  respond('https://api.github.com/gists?per_page=100&page=1', []);
  assert.deepEqual(await send('findGist'), { ok: true, value: null });
  respond('https://api.github.com/gists?per_page=100&page=1', [
    { id: 'abc', public: false, description: 'Bookmark Sync', updated_at: '2026-05-01', files: { 'bookmarks.html': {} } },
  ]);
  assert.deepEqual(await send('findGist'), { ok: true, value: { gistId: 'abc', description: 'Bookmark Sync', updatedAt: '2026-05-01' } });

  expectedBody = { client_id: 'Ov23ctxNC5imeiwQKM8C', scope: 'gist' };
  respond('https://github.com/login/device/code', {
    device_code: 'device-code', user_code: 'ABCD-EFGH', verification_uri: 'https://github.com/login/device',
    expires_in: 900, interval: 5,
  });
  assert.equal((await send('startDeviceFlow')).value.userCode, 'ABCD-EFGH');
  config.clientId = 'old-client-id';
  assert.equal((await send('startDeviceFlow')).value.userCode, 'ABCD-EFGH');
  assert.equal((await send('startDeviceFlow', { config: { clientId: 'custom-client-id' } })).value.userCode, 'ABCD-EFGH');
  expectedBody = {
    client_id: 'Ov23ctxNC5imeiwQKM8C', device_code: 'device-code',
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  };
  respond('https://github.com/login/oauth/access_token', { error: 'authorization_pending' });
  assert.equal((await send('pollDeviceFlow', { deviceCode: 'device-code' })).value.status, 'pending');
  respond('https://github.com/login/oauth/access_token', { access_token: 'device-token' });
  assert.deepEqual(await send('pollDeviceFlow', { deviceCode: 'device-code' }), {
    ok: true, value: { status: 'authorized', accessToken: 'device-token' },
  });
  expectedBody = undefined;

  const normal = { title: 'Compartido', url: 'https://example.org/' };
  const bookmarklet = { title: 'Solo local', url: 'javascript:void(0)' };
  const backup = serializeBookmarksHtml({ ...emptyTree(), toolbar: [normal, bookmarklet] });
  respond('https://api.github.com/gists/abc', { public: false, files: { 'bookmarks.html': { content: backup } } });

  localBookmarks = [normal, bookmarklet];
  assert.equal((await send('sync')).ok, true);
  assert.equal((await send('scanLocal')).value.originalBookmarks, 2);
  assert.equal((await send('scanLocal')).value.nonSyncableBookmarks, 1);

  localBookmarks = [normal];
  assert.equal((await send('sync')).ok, true);
  assert.equal((await send('scanLocal')).value.originalBookmarks, 1);
  assert.equal((await send('scanLocal')).value.nonSyncableBookmarks, 0);
});
