// Service worker de Elio (app instalable). Nunca guarda chats ni datos de la cuenta: solo la «cáscara» de la página
// para que abra rápido y muestre un aviso si no hay internet. Las respuestas de la IA y la base de datos siempre van por la red.
const VERSION = 'elio-v3';
const CASCARA = ['./', './index.html', './app.css', './img/Elio_Icono-192.png', './img/Elio_Avatar-160.webp'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CASCARA)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;   // Supabase, IA y todo lo externo: siempre red
  // Primero la red (para tener siempre la versión nueva); si no hay internet, lo guardado
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok && CASCARA.some((p) => u.pathname.endsWith(p.replace('./', '/')) || (p === './' && u.pathname.endsWith('/')))) { const copia = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copia)); }
    return r;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('./index.html'))));
});
