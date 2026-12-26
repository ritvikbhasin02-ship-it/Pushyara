/* Offline shell and free lessons only. Nothing from the account server is ever stored here: only the listed public files are handled. */
const CACHE = 'pushyara-f5c98ed07e1e';
const FILES = ["./", "index.html", "app.js", "backend.js", "web.js", "config.js", "report.js", "jyotish-core.js", "lifereport-facts.js", "manifest.webmanifest", "privacy.html", "terms.html", "legal.css", "icons/icon-192.png", "data/library.json", "data/library.hi.json", "data/manifest.json", "data/fields.json", "data/terms.json", "data/sources.json", "data/stage-00.json", "data/field-ved.json", "data/field-dar.json", "data/field-kar.json", "data/field-yog.json", "data/field-man.json", "data/field-ayu.json", "data/field-sam.json", "data/field-vas.json", "data/field-pal.json", "data/field-num.json", "data/field-wes.json", "data/field-chi.json", "data/field-tar.json", "data/field-her.json", "data/field-psy.json", "data/field-sky.json", "data/field-evi.json", "vendor/supabase.js", "vendor/astronomy.browser.min.js"];
const WANTED = new Set(FILES.map(f => new URL(f, self.location).href));
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('pushyara-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url); u.hash = ''; if (u.origin === self.location.origin) u.search = '';
  if (!WANTED.has(u.href)) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(u.href, copy)); } return r; })
    .catch(() => caches.match(u.href)));
});
