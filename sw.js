// Service worker : ouvre l'application hors ligne sans jamais figer une ancienne interface.
// Coquille (index.html, js, css…) : réseau d'abord, copie mise en cache à chaque réponse ; repli sur le cache si le
// réseau manque ou tarde (hors ligne garanti). Les appels à api.github.com ne passent jamais par ici (autre origine).
// Changer VERSION à chaque publication : les anciens caches sont purgés à l'activation.
// Base d'aliments embarquée (D94, ~3 Mo) : à part, dans DONNEES, mise en cache à sa première lecture (pas à
// l'installation) puis servie depuis le cache ; gardée d'une version à l'autre tant que son nom (daté) ne change pas.
const VERSION = 'coach-mobile-v32';
const DONNEES = 'coach-donnees';
const FICHIERS_DONNEES = ['data/aliments-20261221.dat'];  // = FICHIER de js/base-aliments.js
const COQUILLE = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/crypto.js', 'js/store.js', 'js/github.js', 'js/plan.js', 'js/vues.js', 'js/muscu.js', 'js/analyse.js', 'js/alim.js', 'js/dictee.js', 'js/dictee-vue.js', 'js/voix.js', 'js/ia.js', 'js/yazio.js', 'js/profil.js', 'js/etat.js', 'js/ui.js', 'js/recherche.js', 'js/propositions.js', 'js/serveur.js', 'js/base-aliments.js', 'js/garmin.js', 'js/compte.js', 'js/coach.js',
  'fonts/exo2-600.woff2', 'fonts/exo2-700.woff2', 'fonts/texte-400.woff2', 'fonts/texte-700.woff2',
  'icons/icone-192.png', 'icons/icone-512.png', 'icons/icone-180.png', 'icons/icone-maskable-512.png',
];
const DELAI = 4000; // au-delà, le cache répond (réseau lent) ; la réponse du réseau met quand même le cache à jour

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(COQUILLE.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  const garder = new Set(FICHIERS_DONNEES.map(f => new URL(f, self.registration.scope).href));
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== DONNEES).map(k => caches.delete(k))))
    .then(() => caches.open(DONNEES)).then(c => c.keys().then(rs => Promise.all(rs.filter(r => !garder.has(r.url)).map(r => c.delete(r)))))
    .then(() => self.clients.claim()));
});
const estDonnee = url => FICHIERS_DONNEES.some(f => url.href === new URL(f, self.registration.scope).href);

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (estDonnee(url)) {  // fichier daté, jamais modifié : le cache d'abord
    e.respondWith(caches.open(DONNEES).then(async c => {
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok && r.type === 'basic') await c.put(req, r.clone());
      return r;
    }));
    return;
  }
  const nav = req.mode === 'navigate';
  // navigation : une seule entrée « index.html », quels que soient les paramètres (?demo=1…)
  const cle = nav ? new URL('index.html', self.registration.scope).href : req;
  const reseau = fetch(req, { cache: 'no-cache' });
  e.waitUntil(reseau.then(async r => {
    if (r.ok && r.type === 'basic') await (await caches.open(VERSION)).put(cle, r.clone());
  }).catch(() => {}));
  e.respondWith((async () => {
    const enCache = async () => { const c = await caches.open(VERSION); return nav ? c.match(cle) : c.match(req, { ignoreSearch: true }); };
    try {
      const r = await Promise.race([reseau, new Promise((_, ko) => setTimeout(() => ko(new Error('délai')), DELAI))]);
      if (r.ok) return r.clone();
      return (await enCache()) || r;
    } catch (err) {
      const hit = await enCache();
      if (hit) return hit;
      return new Response('Hors ligne', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});
