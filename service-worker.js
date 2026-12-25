/* IZECHANGE PWA : cache uniquement les fichiers de l'application, jamais les API ni les publicités. */
const CACHE_NAME = "izechange-shell-v5";
const APP_SHELL = [
  "/", "/index.html", "/style.css", "/config.js", "/lang.js", "/site.js",
  "/chart.js", "/app.js", "/animations.js", "/pwa.js", "/manifest.webmanifest", "/logo.svg",
  "/icons/icon-192.png", "/icons/icon-512.png", "/robots.txt", "/sitemap.xml", "/a-propos.html", "/contact.html",
  "/conditions.html", "/confidentialite.html", "/pro.html", "/pro.js", "/guides.html", "/faq.html", "/methodologie.html", "/ads.txt"
];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then(response => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put("/index.html", copy));
      return response;
    }).catch(() => caches.match(request).then(cached => cached || caches.match("/index.html"))));
    return;
  }
  event.respondWith(caches.match(request).then(cached => {
    const fresh = fetch(request).then(response => {
      if (response && response.ok) caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
      return response;
    }).catch(() => cached);
    return cached || fresh;
  }));
});
