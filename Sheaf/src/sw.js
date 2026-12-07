// Service worker for Sheaf. The build fills in the version and file lists (see vite.config.js).
//
// Once the app has been opened one time with the server running, it opens and works with the
// server off: the page and every built file are stored when the worker installs, and the OCR
// engine and Word editor follow in the background (EXTRAS), so every tool works offline too.
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const EXTRAS = __EXTRAS__; // [path, content hash]
const CACHE = `sheaf-${VERSION}`;
// Kept across releases: only files whose hash changed are downloaded again.
const EXTRAS_CACHE = 'sheaf-extras';
const FONTS = 'sheaf-fonts';
const scope = (path) => new URL(path, self.registration.scope).href;
const PAGE = scope('./');

// A refused connection fails at once, but a server that is starting up or stuck can hang.
// Past this the stored copy is shown instead of a blank window.
const PAGE_TIMEOUT = 3000;

async function fetchWithRetry(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(new Request(url, { cache: 'reload' }));
      if (res.ok) return res;
      throw new Error(`${res.status} for ${url}`);
    } catch (err) {
      if (i >= tries) throw err;
      await new Promise((r) => setTimeout(r, 400 * i));
    }
  }
}

// Any stored copy of a file, from this release's cache or an older one still around.
const stored = (url) => caches.match(url, { ignoreSearch: true, ignoreVary: true });

// The app page, from this release's cache or, failing that, any earlier one still around.
async function storedPage() {
  return (await caches.match(PAGE, { cacheName: CACHE, ignoreVary: true }))
    || (await stored(PAGE))
    || (await stored(scope('index.html')));
}

// Shown only when the server is off and this device never got a full copy of the app.
function serverDown() {
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sheaf isn't running</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:12vh auto;padding:0 1.25rem;color:#1d2530;background:#f2f5f8}
@media (prefers-color-scheme:dark){body{color:#e6e9ee;background:#1f2125}code{background:#2c2f35}}
h1{font-size:1.4rem}code{background:#e3e8ee;padding:.1em .35em;border-radius:4px}button{font:inherit;padding:.5em 1.1em;border-radius:8px;border:0;background:#2f6fde;color:#fff;cursor:pointer}</style>
<h1>Sheaf's server isn't running</h1>
<p>Nothing answered at <code>${self.location.origin}</code>, and this device doesn't have a stored copy of Sheaf yet. Start the server once, open Sheaf, and from then on it opens without it.</p>
<p>On Windows, double-click <code>Sheaf\\scripts\\windows\\start-sheaf.cmd</code>. Anywhere else, run <code>npm run serve</code> in the <code>Sheaf</code> folder.</p>
<p><button onclick="location.reload()">Reload</button></p>
<script>addEventListener('online',()=>location.reload());setInterval(()=>fetch(location.href,{method:'HEAD',cache:'no-store'}).then(r=>r.ok&&location.reload(),()=>{}),5000)</script>`;
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // One file at a time with retries, so a single hiccup doesn't throw the whole install away.
    // Files already stored by an earlier release (same hashed name) are copied, not downloaded.
    await Promise.all(PRECACHE.map(async (p) => {
      const url = scope(p);
      const hashed = /\/assets\//.test(url);
      const old = hashed && (await stored(url));
      await cache.put(url, old || (await fetchWithRetry(url)));
    }));
    // The page is also kept under index.html, which is what some launchers ask for.
    const page = await cache.match(PAGE);
    if (page) await cache.put(scope('index.html'), page.clone());
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('sheaf-') && ![CACHE, EXTRAS_CACHE, FONTS].includes(key)) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

// Downloads the OCR engine and Word editor into their own cache. A small index in that cache
// remembers each file's hash, so only new or changed files are fetched and old ones are dropped.
// The page asks for this on each start, so an interrupted download carries on next time.
let filling = null;
function fillExtras() {
  filling ||= (async () => {
    const cache = await caches.open(EXTRAS_CACHE);
    const indexUrl = scope('__sheaf-extras.json');
    const index = await cache.match(indexUrl).then((r) => r?.json()).catch(() => null) || {};
    const want = new Map(EXTRAS.map(([p, h]) => [scope(p), h]));
    for (const req of await cache.keys()) {
      if (req.url !== indexUrl && !want.has(req.url.split('?')[0])) await cache.delete(req);
    }
    const save = () => cache.put(indexUrl, new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }));
    for (const [url, hash] of want) {
      if (index[url] === hash && (await cache.match(url))) continue;
      try {
        await cache.put(url, await fetchWithRetry(url));
        index[url] = hash;
        await save();
      } catch { /* the next start tries again */ }
    }
  })().finally(() => { filling = null; });
  return filling;
}

self.addEventListener('message', (event) => {
  // The page asks for this when someone taps "Reload" on the update notice.
  if (event.data === 'skip-waiting') self.skipWaiting();
  if (event.data === 'fill-extras') event.waitUntil(fillExtras());
});

// Answers from the network, or from the stored copy when the server can't be reached.
function networkThenStored(req, key) {
  return fetch(req).catch(async () => (await stored(key || req.url)) || Response.error());
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' && req.method !== 'HEAD') return;

  if (url.origin === self.location.origin) {
    // The DeepL relay's answers change with the server's settings, so never store them.
    if (url.pathname.includes('/api/')) return;

    // "Is this file there?" checks (the Word editor asks this before it opens). Ask the server,
    // and when it's off, answer from what's stored.
    if (req.method === 'HEAD') {
      event.respondWith(fetch(req).catch(async () => {
        const hit = await stored(url.origin + url.pathname);
        return hit ? new Response(null, { status: hit.status, headers: hit.headers }) : Response.error();
      }));
      return;
    }

    if (req.mode === 'navigate' && url.pathname.includes('/wordcraft/')) {
      // The Word editor's page, opened in a frame with ?host=parent.
      const key = url.origin + url.pathname;
      event.respondWith(fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(EXTRAS_CACHE).then((c) => c.put(key, copy)); }
        return res;
      }).catch(async () => (await stored(key)) || Response.error()));
      return;
    }

    if (req.mode === 'navigate') {
      // Pages: the server's copy when it answers quickly, so a new release shows up. Otherwise the
      // stored one, so the installed app opens with the server off.
      event.respondWith((async () => {
        const net = fetch(req);
        try {
          const res = await withTimeout(net, PAGE_TIMEOUT);
          if (res.ok || !(await storedPage())) return res;
        } catch { /* server off or too slow */ }
        return (await storedPage()) || net.catch(() => serverDown());
      })());
      return;
    }

    // Built files have a content hash in their name, so a stored copy is always right.
    event.respondWith((async () => {
      const hit = await caches.match(req, { ignoreVary: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && url.pathname.startsWith(new URL(self.registration.scope).pathname)) {
        const copy = res.clone();
        const into = /\/(ocr|wordcraft)\//.test(url.pathname) ? EXTRAS_CACHE : CACHE;
        caches.open(into).then((c) => c.put(req, copy));
      }
      return res;
    })());
    return;
  }

  // Web fonts: answer from the cache, refresh it in the background.
  if (req.method === 'GET' && (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com')) {
    event.respondWith((async () => {
      const cache = await caches.open(FONTS);
      const hit = await cache.match(req);
      const fresh = fetch(req).then((res) => { if (res.ok || res.type === 'opaque') cache.put(req, res.clone()); return res; });
      if (hit) { fresh.catch(() => {}); return hit; }
      return fresh;
    })());
  }
});
