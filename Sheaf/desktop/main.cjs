// Sheaf for Windows. The window shows the same build as the web app (Sheaf/dist, copied in as
// resources/app), served from a private sheaf:// scheme instead of a local web server, so
// nothing listens on a port and nothing has to be started first.
//
// The only server-side piece of the web version is the DeepL relay in vite.config.js. It is
// repeated here: put DEEPL_AUTH_KEY=your-key in %APPDATA%\Sheaf\.env (or the environment) and
// restart. Without a key, Translate falls back to the browser translator as it does on the web.

const { app, BrowserWindow, protocol, shell, Menu } = require('electron');
const { readFile, stat } = require('node:fs/promises');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const SCHEME = 'sheaf';
const ORIGIN = `${SCHEME}://app`;
const ROOT = app.isPackaged
  ? path.join(process.resourcesPath, 'app')
  : path.resolve(__dirname, '..', 'dist');

// Set explicitly: Chromium on Windows takes some types from the registry, and a machine
// that maps .js to text/plain would break every module script.
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pfb': 'application/octet-stream',
  '.bcmap': 'application/octet-stream',
  '.gz': 'application/gzip',
  '.txt': 'text/plain; charset=utf-8',
};

protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
}]);

function deeplKey() {
  if (process.env.DEEPL_AUTH_KEY?.trim()) return process.env.DEEPL_AUTH_KEY.trim();
  try {
    const env = readFileSync(path.join(app.getPath('userData'), '.env'), 'utf8');
    const line = env.split(/\r?\n/).find((l) => /^\s*DEEPL_AUTH_KEY\s*=/.test(l));
    return line?.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '') || '';
  } catch { return ''; }
}

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

// Same answers as the relay in vite.config.js, so src/lib/convert.js can't tell them apart.
async function deepl(req, pathname) {
  const key = deeplKey();
  if (pathname === '/api/deepl/status') return json(200, { enabled: !!key });
  if (pathname !== '/api/deepl/translate' || req.method !== 'POST') return json(404, { error: 'Not found' });
  if (!key) return json(501, { error: 'DeepL is not set up. Put DEEPL_AUTH_KEY in %APPDATA%\\Sheaf\\.env and restart Sheaf.' });
  const api = key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
  const target = (code) => ({ EN: 'EN-US', PT: 'PT-PT', ZH: 'ZH-HANS' }[code.toUpperCase()] || code.toUpperCase());
  try {
    const { text, from, to } = await req.json();
    if (!Array.isArray(text) || text.length > 50 || !to) return json(400, { error: 'Bad request' });
    const r = await fetch(`${api}/v2/translate`, {
      method: 'POST',
      headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, target_lang: target(to), ...(from && from !== 'auto' ? { source_lang: from.toUpperCase().split('-')[0] } : {}) }),
    });
    if (r.status === 403) return json(502, { error: 'DeepL turned down the API key. Check DEEPL_AUTH_KEY.' });
    if (r.status === 456) return json(502, { error: 'Your DeepL quota for this month is used up.' });
    if (!r.ok) return json(502, { error: `DeepL returned an error (${r.status}).` });
    const data = await r.json();
    return json(200, { text: data.translations.map((t) => t.text), detected: data.translations[0]?.detected_source_language });
  } catch (e) {
    return json(502, { error: `Could not reach DeepL: ${e.message}` });
  }
}

async function serve(req) {
  const url = new URL(req.url);
  if (url.host !== 'app') return new Response('Not found', { status: 404 });
  if (url.pathname.startsWith('/api/deepl/')) return deepl(req, url.pathname);
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(ROOT, `.${rel}`);
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return new Response('Not found', { status: 404 });
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    const headers = {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': String(info.size),
      'Cache-Control': 'no-cache',
    };
    if (req.method === 'HEAD') return new Response(null, { headers });
    return new Response(await readFile(file), { headers });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 360,
    minHeight: 480,
    title: 'Sheaf',
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: true },
  });
  win.once('ready-to-show', () => win.show());

  // Links to other sites open in the person's browser, not inside Sheaf.
  const external = (url) => !url.startsWith(`${ORIGIN}/`) && !url.startsWith('blob:') && !url.startsWith('data:');
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!external(url)) return;
    e.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });

  win.loadURL(`${ORIGIN}/`);
  return win;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    protocol.handle(SCHEME, serve);
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
