// Base d'aliments embarquée (D94) : aliments génériques Ciqual (Anses) et produits Open Food Facts les plus courants
// en France, construite sur le PC par backend/src/coach/tools/base_aliments.py. Fichier TSV compressé en gzip
// (~3 Mo), chargé seulement à la première recherche d'aliment, gardé hors ligne par le service worker (sw.js).
// Une ligne : réf (code-barres, ou « c » + code Ciqual), nom, marque, unité (g | m = ml), kcal, protéines, glucides,
// lipides, fibres (pour 100 g ou 100 ml), portion (g ou ml). Recherche comme partout (js/recherche.js) : sans
// accents, tous les mots, « commence par » puis « début de mot », puis l'ordre du fichier (Ciqual, puis popularité).
import { mots, plier } from './recherche.js';

export const FICHIER = 'data/aliments-20261221.dat';
const MAX_CANDIDATS = 4000;

/** Octets (gzip ou déjà décompressés par le serveur web) → texte. */
export async function texteDe(octets) {
  const b = new Uint8Array(octets);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return new TextDecoder('utf-8').decode(b);
  if (typeof DecompressionStream === 'undefined') throw new Error('décompression indisponible');
  const flux = new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(flux).text();
}

/** Texte du fichier → base consultable. Les libellés sont repliés (sans accents) une fois, au chargement. */
export function lire(texte) {
  const L = texte.split('\n');
  const entete = L[0] && L[0].startsWith('#aliments') ? L.shift().split('\t') : null;
  while (L.length && !L[L.length - 1]) L.pop();
  // repli en un seul passage sur tout le texte (rapide sur téléphone), lignes et tabulations gardées
  const R = texte.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').split('\n');
  if (entete) R.shift();
  const T = new Array(L.length), N = new Uint16Array(L.length);
  for (let i = 0; i < L.length; i++) {
    const c = (R[i] || '').split('\t', 3);
    const n = (c[1] || '').replace(/[^a-z0-9]+/g, ' ').trim(), m = (c[2] || '').replace(/[^a-z0-9]+/g, ' ').trim();
    T[i] = m ? `${n} ${m}` : n; N[i] = Math.min(n.length, 65535);
  }
  return { lignes: L, textes: T, longueurs: N, version: entete ? entete[2] : '', taille: L.length };
}

const nb = v => (v === '' || v == null ? null : +v);
/** Aliment n° i, au format du catalogue de l'appli (id = réf « off:… » ou « ciqual:… »). */
export function aliment(B, i) {
  const [r, name, producer, u, kcal, p, g, l, fib, portion] = B.lignes[i].split('\t');
  const ciqual = r[0] === 'c', ref = ciqual ? 'ciqual:' + r.slice(1) : 'off:' + r;
  return {
    id: ref, ref, src: ciqual ? 'ciqual' : 'off', name, producer: producer || null, unit: u === 'm' ? 'ml' : 'g',
    kcal: nb(kcal), protein_g: nb(p), carb_g: nb(g), fat_g: nb(l), fiber_g: nb(fib),
    servings: portion ? [{ name: 'portion', amount: +portion }] : [], uses: 0, last: null,
  };
}

function rangDe(B, i, pq, ws) {
  const nom = B.textes[i].slice(0, B.longueurs[i]);
  if (nom.startsWith(pq)) return 0;
  const debuts = nom.split(' ');
  return ws.every(m => debuts.some(d => d.startsWith(m))) ? 1 : 2;
}

/** Aliments dont le nom ou la marque contient tous les mots ; { items, total, exact }. */
export function chercher(B, q, max = 30) {
  const ws = mots(q);
  if (!B || !ws.length) return { items: [], total: 0, exact: false };
  const pq = plier(q), T = B.textes, C = [];
  let total = 0;
  for (let i = 0; i < T.length; i++) {
    const h = T[i];
    let ok = true;
    for (const m of ws) if (!h.includes(m)) { ok = false; break; }
    if (!ok) continue;
    total++;
    if (C.length < MAX_CANDIDATS) C.push(i);
  }
  const R = C.map(i => ({ i, r: rangDe(B, i, pq, ws) })).sort((a, b) => a.r - b.r || a.i - b.i);
  return {
    items: R.slice(0, max).map(x => aliment(B, x.i)), total,
    exact: R.some(x => B.textes[x.i].slice(0, B.longueurs[x.i]) === pq),
  };
}

/** Télécharge et lit la base (fetch injectable pour les tests). */
export async function charger({ url = FICHIER, fetch: f = (...a) => globalThis.fetch(...a) } = {}) {
  const r = await f(url);
  if (!r.ok) throw new Error(`base d’aliments absente (${r.status})`);
  return lire(await texteDe(await r.arrayBuffer()));
}
