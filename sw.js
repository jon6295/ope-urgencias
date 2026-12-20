// Service worker: guarda la app en el iPhone para que funcione sin conexión.
// Al publicar cambios (p. ej. respuestas nuevas), sube el número de VERSION.
const VERSION = 'opo-urg-v11';
const FILES = [
  './', 'styles.css', 'app.js', 'data.js', 'respuestas.js', 'explicaciones.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'img/p58_Image277.jpg', 'img/p65_Image307.jpg', 'img/p91_Image420.jpg', 'img/p93_Image431.jpg',
  'img/p95_Image436.jpg', 'img/p96_Image439.jpg', 'img/p99_Image455.jpg', 'img/p101_Image465.jpg',
  'img/p104_Image481.jpg', 'img/p105_Image486.jpg', 'img/p106_Image492.jpg', 'img/p107_Image498.jpg',
  'img/p109_Image507.jpg', 'img/p111_Image517.jpg', 'img/p111_Image518.jpg',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Red primero para los datos (así llegan las respuestas nuevas), caché si no hay conexión.
// Si la red no contesta en 3 s (p. ej. bloqueos de Cloudflare), se usa la copia guardada
// en vez de quedarse esperando. Caché primero para el resto.
const NET_TIMEOUT = 3000;
function fromNetwork(req) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), NET_TIMEOUT);
    // no-cache: revalida siempre con el servidor (GitHub Pages cachea 10 min)
    fetch(req, { cache: 'no-cache' }).then(r => { clearTimeout(t); resolve(r); }, err => { clearTimeout(t); reject(err); });
  });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const path = new URL(req.url).pathname;
  const networkFirst = /\/(respuestas\.js|explicaciones\.js|data\.js|app\.js|styles\.css|index\.html)?$/.test(path);
  if (networkFirst) {
    e.respondWith(
      fromNetwork(req).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req)))
    );
  } else {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req)));
  }
});
