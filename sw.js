/* Home Sentinel (Thermostat Sentinel until 4.1.0): the copy kept on the device, so that the app opens without a connection.

   Every page is taken from the network whenever it answers, and a copy is kept on the
   device. When the network does not answer (or takes too long), the copy is shown and marked. The readings are not
   kept here: the page keeps the last ones itself, sealed with its key. Requests to other sites
   (the service on Cloudflare that reads and sets the thermostats) are not touched. */
const CACHE = 'thermo-offline-1';
const FILES = ['./', 'manual.html', 'version.json', 'manifest.webmanifest', 'icon.png', 'icon-512.png', 'icon.svg', 'favicon.svg', 'favicon.png',
  'fonts/titillium-web-latin-300-normal.woff2', 'fonts/titillium-web-latin-400-normal.woff2', 'fonts/titillium-web-latin-600-normal.woff2', 'fonts/titillium-web-latin-700-normal.woff2'];
const SCOPE = self.registration.scope;
const WAIT_MS = 6000;   // a network that has not answered by then counts as absent for this request

// one stored copy per file, whatever follows the "?" (version numbers, time stamps)
function keyOf(u) {
  const x = new URL(u, SCOPE);
  x.search = ''; x.hash = '';
  if (x.pathname.endsWith('/index.html')) x.pathname = x.pathname.slice(0, -'index.html'.length);
  return x.href;
}

// take a fresh copy of every file (at install, and when the page says that a new app version has arrived)
async function keepAll() {
  const cache = await caches.open(CACHE);
  await Promise.all(FILES.map(async f => {
    try { const r = await fetch(new URL(f, SCOPE), {cache: 'no-store'}); if (r.ok) await cache.put(keyOf(f), r) } catch (e) { /* taken at first use */ }
  }));
}

self.addEventListener('install', ev => { ev.waitUntil(keepAll().then(() => self.skipWaiting())) });
self.addEventListener('message', ev => { if (ev.data === 'refresh') ev.waitUntil(keepAll()); if (ev.data === 'push?' && ev.ports[0]) ev.ports[0].postMessage('yes') });

// A notification (6.4.0 a test, 6.5.0 the real ones). One without content is the test: its words are here. The others bring
// their own, sealed for this device, and the page they are about.
self.addEventListener('push', ev => {
  let m = null;
  try { m = ev.data ? ev.data.json() : null } catch (e) { /* no words that can be read: the test's, since something must be shown */ }
  const title = m && m.title ? String(m.title) : 'Home Sentinel', body = m && m.title ? String(m.body || '') : 'Test: notifications reach this device.';
  ev.waitUntil(self.registration.showNotification(title, {body, icon: 'icon.png', data: {page: m && /^[a-z]{2,20}$/.test(m.page || '') ? m.page : ''}}));
});
self.addEventListener('notificationclick', ev => {
  const page = (ev.notification.data || {}).page || '';
  ev.notification.close();
  ev.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(c => {
    if (!c.length) return self.clients.openWindow(SCOPE + (page ? '#go-' + page : ''));
    if (page) c[0].postMessage({go: page});
    return c[0].focus();
  }));
});

self.addEventListener('activate', ev => {
  ev.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('thermo-offline-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;
  ev.respondWith(answer(ev));
});

async function answer(ev) {
  const req = ev.request, key = keyOf(req.url), cache = await caches.open(CACHE);
  const fromNet = (async () => {
    const r = await fetch(req);
    if (r.status >= 500) throw new Error('server ' + r.status);
    if (r.ok) ev.waitUntil(cache.put(key, r.clone()).catch(() => {}));
    return r;
  })();
  try {
    return await Promise.race([fromNet, new Promise((_, no) => setTimeout(() => no(new Error('slow')), WAIT_MS))]);
  } catch (e) {
    const kept = await cache.match(key);
    if (!kept) return fromNet;            // nothing kept for this file: wait for the network after all
    fromNet.catch(() => {});              // a late answer still refreshes the copy
    const h = new Headers(kept.headers);
    h.set('X-Thermo-Offline', '1');        // tells the page that this is the copy kept on the device
    return new Response(kept.body, {status: kept.status, statusText: kept.statusText, headers: h});
  }
}
