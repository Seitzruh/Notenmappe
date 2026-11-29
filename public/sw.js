// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// Notenmappe – Service Worker: App offline starten, gespeicherte Listen offline anzeigen.
const SHELL = 'nm-shell-v34';
const API = 'nm-api';
const FILES = 'nm-files';
const THUMBS = 'nm-thumbs';
const SHELL_FILES = [
  './', 'index.html', 'share.html', 'style.css', 'app.js', 'viewer.js', 'upload.js', 'install.js', 'icon.svg', 'manifest.webmanifest',
  'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k.startsWith('nm-shell-') && k !== SHELL).map((k) => caches.delete(k)),
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (req.headers.has('range')) return;              // Video-Streaming direkt
  const p = url.pathname;

  if (p.endsWith('/api.php')) {
    const a = url.searchParams.get('a');
    if (a === 'login' || a === 'logout' || a === 'opened') return;
    e.respondWith(networkFirst(req, API));
  } else if (p.endsWith('/file.php')) {
    if (url.searchParams.has('thumb')) e.respondWith(cacheFirst(req, THUMBS, true));
    else e.respondWith(cacheFirst(req, FILES, false));
  } else if (p.endsWith('.html') && url.searchParams.has('t')) {
    e.respondWith(sharePage(req));                    // Freigabeseite (offline, wenn gespeichert)
  } else {
    e.respondWith(networkFirst(req, SHELL, true));
  }
});

async function networkFirst(req, name, shell = false) {
  const cache = await caches.open(name);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: shell && req.mode === 'navigate' });
    if (hit) return hit;
    if (shell) return new Response('offline', { status: 503 });
    return new Response(JSON.stringify({ error: 'offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }
}

async function sharePage(req) {
  try {
    return await fetch(req);
  } catch {
    return (await caches.match(req)) || (await caches.match('share.html', { ignoreSearch: true }))
      || new Response('offline', { status: 503 });
  }
}

async function cacheFirst(req, name, store) {
  const hit = await caches.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (store && res.ok) (await caches.open(name)).put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
  const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
  return hit || (await net) || new Response('offline', { status: 503 });
}
