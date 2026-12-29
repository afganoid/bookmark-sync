import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';

function control() {
  const events = {};
  return {
    events, value: '', checked: false, dataset: {}, classList: { toggle() {} },
    addEventListener: (type, handler) => { events[type] = handler; },
    removeAttribute() {},
  };
}

const chrome = {};

async function setup(t, { config, findGist = () => ({ ok: true, value: null }) } = {}) {
  const fields = new Map();
  const get = (id) => {
    if (!fields.has(id)) fields.set(id, control());
    return fields.get(id);
  };
  const mode = control();
  const form = get('settings');
  form.elements = { namedItem: () => mode };
  form.querySelectorAll = () => ['save', 'device-start', 'device-cancel'].map(get);
  globalThis.document = { getElementById: get };
  let saved = config;
  const session = { mintedToken: 'gist-token' };
  const writes = [];
  const messages = [];
  const permissionRequests = [];
  globalThis.chrome = Object.assign(chrome, {
    storage: { local: {
      get: async () => ({ config: saved }),
      set: async ({ config }) => { saved = config; writes.push(config); },
    } },
    permissions: { request: async ({ origins }) => { permissionRequests.push(origins); return true; } },
    runtime: { sendMessage: async (message) => {
      messages.push(message);
      if (message.action === 'findGist') return findGist();
      return { ok: true, value: {
        getUser: { login: 'demo' },
        startDeviceFlow: {
          deviceCode: 'fixture-device', userCode: 'ABCD-EFGH', verificationUri: 'https://github.com/login/device',
          expiresIn: 60, interval: 1,
        },
        pollDeviceFlow: { status: 'authorized', accessToken: session.mintedToken },
      }[message.action] };
    } },
  });
  t.after(() => { delete globalThis.chrome; delete globalThis.document; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await import(`../extension/options.js?${encodeURIComponent(t.name)}`);

  session.authorize = async () => {
    await get('device-start').events.click();
    await session.poll();
  };
  session.poll = async () => {
    t.mock.timers.tick(1_000);
    await setImmediate();
  };
  return Object.assign(session, { get, form, mode, writes, messages, permissionRequests, saved: () => saved });
}

test('keeps saved repository credentials until the Device Flow Gist selection is explicitly saved', async (t) => {
  const repository = { mode: 'repo', owner: 'owner', repo: 'backup', token: 'repo-token', autoSync: true };
  let detected = null;
  const session = await setup(t, { config: repository, findGist: () => ({ ok: true, value: detected }) });
  const { get, form, mode, writes, saved, authorize } = session;

  await authorize();
  assert.deepEqual(writes, []);
  assert.deepEqual(saved(), repository);
  assert.equal(get('token').value, 'gist-token');
  assert.equal(mode.value, 'gist');
  assert.equal(get('gist').hidden, false);
  assert.equal(get('repo-fields').hidden, true);
  assert.match(get('device-status').textContent, /pulsa Guardar/);
  assert.equal(get('account-status').textContent, 'Conectado como @demo');

  form.events.submit({ preventDefault() {} });
  await setImmediate();
  assert.deepEqual(writes, []);
  assert.match(get('notice').textContent, /Configura el token y el destino/);
  detected = { gistId: 'abc123' };
  await authorize();
  assert.deepEqual(saved(), repository);
  assert.equal(get('gistId').value, 'abc123');
  form.events.submit({ preventDefault() {} });
  await setImmediate();
  assert.equal(saved().mode, 'gist');
  assert.equal(saved().gistId, 'abc123');
  assert.equal(saved().token, 'gist-token');

  session.mintedToken = 'new-gist-token';
  detected = { gistId: 'def456' };
  await authorize();
  assert.equal(saved().mode, 'gist');
  assert.equal(saved().gistId, 'abc123');
  assert.equal(saved().token, session.mintedToken);
  assert.match(get('device-status').textContent, /token guardado/);
});

test('starts GitHub sign-in in one click and saves the detected Gist with the OAuth token', async (t) => {
  const { get, messages, permissionRequests, poll, saved, writes } = await setup(t, {
    findGist: () => ({ ok: true, value: { gistId: 'abc123' } }),
  });
  assert.equal(get('token').value, '');
  await get('device-start').events.click();
  assert.deepEqual(permissionRequests, [[
    'https://api.github.com/*', 'https://gist.githubusercontent.com/*', 'https://github.com/*',
  ]]);
  assert.deepEqual(messages, [{ action: 'startDeviceFlow', config: undefined, deviceCode: undefined }]);
  assert.deepEqual(writes, []);
  assert.equal(get('device-challenge').hidden, false);
  assert.equal(get('device-code').textContent, 'ABCD-EFGH');
  assert.equal(get('device-link').href, 'https://github.com/login/device');

  await poll();
  assert.deepEqual(messages.slice(1).map(({ action, config, deviceCode }) => [action, config, deviceCode]), [
    ['pollDeviceFlow', undefined, 'fixture-device'],
    ['findGist', { token: 'gist-token' }, undefined],
    ['getUser', { token: 'gist-token' }, undefined],
  ]);
  assert.equal(get('gistId').value, 'abc123');
  assert.deepEqual(saved(), { token: 'gist-token', gistId: 'abc123' });
  assert.equal(get('device-challenge').hidden, true);
  assert.match(get('device-status').textContent, /Gist detectado/);
});

test('keeps GitHub sign-in when no matching Gist exists and offers manual destination setup', async (t) => {
  const { authorize, get, saved } = await setup(t);
  await authorize();
  assert.equal(get('gistId').value, '');
  assert.deepEqual(saved(), { token: 'gist-token', gistId: '' });
  assert.match(get('device-status').textContent, /Puedes indicar el ID o crear uno/);
});

test('keeps GitHub sign-in when Gist discovery fails and supports retrying', async (t) => {
  let result = { ok: false, error: 'GitHub respondió con HTTP 403.' };
  const { authorize, get, saved } = await setup(t, { findGist: () => result });
  await authorize();
  assert.deepEqual(saved(), { token: 'gist-token', gistId: '' });
  assert.match(get('device-status').textContent, /No se pudo detectar el Gist.*HTTP 403.*reintentar/);
  result = { ok: true, value: { gistId: 'abc123' } };
  await get('find').events.click();
  assert.equal(get('gistId').value, 'abc123');
});

test('checks and saves a manually entered token without starting OAuth', async (t) => {
  const { form, get, messages, saved } = await setup(t);
  get('token').value = 'manual-token';
  get('token').events.change();
  await setImmediate();
  assert.equal(get('account-status').textContent, 'Conectado como @demo');
  get('gistId').value = 'abc123';
  form.events.submit({ preventDefault() {} });
  await setImmediate();
  assert.equal(saved().token, 'manual-token');
  assert.equal(saved().gistId, 'abc123');
  assert.ok(messages.length > 0);
  assert.ok(messages.every(({ action, config }) => action === 'getUser' && config.token === 'manual-token'));
});
