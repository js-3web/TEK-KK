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
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (e.request.mode === 'navigate') { // strona: najpierw sieć (świeża wersja), potem kopia
    e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const k = r.clone(); void caches.open(CACHE).then((c) => c.put('./', k)) } return r }).catch(() => caches.match('./', { ignoreVary: true })))
    return
  }
  if (!url.pathname.includes('/assets/') && !url.pathname.includes('/pdfjs/') && !/\.(svg|png|webmanifest)$/.test(url.pathname)) return
  e.respondWith(caches.match(e.request, { ignoreVary: true }).then((hit) => hit ?? fetch(e.request).then((r) => { if (r.ok) { const k = r.clone(); void caches.open(CACHE).then((c) => c.put(e.request, k)) } return r })))
})
