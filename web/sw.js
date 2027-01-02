const CACHE = 'clinical-quiz-pwa-20270101-v2611';
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./design_v2.css",
  "./design_v3.css",
  "./app.js",
  "./sfx.js",
  "./question-ai.js",
  "./image_supplements.js",
  "./answer_etiology.js",
  "./analysis_plus.js",
  "./data_manifest.js",
  "./kb_manifest.js",
  "./kg_manifest.js",
  "./skp_manifest.js",
  "./manifest.webmanifest",
  "./icon.svg",
  "./app_icon_512.png",
  "./app_icon_192.png",
  "./app_icon_180.png"
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      const oldKeys = keys.filter(k => k !== CACHE);
      return Promise.all(oldKeys.map(k => caches.delete(k))).then(() => ({ upgraded: oldKeys.length > 0 }));
    }).then(({ upgraded }) => self.clients.claim().then(() => {
      // Only force a reload on a version upgrade (an older cache was removed).
      // First-time install has no old cache, so leave the page untouched.
      if (!upgraded) return;
      return self.clients.matchAll({ type: 'window' }).then(cs => cs.forEach(c => { try { c.navigate(c.url); } catch (_) {} }));
    }))
  );
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(caches.match(event.request, {ignoreSearch: true}).then(cached => cached || fetch(event.request).then(response => {
    const copy = response.clone();
    caches.open(CACHE).then(cache => cache.put(event.request, copy));
    return response;
  }).catch(() => event.request.mode === 'navigate' ? caches.match('./index.html') : Response.error())));
});
