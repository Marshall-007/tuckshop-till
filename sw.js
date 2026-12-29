// The whole app is saved on the device, so it opens at once, even without internet.
// Change the number below with every release: devices then fetch the full new version and switch to it.
const CACHE = 'tuckshop-till-17';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'items.js', 'config.js', 'sync.js', 'files.js', 'import.js', 'owe.js', 'admin.js'];
const EXTRAS = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png']; // nice to have: never stop the till from being saved
const get = async (c, f, tries) => {
  for (let i = 1; ; i++) {
    try { const r = await fetch(new Request(f, { cache: 'no-cache' })); if (!r.ok) throw new Error(r.status); return await c.put(f, r); }
    catch (e) { if (i >= tries) throw e; await new Promise(ok => setTimeout(ok, i * 1000)); }
  }
};
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await Promise.all([...FILES.map(f => get(c, f, 5)), ...EXTRAS.map(f => get(c, f, 2).catch(() => {}))]);
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('tuckshop-till-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE), hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    try { return await fetch(e.request); }
    catch (err) { if (e.request.mode === 'navigate') { const home = await c.match('./'); if (home) return home; } throw err; }
  })());
});
