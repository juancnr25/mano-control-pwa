/* ManoControl PWA: funciona sin internet después de la primera carga.
   Sube la versión en cada publicación para que el celular tome los cambios. */
const VERSION = 'mano-v1';
const BASE = ['./', 'index.html', 'estilos.css', 'app.js', 'motor.js', 'web.js', 'capacitor.js', 'manifest.webmanifest',
  'iconos/icon-192.png', 'iconos/icon-512.png', 'iconos/apple-touch-icon.png', 'iconos/maskable-512.png'];
const DETECTOR = ['mp/vision_bundle.mjs', 'mp/wasm/vision_wasm_internal.js', 'mp/wasm/vision_wasm_internal.wasm', 'mp/hand_landmarker.task'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(BASE);
    // el detector pesa ~25 MB: se intenta guardar ya, y si falla se guarda al primer uso
    await Promise.all(DETECTOR.map(u => c.add(u).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  const propio = u.origin === location.origin;
  const detectorExterno = /cdn\.jsdelivr\.net\/npm\/@mediapipe|storage\.googleapis\.com\/mediapipe-models/.test(r.url);
  if (!propio && !detectorExterno) return;           // Remoto.py y demás: directo a la red
  if (propio && (r.mode === 'navigate' || u.pathname.endsWith('/index.html'))) {
    // la página: red primero para tomar cambios, caché si no hay señal
    e.respondWith(fetch(r).then(res => { const cp = res.clone(); caches.open(VERSION).then(c => c.put('index.html', cp)); return res; })
      .catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith((async () => {
    const hit = await caches.match(r, {ignoreSearch: true});
    if (hit) return hit;
    const res = await fetch(r);
    if (res.ok) { const cp = res.clone(); caches.open(VERSION).then(c => c.put(r, cp)); }
    return res;
  })());
});
