import { defaults, githubApiOrigins, githubOrigins } from './lib/github.js';
import { webExtension } from './lib/webExtension.js';

const get = (id) => document.getElementById(id);
const form = get('settings');
const fields = Object.keys(defaults);
const buttons = [...form.querySelectorAll('button')];
const mode = form.elements.namedItem('mode');
const token = get('token');
const deviceStart = get('device-start');
const deviceCancel = get('device-cancel');
const save = get('save');
let deviceFlow;
let accountCheck = 0;
let busyOperation = false;

function updateFields() {
  const isGist = mode.value === 'gist';
  get('gist').hidden = !isGist;
  get('repo-fields').hidden = isGist;
  get('interval').disabled = !get('autoSync').checked;
}

function readForm() {
  return Object.fromEntries(fields.map((key) => {
    const input = key === 'mode' ? mode : get(key);
    const value = typeof defaults[key] === 'boolean' ? input.checked
      : typeof defaults[key] === 'number' ? input.valueAsNumber || defaults[key]
        : input.value.trim();
    return [key, key === 'path' ? value || defaults.path : value];
  }));
}

function notice(text, error = false, id = 'notice') {
  const banner = get(id);
  banner.textContent = text;
  banner.classList.toggle('error', error);
}

async function requestPermissions(origins = githubApiOrigins) {
  if (!await webExtension.permissions.request({ origins })) {
    throw new Error('Autoriza el acceso a GitHub para continuar.');
  }
}

async function action(name, config, deviceCode) {
  const response = await webExtension.runtime.sendMessage({ action: name, config, deviceCode });
  if (!response?.ok) throw new Error(response?.error ?? 'No se pudo comunicar con la extensión.');
  return response.value;
}

function updateButtons() {
  for (const button of buttons) {
    button.disabled = busyOperation || (Boolean(deviceFlow) && (button === deviceStart || button === save));
    if (button === deviceCancel && deviceFlow?.saving) button.disabled = true;
  }
  token.readOnly = Boolean(deviceFlow);
}

async function busy(fn, noticeId) {
  for (const button of buttons) button.disabled = true;
  busyOperation = true;
  try {
    await fn();
  } catch (error) {
    notice(error.message, true, noticeId);
  } finally {
    busyOperation = false;
    updateButtons();
  }
}

function showAccount(text, state = 'neutral') {
  const status = get('account-status');
  status.textContent = text;
  status.dataset.state = state;
}

async function refreshAccount() {
  const value = token.value.trim();
  const check = ++accountCheck;
  if (!value) return showAccount('Sin conectar');
  const stillCurrent = () => check === accountCheck && token.value.trim() === value;
  showAccount('Comprobando cuenta…');
  try {
    const { login } = await action('getUser', { token: value });
    if (stillCurrent()) showAccount(`Conectado como @${login}`, 'connected');
  } catch (error) {
    if (stillCurrent()) showAccount(error.message, 'error');
  }
}

function showDevice(text, error = false) {
  notice(text, error, 'device-status');
}

function finishDevice(text, error = false) {
  clearTimeout(deviceFlow?.timer);
  deviceFlow = undefined;
  get('device-challenge').hidden = true;
  get('device-code').textContent = '';
  get('device-link').removeAttribute('href');
  updateButtons();
  showDevice(text, error);
}

function schedulePoll(flow) {
  flow.timer = setTimeout(() => void poll(flow), Math.max(0, Math.min(flow.interval, flow.expiresAt - Date.now())));
}

async function completeSignIn(flow, accessToken) {
  let detected, detectionError;
  showDevice('Buscando tu Gist privado…');
  try {
    detected = await action('findGist', { token: accessToken });
  } catch (error) {
    detectionError = error;
  }
  if (deviceFlow !== flow) return;
  const { config } = await webExtension.storage.local.get('config');
  if (deviceFlow !== flow) return;

  const keepRepository = config?.mode === 'repo';
  const gist = get('gistId');
  const savedGistId = keepRepository ? '' : config?.gistId;
  const detectedId = !savedGistId && !gist.value.trim() ? detected?.gistId : undefined;
  if (!keepRepository) {
    flow.saving = true;
    updateButtons();
    await webExtension.storage.local.set({
      config: { ...config, token: accessToken, gistId: savedGistId || detectedId || '' },
    });
  }
  mode.value = 'gist';
  updateFields();
  token.value = accessToken;
  if (detectedId) gist.value = detectedId;
  const status = keepRepository
    ? 'Sesión iniciada. Configura el Gist y pulsa Guardar para usarlo. Tu repositorio sigue configurado hasta entonces.'
    : 'Sesión iniciada y token guardado en este navegador.';
  const detectionStatus = detectionError
    ? ` No se pudo detectar el Gist: ${detectionError.message} Puedes reintentar en Destino.`
    : detectedId ? ' Gist detectado.'
      : !gist.value.trim() && !savedGistId ? ' No encontramos un Gist privado con bookmarks.html. Puedes indicar el ID o crear uno.' : '';
  finishDevice(status + detectionStatus, Boolean(detectionError));
  void refreshAccount();
}

async function poll(flow) {
  if (deviceFlow !== flow) return;
  if (Date.now() >= flow.expiresAt) {
    finishDevice('El código caducó. Genera uno nuevo.', true);
    return;
  }
  try {
    const result = await action('pollDeviceFlow', undefined, flow.deviceCode);
    if (deviceFlow !== flow) return;
    if (result.status === 'authorized') {
      await completeSignIn(flow, result.accessToken);
    } else if (result.status === 'pending' || result.status === 'slow_down') {
      if (result.status === 'slow_down') flow.interval += 5_000;
      showDevice(result.error);
      schedulePoll(flow);
    } else {
      finishDevice(result.error, true);
    }
  } catch (error) {
    if (deviceFlow === flow) finishDevice(error.message, true);
  }
}

form.addEventListener('change', (event) => {
  if (event.target.name === 'mode') updateFields();
});
get('autoSync').addEventListener('change', updateFields);
token.addEventListener('input', () => {
  accountCheck++;
  showAccount(token.value.trim() ? 'Token sin verificar' : 'Sin conectar');
});
token.addEventListener('change', () => void refreshAccount());
form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (busyOperation || deviceFlow) return;
  void busy(async () => {
    const config = readForm();
    if (config.autoSync && !(config.token && (config.mode === 'gist' ? config.gistId : config.owner && config.repo))) {
      throw new Error('Configura el token y el destino antes de activar la sincronización automática.');
    }
    await webExtension.storage.local.set({ config });
    notice('Configuración guardada.');
    void refreshAccount();
  });
});
get('test').addEventListener('click', () => busy(async () => {
  notice('Probando conexión…');
  await requestPermissions();
  const result = await action('testConnection', readForm());
  notice(result.message);
  void refreshAccount();
}));
get('create').addEventListener('click', () => busy(async () => {
  if (get('gistId').value && !confirm('¿Crear otro Gist privado y cambiar el ID en este formulario?')) return;
  notice('Creando Gist privado…');
  await requestPermissions();
  const { gistId } = await action('createGist', readForm());
  get('gistId').value = gistId;
  notice('Gist privado creado. Pulsa Guardar para usarlo.');
}));
get('find').addEventListener('click', () => busy(async () => {
  notice('Buscando tu Gist privado…');
  await requestPermissions();
  const result = await action('findGist', readForm());
  if (!result) {
    notice('No encontramos un Gist privado con bookmarks.html. Puedes indicar el ID o crear uno.');
    return;
  }
  get('gistId').value = result.gistId;
  notice('Gist detectado. Revisa el ID y pulsa Guardar para usarlo.');
  void refreshAccount();
}));

deviceStart.addEventListener('click', () => busy(async () => {
  showDevice('Solicitando código…');
  await requestPermissions(githubOrigins);
  const result = await action('startDeviceFlow');
  const expiresAt = Date.now() + result.expiresIn * 1_000;
  deviceFlow = { deviceCode: result.deviceCode, interval: result.interval * 1_000, expiresAt };
  get('device-code').textContent = result.userCode;
  get('device-link').href = result.verificationUri;
  get('device-challenge').hidden = false;
  showDevice('Esperando la autorización en GitHub…');
  schedulePoll(deviceFlow);
}, 'device-status'));
get('device-copy').addEventListener('click', async () => {
  const flow = deviceFlow;
  try {
    await navigator.clipboard.writeText(get('device-code').textContent);
    if (deviceFlow === flow) showDevice('Código copiado. Introdúcelo en GitHub.');
  } catch {
    if (deviceFlow === flow) showDevice('No se pudo copiar el código. Selecciónalo para copiarlo manualmente.', true);
  }
});
deviceCancel.addEventListener('click', () => finishDevice('Inicio de sesión cancelado.'));

webExtension.storage.local.get('config').then(({ config }) => {
  const saved = { ...defaults, ...config };
  for (const key of fields) {
    if (typeof defaults[key] === 'boolean') get(key).checked = saved[key];
    else if (key === 'mode') mode.value = saved[key];
    else get(key).value = saved[key];
  }
  updateFields();
  void refreshAccount();
}).catch((error) => notice(error.message, true));
