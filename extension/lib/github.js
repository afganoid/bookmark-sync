const base = 'https://api.github.com';
const gistRawOrigin = 'https://gist.githubusercontent.com';
export const githubOrigins = [base + '/*', gistRawOrigin + '/*'];
const gistFile = 'bookmarks.html';

export const defaults = {
  mode: 'gist', token: '', gistId: '',
  owner: '', repo: '', branch: '', path: gistFile,
  dedupMode: 'global', autoSync: false, interval: 60,
};

export class GitHubError extends Error {
  constructor(status) {
    const hint = {
      401: 'Revisa que el token sea válido.',
      403: 'Revisa los permisos del token y el límite de solicitudes.',
      404: 'Revisa el destino y el acceso del token.',
      409: 'El repositorio no está listo o cambió el archivo; vuelve a intentarlo.',
      422: 'Revisa los datos del destino o vuelve a intentar si el archivo cambió.',
    }[status];
    super(`GitHub respondió con HTTP ${status}.${hint ? ' ' + hint : ''}`);
    this.status = status;
  }
}

function requestFor(config, fetcher) {
  if (!config.token?.trim()) throw new Error('Introduce un token de GitHub en Configuración.');
  return async (path, { method = 'GET', body, accept = 'application/vnd.github+json', raw = false } = {}) => {
    const response = await fetcher(raw ? path : base + path, {
      method,
      headers: {
        Accept: accept,
        Authorization: `Bearer ${config.token.trim()}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
    });
    if (!response.ok) throw new GitHubError(response.status);
    return raw ? response.text() : response.json();
  };
}

function gistPath(config) {
  if (!/^[a-f\d]+$/i.test(config.gistId ?? '')) throw new Error('Introduce un ID de Gist válido.');
  return '/gists/' + config.gistId;
}

function privateGist(gist) {
  if (gist.public !== false) throw new Error('Solo se admiten Gists privados (secretos).');
  return gist;
}

function repoPaths(config) {
  const segments = (config.path ?? gistFile).split('/');
  if (!config.owner || !config.repo || !segments.every((part) => part && part !== '.' && part !== '..')
      || !/^[\w-]+$/.test(config.owner) || !/^[\w.-]+$/.test(config.repo)
      || config.repo === '.' || config.repo === '..') {
    throw new Error('Introduce el propietario, el repositorio y una ruta de archivo válidos.');
  }
  return {
    repo: `/repos/${config.owner}/${config.repo}`,
    file: '/contents/' + segments.map(encodeURIComponent).join('/'),
  };
}

function encodeUtf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

function decodeUtf8(value) {
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(value), (char) => char.charCodeAt(0)));
}

export async function createGist(config, html, fetcher = fetch) {
  const request = requestFor(config, fetcher);
  const gist = privateGist(await request('/gists', {
    method: 'POST',
    body: { description: 'Bookmark Sync', public: false, files: { [gistFile]: { content: html } } },
  }));
  return gist.id;
}

export async function readRemote(config, fetcher = fetch) {
  const request = requestFor(config, fetcher);
  if (config.mode === 'gist') {
    const gist = privateGist(await request(gistPath(config)));
    const file = gist.files?.[gistFile];
    if (!file && !gist.truncated) return { html: null };
    if (file?.truncated && file.raw_url) {
      const url = new URL(file.raw_url);
      if (url.origin !== gistRawOrigin || url.username || url.password) {
        throw new Error('GitHub devolvió una URL no válida para el archivo del Gist.');
      }
      return { html: await request(url.href, { accept: 'text/plain', raw: true }) };
    }
    if (!file || file.truncated || typeof file.content !== 'string') {
      throw new Error('El archivo del Gist es demasiado grande para sincronizarse con esta versión.');
    }
    return { html: file.content };
  }

  const { repo, file } = repoPaths(config);
  const branch = config.branch || (await request(repo)).default_branch;
  if (!branch) throw new Error('No se pudo identificar la rama del repositorio.');
  const endpoint = repo + file;
  let contents;
  try {
    contents = await request(`${endpoint}?ref=${encodeURIComponent(branch)}`, { accept: 'application/vnd.github.object+json' });
  } catch (error) {
    if (error.status !== 404) throw error;
    await request(`${repo}/branches/${encodeURIComponent(branch)}`);
    return { html: null, branch };
  }
  if (contents.type !== 'file' || typeof contents.sha !== 'string' || !contents.sha) {
    throw new Error('La ruta de GitHub no apunta a un archivo de marcadores.');
  }
  const payload = contents.content
    ? contents
    : await request(`${repo}/git/blobs/${encodeURIComponent(contents.sha)}`);
  if (payload.encoding !== 'base64' || typeof payload.content !== 'string') {
    throw new Error('No se puede leer el contenido del archivo; comprueba su tamaño.');
  }
  return { html: decodeUtf8(payload.content), sha: contents.sha, branch };
}

export async function writeRemote(config, html, remote, fetcher = fetch) {
  if (html === remote.html) return;
  const request = requestFor(config, fetcher);
  if (config.mode === 'gist') {
    const path = gistPath(config);
    privateGist(await request(path));
    await request(path, { method: 'PATCH', body: { files: { [gistFile]: { content: html } } } });
  } else {
    const { repo, file } = repoPaths(config);
    await request(repo + file, {
      method: 'PUT',
      body: {
        message: 'Actualizar bookmarks.html con Bookmark Sync',
        content: encodeUtf8(html),
        branch: remote.branch,
        ...(remote.sha ? { sha: remote.sha } : {}),
      },
    });
  }
}

export async function testConnection(config, fetcher = fetch) {
  if (config.mode === 'gist' && !config.gistId) {
    await requestFor(config, fetcher)('/gists?per_page=1');
    return { message: 'GitHub respondió al token. Crea o indica un Gist privado para sincronizar.' };
  }
  const remote = await readRemote(config, fetcher);
  return {
    message: remote.html === null
      ? 'Destino accesible. El archivo se creará al sincronizar.'
      : 'Destino y archivo accesibles.',
  };
}
