import { defaults, githubOrigins } from './lib/github.js';
import { webExtension } from './lib/webExtension.js';

const get = (id) => document.getElementById(id);
const form = get('settings');
const fields = Object.keys(defaults);
const buttons = [...form.querySelectorAll('button')];

function updateFields() {
  const isGist = get('mode').value === 'gist';
  get('gist').hidden = !isGist;
  get('repo-fields').hidden = isGist;
  get('interval').disabled = !get('autoSync').checked;
}

function readForm() {
  return Object.fromEntries(fields.map((key) => {
    const input = get(key);
    const value = typeof defaults[key] === 'boolean' ? input.checked
      : typeof defaults[key] === 'number' ? input.valueAsNumber || defaults[key]
        : input.value.trim();
    return [key, key === 'path' ? value || defaults.path : value];
  }));
}

function notice(text, error = false) {
  get('notice').textContent = text;
  get('notice').classList.toggle('error', error);
}

async function action(name, config) {
  const granted = await webExtension.permissions.request({ origins: githubOrigins });
  if (!granted) throw new Error('Autoriza el acceso a los dominios de GitHub para sincronizar.');
  const response = await webExtension.runtime.sendMessage({ action: name, config });
  if (!response?.ok) throw new Error(response?.error ?? 'No se pudo comunicar con la extensión.');
  return response.value;
}

async function busy(fn) {
  for (const button of buttons) button.disabled = true;
  try {
    await fn();
  } catch (error) {
    notice(error.message, true);
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

get('mode').addEventListener('change', updateFields);
get('autoSync').addEventListener('change', updateFields);
form.addEventListener('submit', (event) => {
  event.preventDefault();
  void busy(async () => {
    const config = readForm();
    if (config.autoSync && !(config.token && (config.mode === 'gist' ? config.gistId : config.owner && config.repo))) {
      throw new Error('Configura el token y el destino antes de activar la sincronización automática.');
    }
    await webExtension.storage.local.set({ config });
    notice('Configuración guardada.');
  });
});
get('test').addEventListener('click', () => busy(async () => {
  notice('Probando conexión…');
  const result = await action('testConnection', readForm());
  notice(result.message);
}));
get('create').addEventListener('click', () => busy(async () => {
  if (get('gistId').value && !confirm('¿Crear otro Gist privado y cambiar el ID en este formulario?')) return;
  notice('Creando Gist privado…');
  const { gistId } = await action('createGist', readForm());
  get('gistId').value = gistId;
  notice('Gist privado creado. Pulsa Guardar para usarlo.');
}));

webExtension.storage.local.get('config').then(({ config }) => {
  const saved = { ...defaults, ...config };
  for (const key of fields) {
    if (typeof defaults[key] === 'boolean') get(key).checked = saved[key];
    else get(key).value = saved[key];
  }
  updateFields();
}).catch((error) => notice(error.message, true));
