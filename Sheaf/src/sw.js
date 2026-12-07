// Service worker for Sheaf. The build fills in VERSION and PRECACHE (see vite.config.js),
// so every file of a release is stored on first visit and the app works offline after.
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `sheaf-${VERSION}`;
const FONTS = 'sheaf-fonts';
const scope = (path) => new URL(path, self.registration.scope).href;

// The app page, from this release's cache or, failing that, any earlier one still around.
async function storedPage() {
  for (const url of [scope('./'), scope('index.html')]) {
    const hit = (await caches.match(url, { cacheName: CACHE, ignoreVary: true }))
      || (await caches.match(url, { ignoreSearch: true, ignoreVary: true }));
    if (hit) return hit;
  }
  return null;
}

// Shown when the server is off and the app was never stored on this device.
function serverDown() {
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sheaf isn't running</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:12vh auto;padding:0 1.25rem;color:#1d2530;background:#f2f5f8}
@media (prefers-color-scheme:dark){body{color:#e6e9ee;background:#1f2125}code{background:#2c2f35}}
h1{font-size:1.4rem}code{background:#e3e8ee;padding:.1em .35em;border-radius:4px}button{font:inherit;padding:.5em 1.1em;border-radius:8px;border:0;background:#2f6fde;color:#fff;cursor:pointer}</style>
<h1>Sheaf's server isn't running</h1>
<p>Nothing answered at <code>${self.location.origin}</code>. Start it again, then reload.</p>
<p>On Windows, double-click <code>Sheaf\\scripts\\windows\\start-sheaf.cmd</code>. Anywhere else, run <code>npm run serve</code> in the <code>Sheaf</code> folder and leave that window open.</p>
<p>To have it start by itself when you sign in, run <code>Sheaf\\scripts\\windows\\autostart.cmd</code> once.</p>
<p><button onclick="location.reload()">Reload</button></p>
<script>addEventListener('online',()=>location.reload());setInterval(()=>fetch(location.href,{method:'HEAD',cache:'no-store'}).then(r=>r.ok&&location.reload(),()=>{}),5000)</script>`;
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(PRECACHE.map((p) => new Request(scope(p), { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('sheaf-') && key !== CACHE && key !== FONTS) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

// The page asks for this when someone taps "Reload" on the update notice.
self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // The DeepL relay's status answer changes with the server's settings, so never store it.
  if (url.origin === self.location.origin && url.pathname.includes('/api/')) return;

  if (url.origin === self.location.origin) {
    if (req.mode === 'navigate' && url.pathname.includes('/wordcraft/')) {
      // The Word editor's page, opened in a frame with ?host=parent. Keep the last copy for offline use.
      event.respondWith(fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(url.origin + url.pathname, copy)); }
        return res;
      }).catch(async () => (await caches.match(url.origin + url.pathname)) || Response.error()));
      return;
    }
    if (req.mode === 'navigate') {
      // Pages: try the network so a new release shows up, fall back to the stored copy.
      // If there is no stored copy either, say what's wrong instead of a bare ERR_FAILED.
      event.respondWith(fetch(req).catch(async () => (await storedPage()) || serverDown()));
      return;
    }
    // Built files have a content hash in their name, so a stored copy is always right.
    event.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && url.pathname.startsWith(new URL(self.registration.scope).pathname)) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    })());
    return;
  }

  // Web fonts: answer from the cache, refresh it in the background.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith((async () => {
      const cache = await caches.open(FONTS);
      const hit = await cache.match(req);
      const fresh = fetch(req).then((res) => { if (res.ok || res.type === 'opaque') cache.put(req, res.clone()); return res; });
      if (hit) { fresh.catch(() => {}); return hit; }
      return fresh;
    })());
  }
});
