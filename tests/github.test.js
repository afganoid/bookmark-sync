import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGist, defaults, findBookmarkSyncGist, getAuthenticatedUser, pollDeviceFlow, readRemote,
  startDeviceFlow, testConnection, writeRemote,
} from '../extension/lib/github.js';

const gist = { ...defaults, token: 'test-token', gistId: 'abc123' };
const repo = { ...gist, mode: 'repo', owner: 'usuario', repo: 'archivo', path: 'datos/marcadores ñ.html' };
const html = '<!DOCTYPE NETSCAPE-Bookmark-file-1><TITLE>España 🏖</TITLE>';
const privateGist = { public: false, files: { 'bookmarks.html': { content: html } } };
const file = '/repos/usuario/archivo/contents/datos/marcadores%20%C3%B1.html';

function mock(...expected) {
  const calls = [];
  const fetcher = async (url, options) => {
    const entry = expected[calls.length];
    calls.push({ url, ...options });
    assert.ok(entry, 'unexpected request: ' + url);
    const [method, path, payload, status = 200] = entry;
    assert.equal(url, path.startsWith('https://') ? path : 'https://api.github.com' + path);
    assert.equal(options.method, method);
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.redirect, 'error');
    return { ok: status >= 200 && status < 300, status, json: async () => payload, text: async () => payload };
  };
  return { fetcher, calls };
}

test('loads the authenticated account and reports invalid or absent credentials', async () => {
  const avatarUrl = 'https://avatars.githubusercontent.com/u/123';
  const { fetcher } = mock(
    ['GET', '/user', { login: 'octocat', name: null, avatar_url: avatarUrl }],
    ['GET', '/user', {}, 401],
  );
  assert.deepEqual(await getAuthenticatedUser(gist, fetcher), { login: 'octocat', name: null, avatarUrl });
  await assert.rejects(getAuthenticatedUser(gist, fetcher), { status: 401 });
  await assert.rejects(getAuthenticatedUser(defaults, fetcher), /Introduce un token/);
});

test('detects a private Gist with bookmarks.html and prefers the Bookmark Sync description', async () => {
  const matches = [
    { ...privateGist, id: 'a', description: 'Otra copia', updated_at: '2026-05-20' },
    { ...privateGist, id: 'b', description: 'Bookmark Sync', public: true },
    { ...privateGist, id: 'c', description: 'Bookmark Sync', files: {} },
    { ...privateGist, id: 'd', description: 'Bookmark Sync', updated_at: '2026-05-01' },
  ];
  const { fetcher } = mock(
    ['GET', '/gists?per_page=100&page=1', matches],
    ['GET', '/gists?per_page=100&page=1', matches.slice(0, 3)],
    ['GET', '/gists?per_page=100&page=1', matches.slice(1, 3)],
    ['GET', '/gists?per_page=100&page=1', [], 403],
  );
  assert.deepEqual(await findBookmarkSyncGist(gist, fetcher), { gistId: 'd', description: 'Bookmark Sync', updatedAt: '2026-05-01' });
  assert.deepEqual(await findBookmarkSyncGist(gist, fetcher), { gistId: 'a', description: 'Otra copia', updatedAt: '2026-05-20' });
  assert.equal(await findBookmarkSyncGist(gist, fetcher), null);
  await assert.rejects(findBookmarkSyncGist(gist, fetcher), { status: 403 });
});

test('looks past earlier fallback Gists for a preferred match and stops after finding one', async () => {
  const fallback = { ...privateGist, id: 'a', description: 'Otra copia' };
  const preferred = { ...privateGist, id: 'b', description: 'Bookmark Sync' };
  const unrelated = Array(99).fill({ public: false, files: {} });
  const firstPage = [fallback, ...unrelated];
  const { fetcher, calls } = mock(
    ['GET', '/gists?per_page=100&page=1', firstPage],
    ['GET', '/gists?per_page=100&page=2', [...unrelated, preferred]],
    ['GET', '/gists?per_page=100&page=1', firstPage],
    ['GET', '/gists?per_page=100&page=2', [{ ...fallback, id: 'c' }]],
  );
  assert.equal((await findBookmarkSyncGist(gist, fetcher)).gistId, 'b');
  assert.equal((await findBookmarkSyncGist(gist, fetcher)).gistId, 'a');
  assert.equal(calls.length, 4);
});

test('caps Gist detection at ten full pages', async () => {
  const fullPage = Array(100).fill({ public: true, files: {} });
  const pages = Array.from({ length: 10 }, (_, page) => ['GET', `/gists?per_page=100&page=${page + 1}`, fullPage]);
  const { fetcher, calls } = mock(...pages);
  assert.equal(await findBookmarkSyncGist(gist, fetcher), null);
  assert.equal(calls.length, 10);
});

function mockDevice(path, body, payload, status = 200) {
  return async (url, options) => {
    assert.equal(url, 'https://github.com' + path);
    assert.deepEqual(options, {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body), redirect: 'error',
    });
    return { ok: status === 200, status, json: async () => payload };
  };
}

test('starts Device Flow with a gist scope and validates the verification URL and expiry', async () => {
  const path = '/login/device/code';
  const payload = {
    device_code: 'device-code', user_code: 'ABCD-EFGH', verification_uri: 'https://github.com/login/device',
    expires_in: 900, interval: 5,
  };
  assert.deepEqual(await startDeviceFlow('  client ', undefined, mockDevice(path, { client_id: 'client', scope: 'gist' }, payload)), {
    deviceCode: 'device-code', userCode: 'ABCD-EFGH', verificationUri: 'https://github.com/login/device', expiresIn: 900, interval: 5,
  });
  await assert.rejects(startDeviceFlow(''), /Client ID/);
  const invalid = { ...payload, verification_uri: 'https://example.org/login/device' };
  await assert.rejects(startDeviceFlow('client', 'repo', mockDevice(path, { client_id: 'client', scope: 'repo' }, invalid)), /No se pudo obtener/);
  await assert.rejects(startDeviceFlow('client', 'gist', mockDevice(path, { client_id: 'client', scope: 'gist' }, {}, 403)), { status: 403 });
});

test('polls Device Flow with the OAuth device grant and maps all documented outcomes', async () => {
  const path = '/login/oauth/access_token';
  const body = { client_id: 'client', device_code: 'code', grant_type: 'urn:ietf:params:oauth:grant-type:device_code' };
  const poll = (payload, status) => pollDeviceFlow('client', 'code', mockDevice(path, body, payload, status));
  assert.deepEqual(await poll({ access_token: 'token' }), { status: 'authorized', accessToken: 'token' });
  for (const [error, expected] of [
    ['authorization_pending', 'pending'], ['slow_down', 'slow_down'], ['expired_token', 'expired'], ['access_denied', 'denied'],
  ]) {
    const result = await poll({ error });
    assert.equal(result.status, expected);
    assert.ok(result.error);
  }
  assert.equal((await poll({ error: 'access_denied' }, 403)).status, 'denied');
  await assert.rejects(poll({}), /no pudo completar/);
  await assert.rejects(poll({}, 500), { status: 500 });
  await assert.rejects(pollDeviceFlow('client', ''), /Genera un código/);
});

test('creates a secret Gist, reads the backup and patches just bookmarks.html', async () => {
  const { fetcher, calls } = mock(
    ['POST', '/gists', { ...privateGist, id: 'abc123' }, 201],
    ['GET', '/gists/abc123', privateGist],
    ['GET', '/gists/abc123', privateGist],
    ['PATCH', '/gists/abc123', privateGist],
  );
  assert.equal(await createGist(gist, html, fetcher), 'abc123');
  assert.deepEqual(await readRemote(gist, fetcher), { html });
  await writeRemote(gist, html + '!', { html }, fetcher);
  assert.deepEqual(JSON.parse(calls[0].body), {
    description: 'Bookmark Sync', public: false, files: { 'bookmarks.html': { content: html } },
  });
  assert.deepEqual(JSON.parse(calls[3].body), { files: { 'bookmarks.html': { content: html + '!' } } });
  await writeRemote(gist, html, { html }, fetcher);
  assert.equal(calls.length, 4);
});

test('reports empty private Gist destinations and rejects public or truncated Gists', async () => {
  const { fetcher, calls } = mock(
    ['GET', '/gists?per_page=1', []],
    ['GET', '/gists/abc123', { public: false, files: {} }],
    ['GET', '/gists/abc123', { ...privateGist, public: true }],
    ['GET', '/gists/abc123', { ...privateGist, public: true }],
    ['GET', '/gists/abc123', { public: false, files: { 'bookmarks.html': { content: html, truncated: true } } }],
    ['GET', '/gists/abc123', {}, 401],
  );
  assert.match((await testConnection({ ...gist, gistId: '' }, fetcher)).message, /Crea o indica/);
  assert.match((await testConnection(gist, fetcher)).message, /creará/);
  await assert.rejects(readRemote(gist, fetcher), /Gists privados/);
  await assert.rejects(writeRemote(gist, html, { html: null }, fetcher), /Gists privados/);
  await assert.rejects(readRemote(gist, fetcher), /demasiado grande/);
  await assert.rejects(readRemote(gist, fetcher), { status: 401 });
  await assert.rejects(readRemote({ ...gist, token: '' }, fetcher), /token/);
  assert.equal(calls.length, 6);
});

test('reads raw UTF-8 content of a large Gist and does not send the token to untrusted origins', async () => {
  const raw = 'https://gist.githubusercontent.com/usuario/abc123/raw/revision/bookmarks.html';
  const largeHtml = html + 'ñ'.repeat(600_000);
  const descriptor = (raw_url) => ({ public: false, files: {
    'bookmarks.html': { truncated: true, content: 'truncated', raw_url },
  } });
  const { fetcher, calls } = mock(
    ['GET', '/gists/abc123', descriptor(raw)],
    ['GET', raw, largeHtml],
    ['GET', '/gists/abc123', descriptor('https://gist.githubusercontent.com.example.org/file')],
    ['GET', '/gists/abc123', descriptor(raw)],
    ['GET', raw, '', 403],
  );
  assert.equal((await readRemote(gist, fetcher)).html, largeHtml);
  assert.equal(calls[1].headers.Accept, 'text/plain');
  await assert.rejects(readRemote(gist, fetcher), /URL no válida/);
  await assert.rejects(readRemote(gist, fetcher), { status: 403 });
  assert.equal(calls.length, 5);
});

test('resolves the default branch and updates repository content using UTF-8 and SHA', async () => {
  const { fetcher, calls } = mock(
    ['GET', '/repos/usuario/archivo', { default_branch: 'rama/principal' }],
    ['GET', file + '?ref=rama%2Fprincipal', { type: 'file', encoding: 'base64', sha: 'sha-123', content: Buffer.from(html).toString('base64') }],
    ['PUT', file, {}],
  );
  const remote = await readRemote(repo, fetcher);
  assert.deepEqual(remote, { html, sha: 'sha-123', branch: 'rama/principal' });
  await writeRemote(repo, html + '!', remote, fetcher);
  const body = JSON.parse(calls[2].body);
  assert.equal(Buffer.from(body.content, 'base64').toString(), html + '!');
  assert.equal(body.sha, 'sha-123');
  assert.equal(body.branch, 'rama/principal');
});

test('fetches a repository blob by SHA when an oversized Contents response omits inline content', async () => {
  const configured = { ...repo, branch: 'main' };
  const largeHtml = html + 'ñ'.repeat(600_000);
  const contents = { type: 'file', sha: 'blob-sha', encoding: 'none' };
  const blob = '/repos/usuario/archivo/git/blobs/blob-sha';
  const { fetcher, calls } = mock(
    ['GET', file + '?ref=main', { ...contents, content: '' }],
    ['GET', blob, { encoding: 'base64', content: Buffer.from(largeHtml).toString('base64') }],
    ['GET', file + '?ref=main', contents],
    ['GET', blob, { encoding: 'none' }],
  );
  assert.deepEqual(await readRemote(configured, fetcher), { html: largeHtml, branch: 'main', sha: 'blob-sha' });
  assert.equal(calls[0].headers.Accept, 'application/vnd.github.object+json');
  await assert.rejects(readRemote(configured, fetcher), /No se puede leer/);
});

test('creates a repository file only after a missing file and an accessible branch', async () => {
  const configured = { ...repo, branch: 'main' };
  const { fetcher, calls } = mock(
    ['GET', file + '?ref=main', {}, 404],
    ['GET', '/repos/usuario/archivo/branches/main', {}],
    ['PUT', file, {}, 201],
    ['GET', file + '?ref=main', {}, 404],
    ['GET', '/repos/usuario/archivo/branches/main', {}, 404],
    ['GET', file + '?ref=main', [{ type: 'file' }]],
    ['PUT', file, {}, 409],
  );
  const remote = await readRemote(configured, fetcher);
  assert.deepEqual(remote, { html: null, branch: 'main' });
  await writeRemote(configured, html, remote, fetcher);
  assert.equal(Object.hasOwn(JSON.parse(calls[2].body), 'sha'), false);
  await assert.rejects(readRemote(configured, fetcher), { status: 404 });
  await assert.rejects(readRemote(configured, fetcher), /no apunta a un archivo/);
  await assert.rejects(writeRemote(configured, html, remote, fetcher), { status: 409 });
});
