import test from 'node:test';
import assert from 'node:assert/strict';
import { createGist, defaults, readRemote, testConnection, writeRemote } from '../extension/lib/github.js';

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
    assert.equal(url, 'https://api.github.com' + path);
    assert.equal(options.method, method);
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.redirect, 'error');
    return { ok: status >= 200 && status < 300, status, json: async () => payload };
  };
  return { fetcher, calls };
}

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
