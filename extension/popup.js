import { webExtension } from './lib/webExtension.js';

const get = (id) => document.getElementById(id);
const buttons = [...document.querySelectorAll('[data-action]')];
const confirmations = {
  upload: '¿Reemplazar el archivo de GitHub con los marcadores locales sin duplicados?',
  download: '¿Reemplazar los marcadores locales con los de GitHub? Exporta una copia local antes si quieres conservarlos.',
  cleanupLocal: '¿Eliminar los duplicados locales y las carpetas que queden vacías?',
};

function notice(text, error = false) {
  get('notice').textContent = text;
  get('notice').classList.toggle('error', error);
}

function countBadge(id, count, label) {
  const badge = get(id);
  badge.hidden = !count;
  badge.textContent = `${count} ${label}`;
}

async function send(action) {
  const response = await webExtension.runtime.sendMessage({ action });
  if (!response?.ok) throw new Error(response?.error ?? 'No se pudo comunicar con la extensión.');
  return response.value;
}

async function refresh() {
  const { config, lastSync } = await webExtension.storage.local.get(['config', 'lastSync']);
  const isRepo = config?.mode === 'repo';
  const configured = Boolean(config?.token && (isRepo ? config.owner && config.repo : config.gistId));
  const connection = get('connection');
  connection.dataset.state = !configured ? 'neutral' : lastSync?.error ? 'error' : 'connected';
  connection.textContent = !configured ? 'GitHub sin configurar'
    : `Destino: ${isRepo ? config.owner + '/' + config.repo : 'Gist privado'}${lastSync?.error ? ' · último intento fallido' : ''}`;
  get('last-sync').textContent = `Última sincronización: ${lastSync?.at ? new Date(lastSync.at).toLocaleString('es') : '—'}`;
  try {
    const stats = await send('scanLocal');
    get('count').textContent = stats.originalBookmarks.toLocaleString('es');
    countBadge('duplicates', stats.duplicatesRemoved, stats.duplicatesRemoved === 1 ? 'duplicado' : 'duplicados');
    countBadge('non-syncable', stats.nonSyncableBookmarks, stats.nonSyncableBookmarks === 1 ? 'no sincronizable' : 'no sincronizables');
  } finally {
    for (const button of buttons) button.disabled = !configured && button.dataset.action !== 'cleanupLocal';
  }
  return lastSync?.error;
}

get('settings').addEventListener('click', () => webExtension.runtime.openOptionsPage());
get('open-editor').addEventListener('click', () => {
  webExtension.tabs.create({ url: webExtension.runtime.getURL('editor.html') })
    .catch((error) => notice(error.message, true));
});
for (const button of buttons) {
  button.addEventListener('click', async () => {
    const { action } = button.dataset;
    if (confirmations[action] && !confirm(confirmations[action])) return;
    for (const item of buttons) item.disabled = true;
    notice('Operación en curso…');
    try {
      const result = await send(action);
      notice(result.message);
    } catch (error) {
      notice(error.message, true);
    }
    await refresh().catch((error) => notice(error.message, true));
  });
}

refresh().then((error) => { if (error) notice(error, true); })
  .catch((error) => notice(error.message, true));
