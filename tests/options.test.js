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

test('keeps saved repository credentials until the Device Flow Gist selection is explicitly saved', async (t) => {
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
  const repository = { mode: 'repo', owner: 'owner', repo: 'backup', token: 'repo-token', autoSync: true };
  let saved = repository;
  let mintedToken = 'gist-token';
  const writes = [];
  globalThis.chrome = {
    storage: { local: {
      get: async () => ({ config: saved }),
      set: async ({ config }) => { saved = config; writes.push(config); },
    } },
    permissions: { request: async () => true },
    runtime: { sendMessage: async ({ action }) => ({ ok: true, value: {
      getUser: { login: 'demo' },
      startDeviceFlow: {
        deviceCode: 'fixture-device', userCode: 'ABCD-EFGH', verificationUri: 'https://github.com/login/device',
        expiresIn: 60, interval: 1,
      },
      pollDeviceFlow: { status: 'authorized', accessToken: mintedToken },
    }[action] }) },
  };
  t.after(() => { delete globalThis.chrome; delete globalThis.document; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await import('../extension/options.js');

  async function authorize() {
    get('clientId').value = 'fixture-client';
    await get('device-start').events.click();
    t.mock.timers.tick(1_000);
    await setImmediate();
  }

  await authorize();
  assert.deepEqual(writes, []);
  assert.deepEqual(saved, repository);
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
  get('gistId').value = 'abc123';
  form.events.submit({ preventDefault() {} });
  await setImmediate();
  assert.equal(saved.mode, 'gist');
  assert.equal(saved.gistId, 'abc123');
  assert.equal(saved.token, 'gist-token');

  mintedToken = 'new-gist-token';
  await authorize();
  assert.equal(saved.mode, 'gist');
  assert.equal(saved.gistId, 'abc123');
  assert.equal(saved.token, mintedToken);
  assert.match(get('device-status').textContent, /token guardado/);
});
