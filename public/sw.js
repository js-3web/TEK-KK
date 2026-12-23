// Service worker: mały program w przeglądarce, który trzyma kopię plików
// aplikacji. Dzięki niemu aplikacja otwiera się na budowie bez zasięgu.
// Danych z serwera tu nie ma, one są w IndexedDB (patrz src/lib/store.ts).
const CACHE = 'tekkk-v1'
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './ikona.svg', './logo-bin.svg', './znak-bin.svg', './manifest.webmanifest']))) })
self.addEventListener('activate', (e) => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k); await self.clients.claim() })()))
// Aplikacja przysyła listę wszystkich swoich plików: brakujące pobieramy, stare usuwamy.
self.addEventListener('message', (e) => {
  if (!Array.isArray(e.data)) return
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    const want = new Set(e.data.map((u) => new URL(u, self.registration.scope).href))
    for (const k of await c.keys()) if (k.url.includes('/assets/') && !want.has(k.url)) await c.delete(k)
    for (const u of want) if (!(await c.match(u, { ignoreVary: true }))) await c.add(u).catch(() => {})
  }))
})
// Pyta otwarte okno aplikacji, czy ta rozmowa jest właśnie na ekranie.
const onScreen = (w, room) => new Promise((done) => { const c = new MessageChannel(); c.port1.onmessage = (e) => done(e.data === true); setTimeout(() => done(false), 400); w.postMessage({ room }, [c.port2]) })
// Powiadomienie z serwera. Przeglądarka budzi ten plik nawet przy zamkniętej aplikacji.
self.addEventListener('push', (e) => {
  let d = {}
  try { d = e.data.json() } catch { /* pusta wiadomość */ }
  e.waitUntil((async () => {
    // rozmowa jest właśnie na ekranie: nie dublujemy (Apple wymaga pokazania każdego powiadomienia)
    const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && !/Chrome|Firefox/.test(navigator.userAgent)
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!apple && d.room && (await Promise.all(wins.filter((w) => w.focused).map((w) => onScreen(w, d.room)))).includes(true)) return
    await self.registration.showNotification(d.title || 'TEK-KK', { body: d.body || 'Nowa wiadomość', lang: 'pl', icon: './ikona-192.png', badge: './ikona-znaczek.png', tag: d.room || 'tek-kk', renotify: true, data: { path: d.path || '' } })
    if (d.path) await self.navigator.setAppBadge?.().catch(() => {})
  })())
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const path = e.notification.data?.path || ''
  e.waitUntil((async () => {
    const [w] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!w) return self.clients.openWindow(new URL('./#/' + path, self.registration.scope).href)
    await w.focus().catch(() => {})
    if (path) w.postMessage({ go: path })
  })())
})
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (e.request.mode === 'navigate') { // strona: najpierw sieć (świeża wersja), potem kopia
    e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const k = r.clone(); void caches.open(CACHE).then((c) => c.put('./', k)) } return r }).catch(() => caches.match('./', { ignoreVary: true })))
    return
  }
  if (!url.pathname.includes('/assets/') && !url.pathname.includes('/pdfjs/') && !url.pathname.includes('/anonimizator/') && !/\.(svg|png|webmanifest)$/.test(url.pathname)) return
  e.respondWith(caches.match(e.request, { ignoreVary: true }).then((hit) => hit ?? fetch(e.request).then((r) => { if (r.ok) { const k = r.clone(); void caches.open(CACHE).then((c) => c.put(e.request, k)) } return r })))
})
