// Dictée d'un repas (D87) : d'un texte en vrac (« ce midi 150 g de riz, deux œufs et un skyr ») à une liste d'aliments
// à relire. Règles seulement, sans IA ni réseau. Commun au téléphone et au PC (frontend/src/lib/dictee.ts l'importe).
// Principe : ne jamais choisir en silence. Un aliment peu sûr, une quantité déduite ou un mot non reconnu sont signalés
// (`doutes`) et l'utilisateur valide toujours la liste. Testé dans tests/dictee.test.mjs.
import { plier } from './recherche.js';

const DE = new Set(['de', 'd', 'du', 'des']);
const ADJ = new Set(['petit', 'petite', 'petits', 'petites', 'grand', 'grande', 'grands', 'grandes', 'gros', 'grosse', 'grosses', 'bon', 'bonne', 'bonnes', 'beau', 'belle']);
const ARTICLES = new Set([...DE, 'la', 'le', 'les', 'l', 'a', 'au', 'aux', 'en', 'mon', 'ma', 'mes', 'ce', 'cette', 'cet', 'peu', 'sur', 'pour', 'dans']);
const VIDES = new Set([...DE, 'la', 'le', 'les', 'l', 'a', 'au', 'aux', 'en', 'un', 'une', 'et', 'avec']);
const PAROLES = new Set(['j', 'ai', 'je', 'me', 'm', 'suis', 'on', 'a', 'pris', 'prends', 'prend', 'mange', 'manger', 'bu', 'bois', 'boire', 'avais', 'avait', 'c', 'etait', 'est', 'il', 'y', 'euh', 'heu', 'hum',
  'ben', 'bah', 'bon', 'donc', 'alors', 'voila', 'environ', 'aussi', 'fait', 'repas', 'genre', 'apres', 'encore', 'juste', 'dessert', 'entree', 'plat', 'cote', 'ete', 'etre', 'eu', 'repris', 'fini', 'termine', 'commence', 'par', 'que', 'qu', 'ca', 'vers', 'tout', 'peut', 'crois', 'presque', 'quelques', 'quelque']);
const SEPARE = new Set(['et', 'puis', 'ensuite', 'avec', 'plus', 'ainsi', '+', '&']);
// Enrobage d'une phrase parlée (D89) : lieu, déroulé du repas, verbes, mots de liaison. Jamais un aliment à lui seul :
// retiré avant de chercher l'aliment, et un morceau qui n'est fait que de ces mots ne donne aucune ligne.
const ENROBAGE = new Set(['restaurant', 'resto', 'restau', 'cantine', 'self', 'brasserie', 'maison', 'chez', 'boulot', 'travail', 'bureau', 'ami', 'amis', 'copain', 'copains', 'copine', 'famille', 'parent', 'parents',
  'etais', 'etait', 'etions', 'etiez', 'etaient', 'suis', 'sommes', 'allee', 'alle', 'alles', 'sorti', 'sortie', 'nous', 'vous', 'avons', 'avez', 'ont', 'avions', 'mangeais', 'mangeait', 'mangions', 'mangee', 'manges', 'mangees',
  'pris', 'prise', 'prises', 'prendre', 'pense', 'sais', 'rappelle', 'souviens', 'mis', 'fais', 'prepare', 'preparee', 'cuisine', 'cuisinee', 'commande', 'commandee', 'servi', 'servie', 'accompagne', 'accompagnee', 'accompagnes',
  'menu', 'formule', 'principal', 'premier', 'premiere', 'deuxieme', 'second', 'seconde', 'troisieme', 'dernier', 'derniere', 'fois', 'mais', 'sinon', 'enfin', 'quoi', 'bref', 'vraiment', 'super', 'tres', 'trop', 'bien', 'vite', 'rapide', 'rapidement',
  'hui', 'aujourd', 'jour', 'journee', 'semaine', 'heure', 'heures', 'midi', 'comme', 'ou', 'non', 'oui', 'pas', 'rien', 'autre', 'chose', 'moi', 'toi', 'lui', 'elle', 'eux', 'coup', 's', 'n', 't', 'fait', 'faite', 'fais']);
// Mots de préparation qui n'identifient pas l'aliment : « tartine de chèvre » = le chèvre. Écartés s'il reste un autre mot.
const FAIBLES = new Set(['tartine', 'toast', 'plat', 'assiette', 'bout', 'morceau', 'part', 'portion', 'peu', 'reste', 'fond', 'petit', 'petite', 'gros', 'grosse', 'bonne', 'bon']);

// Nombres en lettres (0 à 999) : la reconnaissance vocale écrit tantôt « 150 », tantôt « cent cinquante ».
const NB = new Map(Object.entries({ zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16, vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60 }));
// « demi-écrémé », « demi-sel » : partie du nom, pas une fraction
const DEMI_NOM = /^(ecrem|sel$)/;
const CENT = /^cents?$/, DEMI = /^demie?s?$/, QUART = /^quarts?$/;

// Unités : poids et volumes exacts, puis portions (noms Yazio possibles, et poids usuel si l'aliment n'a pas la portion).
const MESURES = new Map(Object.entries({ g: ['g', 1], gr: ['g', 1], gramme: ['g', 1], kg: ['g', 1000], kilo: ['g', 1000], kilogramme: ['g', 1000], ml: ['ml', 1], millilitre: ['ml', 1], cl: ['ml', 10], centilitre: ['ml', 10], l: ['ml', 1000], litre: ['ml', 1000] }));
const SOUPE = [['tablespoon'], 15], CAFE = [['teaspoon'], 5];
const PORTIONS = new Map(Object.entries({
  'cuillere a soupe': SOUPE, 'cuilleree a soupe': SOUPE, 'cuil a soupe': SOUPE, 'c a soupe': SOUPE, cuillere: SOUPE, cuilleree: SOUPE,
  'cuillere a cafe': CAFE, 'cuilleree a cafe': CAFE, 'cuil a cafe': CAFE, 'c a cafe': CAFE,
  tranche: [['slice', 'piece'], 30], verre: [['glass', 'cup'], 200], tasse: [['cup', 'mug', 'glass'], 200], mug: [['mug', 'cup'], 250], bol: [['bowl'], 300],
  pot: [['pot', 'jar', 'cup', 'container', 'package', 'each', 'piece', 'portion'], 125], portion: [['portion', 'serving'], null], part: [['portion', 'serving', 'slice', 'piece'], null],
  tartine: [['slice', 'piece'], 40], toast: [['slice', 'piece'], 30], sandwich: [['piece', 'each', 'portion'], 80], shaker: [['scoop', 'serving', 'portion'], 30],
  poignee: [['handful'], 30], assiette: [['plate', 'portion'], 300], barre: [['bar', 'piece', 'each'], null], dose: [['scoop', 'serving', 'portion'], 30], scoop: [['scoop', 'serving', 'portion'], 30],
  piece: [['piece', 'each', 'unit'], null], unite: [['each', 'unit', 'piece'], null], morceau: [['piece', 'slice'], null], carre: [['square', 'piece'], 10],
  canette: [['can'], 330], bouteille: [['bottle'], 500], brique: [['package', 'pack', 'bottle'], null], paquet: [['package', 'pack'], null], sachet: [['package', 'pack', 'bag', 'portion'], null], filet: [['fillet', 'piece', 'portion'], null],
}));
const VAGUES = /^(handful|portion|serving|slice|tablespoon|teaspoon|plate|bowl)/;  // « 6 amandes » n'est pas six poignées
const PIECES = /^(piece|each|unit|egg|fruit|whole|medium|regular|standard|item)/;

// Repas et jours : expressions, les plus longues d'abord.
const REPERES = [
  ['breakfast', ['petit dejeuner', 'petits dejeuners', 'petit dejeune', 'petit dej', 'ptit dej', 'p tit dej', 'ce matin', 'au reveil', 'matin']],
  ['snack', ['apres midi', 'gouter', 'collation', 'en cas', 'encas', 'grignotage', 'grignote']],
  ['lunch', ['dejeuner', 'dejeune', 'midi']],
  ['dinner', ['diner', 'dine', 'souper', 'soir', 'soiree']],
].flatMap(([meal, l]) => l.map(x => ({ meal, mots: x.split(' ') })))
  .concat([['avant hier', -2], ['hier', -1], ['aujourd hui', 0]].map(([x, jour]) => ({ jour, mots: x.split(' ') })))
  .sort((a, b) => b.mots.length - a.mots.length);
const AVANT_REPERE = new Set(['a', 'au', 'le', 'ce', 'cet', 'cette', 'pour', 'l', 'mon', 'du', 'de', 'dans', 'en', 'd', 'la', 'ma', 'comme']);

const singulier = w => (w.length > 3 && /[sx]$/.test(w) && !/(ss|us|is|as)$/.test(w) ? w.slice(0, -1) : w);

// ---------- découpage en mots ----------
/** Mots du texte : {o: écrit, p: plié, n: nombre ou null, art: « un / une », pct: pourcentage}, ou {stop, fin} pour la
 * ponctuation (`fin` : fin de phrase, la virgule ne l'est pas). */
function lexer(texte) {
  const L = [];
  for (const [m] of String(texte || '').matchAll(/\d+(?:[.,]\d+)?\s*%|[1-9][ \u00a0\u202f]\d{3}(?=\s*(?:g|ml|gr|grammes?|millilitres?)\b)|\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?|\p{L}+|\n|[^\s]/gu)) {
    if (/^\d.*%$/.test(m)) L.push({ o: m, p: m.replace(/\s*%$/, ''), n: null, pct: true });
    else if (m.includes('/') && /^\d/.test(m)) { const [a, b] = m.split('/').map(Number); L.push({ o: m, p: m, n: b ? a / b : null }); }
    else if (/^\d/.test(m)) L.push({ o: m, p: m, recolle: /\s/.test(m), n: parseFloat(m.replace(/\s/g, '').replace(',', '.')) });
    else if (/^h$/i.test(m) && L.length && L[L.length - 1].n != null) L[L.length - 1].h = true;  // « 16h »
    else if (/^\p{L}/u.test(m)) L.push({ o: m, p: plier(m), n: null });
    else if (/[.;!?\n]/.test(m)) L.push({ stop: true, fin: true });
    else if (/[,:]/.test(m)) L.push({ stop: true });
    else if (m === '+' || m === '&') L.push({ o: m, p: m, n: null });
    // apostrophe, tiret, parenthèses : simple limite de mot
  }
  // « vers 16 h 30 », « à 13 heures » : une heure, pas une quantité ; elle vaut repère de repas (D89)
  for (let i = 0; i < L.length; i++) {
    const t = L[i], suite = L[i + 1];
    if (t.n == null || t.n > 24 || t.stop) continue;
    if (!t.h && !(suite && !suite.stop && /^(h|heures?)$/.test(suite.p || ''))) continue;
    let k = i + (t.h ? 1 : 2), min = 0;
    // minutes sur deux chiffres seulement : « à 8 h 2 œufs », ce sont deux œufs
    if (L[k] && L[k].n != null && L[k].n < 60 && /^\d{2}$/.test(L[k].o || '') && !L[k].stop && !(L[k + 1] && MESURES.has(singulier(L[k + 1].p || '')))) { min = L[k].n; k++; }
    L.splice(i, k - i, { o: 'heure', p: '', heure: t.n + min / 60 });
  }
  // « 150 grammes, de riz » : la virgule vient d'une pause dans la phrase
  const P = L.filter((t, i) => !(t.stop && !t.fin && L[i - 1] && MESURES.has(singulier(L[i - 1].p || '')) && L[i + 1] && DE.has(L[i + 1].p)));
  return fractions(nombres(P));
}

/** « quatre-vingt-dix » → {n: 90, i: indice suivant} ; null si aucun nombre en lettres à cet endroit. */
function lireNombre(L, i0) {
  const p = i => (L[i] && !L[i].stop && L[i].n == null ? L[i].p : ''), v = i => (NB.has(p(i)) ? NB.get(p(i)) : null);
  const sous100 = i => {
    let a = v(i); if (a == null) return null;
    let j = i + 1;
    if (a === 4 && v(j) === 20) { a = 80; j++; const b = v(j); if (b != null && b > 0 && b < 20) { const c = b === 10 && v(j + 1) >= 7 && v(j + 1) <= 9 ? v(++j) : 0; return { n: a + b + c, i: j + 1 }; } return { n: a, i: j }; }
    if (a >= 20) {
      if (p(j) === 'et' && (v(j + 1) === 1 || (a === 60 && v(j + 1) === 11))) return { n: a + v(j + 1), i: j + 2 };
      const b = v(j);
      if (b != null && b >= 2 && b < (a === 60 ? 20 : 10)) { const c = b === 10 && v(j + 1) >= 7 && v(j + 1) <= 9 ? v(++j) : 0; return { n: a + b + c, i: j + 1 }; }
      return { n: a, i: j };
    }
    if (a === 10 && v(j) >= 7 && v(j) <= 9) return { n: 10 + v(j), i: j + 1 };
    return { n: a, i: j };
  };
  let c = 0, j = i0;
  if (CENT.test(p(i0))) { c = 100; j = i0 + 1; }
  else { const a = sous100(i0); if (!a) return null; if (a.n < 2 || a.n > 9 || !CENT.test(p(a.i))) return a; c = a.n * 100; j = a.i + 1; }
  const r = sous100(j);
  // « cent une banane » n'existe pas à l'oral : « cent » puis « un » = deux nombres
  return r && r.n > 1 ? { n: c + r.n, i: r.i } : { n: c, i: j };
}
function nombres(L) {
  const R = [];
  for (let i = 0; i < L.length; i++) {
    const x = L[i].stop || L[i].pct || L[i].n != null ? null : lireNombre(L, i);
    if (!x) { R.push(L[i]); continue; }
    R.push({ o: L.slice(i, x.i).map(t => t.o).join(' '), p: String(x.n), n: x.n, art: /^une?$/.test(L[i].p) && x.i === i + 1 });
    i = x.i - 1;
  }
  return R;
}
/** « un et demi », « une banane et demie », « une demi », « trois quarts de », « la moitié d'une ». */
function fractions(R) {
  const S = [], p = i => (R[i] && !R[i].stop ? R[i].p : ''), demi = i => DEMI.test(p(i)) && !DEMI_NOM.test(p(i + 1));
  for (let i = 0; i < R.length; i++) {
    const t = R[i];
    if (p(i) === 'et' && DEMI.test(p(i + 1))) {
      const k = S.slice(-4).reverse().find(x => x.stop || x.n != null);
      if (k && k.n != null) { k.n += 0.5; k.art = false; i++; continue; }
    }
    if (t.n != null && (demi(i + 1) || QUART.test(p(i + 1)))) {
      S.push({ ...t, n: t.n * (DEMI.test(p(i + 1)) ? 0.5 : 0.25), art: false }); i++;
      if (p(i + 1) === 'de' || p(i + 1) === 'd') { if (R[i + 2] && R[i + 2].art) i += 2; }
    } else if (t.p === 'moitie' || (demi(i) && t.n == null)) {
      while (S.length && (S[S.length - 1].p === 'la' || S[S.length - 1].art)) S.pop();
      S.push({ ...t, n: 0.5 });
      let k = i + 1; if (DE.has(p(k))) k++;
      if (R[k] && R[k].art) i = k;  // « la moitié d'une banane » : l'article fait partie de la fraction
    } else S.push({ ...t });
  }
  return S;
}

// ---------- repas, jours, séparations ----------
const repere = (L, i) => (L[i] && L[i].heure != null ? { meal: repasDeLHeure(L[i].heure), mots: [''] }
  : REPERES.find(r => r.mots.every((m, k) => L[i + k] && !L[i + k].stop && L[i + k].p === m)) || null);

/** Segments {mots, meal, jour} : coupés à la ponctuation, aux « et / avec / puis » et aux repères de repas. Un repère
 * placé après les aliments (« du riz ce midi ») vaut pour eux ; placé avant, il vaut pour la suite. */
function segments(L, joindre) {
  const S = [];
  let cur = [], meal = null, jour = null;
  const clore = () => { if (cur.length) S.push({ mots: cur, meal, jour }); cur = []; };
  for (let i = 0; i < L.length; i++) {
    const t = L[i];
    if (t.stop) { clore(); if (t.fin) S.push({ fin: true }); continue; }
    const r = repere(L, i);
    if (r) {
      while (cur.length && AVANT_REPERE.has(cur[cur.length - 1].p)) cur.pop();
      let j = i + r.mots.length, r2 = null;
      if (r.jour != null) {  // « hier soir », « hier au déjeuner »
        let k = j; while (L[k] && !L[k].stop && AVANT_REPERE.has(L[k].p) && !repere(L, k)) k++;
        r2 = repere(L, k); if (r2 && r2.meal) j = k + r2.mots.length; else r2 = null;
      }
      const m = r.meal || (r2 && r2.meal) || null, d = r.jour ?? null, suite = L[j];
      const utile = cur.some(x => x.n == null && !PAROLES.has(x.p) && !ARTICLES.has(x.p) && !MESURES.has(x.p));
      clore();
      if (utile && (!suite || suite.stop || SEPARE.has(suite.p))) {  // en fin de groupe : il porte sur ce qui précède
        for (let k = S.length - 1, der = k; k >= 0 && !S[k].fin && (k === der || (S[k].meal == null && S[k].jour == null)); k--) {
          if (m) S[k].meal = m;
          if (d != null) S[k].jour = d;
        }
      } else {
        if (m) meal = m;
        if (d != null) jour = d;
      }
      i = j - 1;
      continue;
    }
    if (SEPARE.has(t.p) && !joindre(cur, L, i)) { clore(); continue; }
    cur.push(t);
  }
  clore();
  return S.filter(s => !s.fin);
}

// ---------- aliments ----------
const motsDe = s => plier(s).split(' ').filter(w => w && !VIDES.has(w)).map(singulier);
/** Mots dits qui peuvent désigner l'aliment, sans enrobage ni paroles : tous, et sans les mots de préparation
 * (« tartine », « petit ») s'il reste autre chose. */
function motsDits(s) {
  const q = motsDe(s).filter(w => !ENROBAGE.has(w) && !PAROLES.has(w) && !ARTICLES.has(w));
  const forts = q.filter(w => !FAIBLES.has(w));
  return forts.length && forts.length < q.length ? [q, forts] : [q];
}
/** Clé sonore : ce que la reconnaissance vocale confond (« skire » / « skyr », « fromage blan » / « blanc »). */
const son = w => w.replace(/ch/g, 'S').replace(/ph/g, 'f').replace(/qu/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/[ck]/g, 'k').replace(/y/g, 'i').replace(/(au|eau|o)/g, 'o')
  .replace(/(ai|ei|e)/g, 'e').replace(/h/g, '').replace(/(.)\1+/g, '$1').replace(/(e|s|t|x|d|p)+$/, '');

function distance1(a, b) {  // au plus une lettre d'écart
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, e = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++e > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return e + (a.length - i) + (b.length - j) <= 1;
}
function proche(a, b) {
  if (a === b) return 1;
  const c = Math.min(a.length, b.length);
  // « lait » n'est pas « laitue » : un mot court ne vaut que pour son pluriel ou une lettre de plus
  if (c >= 4 && (a.startsWith(b) || b.startsWith(a)) && (c >= 5 || Math.max(a.length, b.length) <= 5)) return 0.9;
  if (c >= 4 && son(a) === son(b) && son(a).length >= 3) return 0.85;
  return c >= 5 && a[0] === b[0] && distance1(a, b) ? 0.8 : 0;  // « verre » n'est pas « terre »
}

// « pâté » et « pâtes » ne se distinguent que par l'accent final ; comparé seulement si les deux mots sont accentués
const finE = o => /ée?s?$/.test(o), accentue = o => /[^\x00-\x7f]/.test(o);
const ecrits = s => new Map(String(s || '').normalize('NFC').toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean).map(o => [singulier(plier(o)), o]));
const autreMot = (a, b) => !!(a && b && accentue(a) && accentue(b) && finE(a) !== finE(b));

function index(foods) {
  const F = (foods || []).map(f => ({ f, nom: motsDe(f.name), ecrits: ecrits(f.name), marque: motsDe(f.producer || '') }));
  const suites = new Set();  // « pain 7 céréales » : le nombre fait partie du nom, ce n'est pas une quantité
  for (const x of F) for (let i = 1; i < x.nom.length; i++) if (/^\d+$/.test(x.nom[i])) suites.add(`${x.nom[i - 1]} ${x.nom[i]}`);
  return { F, suites };
}

/** Aliments de la liste qui correspondent, du plus au moins probable : {f, score, couv (part des mots dits retrouvés),
 * tete (le premier mot dit est dans le nom)}. À ressemblance égale, le plus utilisé d'abord. */
function trouver(ix, texte) {
  const V = motsDits(texte);
  if (!V[0].length) return [];
  // « tartine de chèvre » trouve la bûche de chèvre, « petit beurre » trouve le Petit beurre : meilleur des deux essais
  const M = new Map();
  for (const q of V) for (const r of essai(ix, q, texte)) { const m = M.get(r.f); if (!m || r.score > m.score) M.set(r.f, r); }
  return [...M.values()].sort((a, b) => b.score - a.score || (b.f.uses || 0) - (a.f.uses || 0));
}
function essai(ix, q, texte) {
  const R = [], dits = ecrits(texte);
  for (const { f, nom, marque, ecrits: E } of ix.F) {
    let s = 0, tete = false;
    q.forEach((w, i) => {
      const n = Math.max(0, ...nom.map(x => (autreMot(dits.get(w), E.get(x)) ? 0 : proche(w, x))));
      if (i === 0 && n > 0) tete = true;
      s += Math.max(n, ...marque.map(x => proche(w, x)));
    });
    const couv = s / q.length;
    if (couv < 0.34) continue;
    const prec = nom.length ? nom.filter(x => q.some(w => proche(w, x))).length / nom.length : 0;
    R.push({ f, couv, tete, score: 0.75 * couv + 0.25 * prec + Math.min(0.2, 0.04 * Math.log2(1 + (f.uses || 0))) });
  }
  return R;
}

const rond = v => Math.round(v * 10) / 10;
const portionDe = (f, noms) => { for (const n of noms) { const s = (f.servings || []).find(x => plier(x.name).split(' ')[0] === n); if (s) return s; } return null; };

/** Quantité dite → {unite, qte, doute} pour cet aliment (unite '' = g ou ml). */
function quantite(f, q) {
  const l = f.last, S = f.servings || [], u = f.unit === 'ml' ? 'ml' : 'g';
  if (!q) {
    const doute = l ? 'quantité non dite : ta dernière' : 'quantité non dite';
    if (l && l.serving_name && S.some(s => s.name === l.serving_name)) return { unite: l.serving_name, qte: l.serving_qty ?? 1, doute };
    if (l && l.amount) return { unite: '', qte: l.amount, doute };
    return S.length ? { unite: S[0].name, qte: 1, doute } : { unite: '', qte: 100, doute };
  }
  if (q.mesure) return { unite: '', qte: rond(q.n * q.mesure[1]) };
  if (q.portion) {
    const [noms, poids] = q.portion, s = portionDe(f, noms);
    if (s) return { unite: s.name, qte: q.n };
    if (poids) return { unite: '', qte: rond(q.n * poids), doute: `poids estimé : ${poids} ${u} par ${q.mot}` };
  }
  const p = S.find(s => PIECES.test(plier(s.name)));
  const incertain = q.portion ? 'portion à vérifier' : null;
  if (p) return { unite: p.name, qte: q.n, doute: q.n > 12 ? 'quantité à vérifier' : incertain };
  if (!q.portion && q.n >= 15) return { unite: '', qte: q.n, doute: `${u === 'g' ? 'grammes supposés' : 'ml supposés'} : unité non dite` };
  if (S.length) return { unite: S[0].name, qte: q.n, doute: S.length === 1 && (q.n <= 1 || !VAGUES.test(plier(S[0].name))) ? incertain : 'portion à vérifier' };
  if (l && l.amount && q.n === 1) return { unite: '', qte: l.amount, doute: 'quantité non dite : ta dernière' };
  return { unite: '', qte: rond(q.n * 100), doute: `poids inconnu : 100 ${u} par défaut` };
}

// ---------- quantités dans un segment ----------
/** Quantité à l'indice i : {i, fin, n, mesure | portion + mot, colle (« une barre protéinée » : pas de « de »)}. */
function lireQuantite(M, i, ix) {
  const t = M[i];
  if (t.n == null && i === 0) return portionSeule(M, ix);
  if (t.n == null || t.n <= 0) return null;
  if (i > 0 && M[i - 1].n == null && ix.suites.has(`${singulier(M[i - 1].p)} ${t.p}`)) return null;
  let j = i + 1;
  const m = M[j] && M[j].n == null ? MESURES.get(singulier(M[j].p)) : null;
  if (m) return { i, fin: j + 1, n: t.n, mesure: m, art: t.art, recolle: t.recolle && t.o };
  while (M[j] && ADJ.has(M[j].p)) j++;
  for (const k of [3, 1]) {
    if (M.length < j + k) continue;
    const w = M.slice(j, j + k), portion = PORTIONS.get([singulier(w[0].p), ...w.slice(1).map(x => x.p)].join(' '));
    if (!portion) continue;
    const suite = M[j + k];
    return { i, fin: j + k, n: t.n, portion, mot: w.map(x => x.o).join(' '), colle: !!(suite && suite.n == null && !DE.has(suite.p)), art: t.art };
  }
  return { i, fin: i + 1, n: t.n, art: t.art };
}
/** « tasse de lait », « tranche de jambon » en tête de morceau, sans nombre : une portion (D91). */
function portionSeule(M) {
  for (const k of [3, 1]) {
    if (M.length < k + 2) continue;
    const w = M.slice(0, k), portion = w.every(x => x.n == null && !x.stop) ? PORTIONS.get([singulier(w[0].p), ...w.slice(1).map(x => x.p)].join(' ')) : null;
    if (portion && DE.has(M[k].p)) return { i: 0, fin: k, n: 1, portion, mot: w.map(x => x.o).join(' '), colle: false, art: false, seule: true };
  }
  return null;
}
function nettoyer(M) {
  let a = 0, b = M.length;
  const jetable = t => t.n == null && !t.pct && (PAROLES.has(t.p) || ARTICLES.has(t.p) || SEPARE.has(t.p) || ENROBAGE.has(t.p) || t.heure != null);
  while (a < b && jetable(M[a])) a++;
  while (b > a && jetable(M[b - 1])) b--;
  return M.slice(a, b);
}
const ecrire = M => M.map(t => t.o).join(' ').replace(/(^| )([dljcmn]|qu) (?=[aeiouyhàâéèêëîïôœù])/gi, '$1$2’');

/** Un segment → [{mots, q, avec (mots avec celui de la portion)}] : « 150 g de riz 2 œufs » (quantité devant) ou
 * « riz 150 g skyr 200 g » (derrière). */
function decouper(M0, ix) {
  const M = nettoyer(M0), Q = [];
  if (!M.length) return [];
  for (let i = 0; i < M.length; i++) { const q = lireQuantite(M, i, ix); if (q) { Q.push(q); i = q.fin - 1; } }
  if (!Q.length) return [{ mots: M, q: null }];
  const R = [], morceau = (a, b) => nettoyer(M.slice(a, b));
  if (Q[0].i > 0) {
    let d = 0;
    for (const q of Q) { const mots = morceau(d, q.i);
      if (!mots.length) return [...R, ...decouper(M.slice(q.i), ix)];  // « riz 150 g 2 œufs » : la suite a sa quantité devant
      R.push({ mots, q }); d = q.fin;
    }
    const reste = morceau(d, M.length); if (reste.length) R.push({ mots: reste, q: null });
    return R;
  }
  const fin = k => (Q[k] ? Q[k].i : M.length);
  for (let k = 0; k < Q.length; k++) {
    let q = Q[k];
    const mots = morceau(q.fin, fin(k + 1)), avec = q.portion ? morceau(q.i + 1, fin(k + 1)) : null, s = Q[k + 1];
    if (!mots.length && !avec) { if (!s && !q.art) R.push({ mots: [], q, seul: ecrire(M.slice(q.i, q.fin)) }); continue; }
    const colle = q.colle;
    // « 2 steaks de 125 g », « un skyr de 200 g » : nombre × poids
    if (s && s.mesure && !q.mesure && !morceau(s.fin, fin(k + 2)).length) { q = { n: q.n * s.n, mesure: s.mesure }; k++; }
    R.push({ mots, q, avec, colle });
  }
  return R;
}

// Plat composé dit à l'oral (D91) : « tartine de chèvre » = pain + chèvre, « sandwich au thon » = pain + thon. Le pain
// est celui qu'il mange d'habitude (le plus utilisé de sa liste), poids usuel par tartine, toast ou sandwich.
const COMPOSES = new Map(Object.entries({ tartine: [['slice', 'piece'], 40], toast: [['slice', 'piece'], 30], sandwich: [['__'], 80] }));
const PAIN = /^(pain|baguette|toast|tartine|biscotte|brioche)/;
const painHabituel = ix => ix.F.filter(x => PAIN.test(x.nom[0] || '')).sort((a, b) => (b.f.uses || 0) - (a.f.uses || 0))[0] || null;

const EAU = /^eau( (plate|gazeuse|minerale|petillante|du robinet|robinet))?$/;
const VOLUME_EAU = new Map(Object.entries({ verre: 250, bouteille: 500, gourde: 500, tasse: 200, canette: 330, bol: 300 }));

/** Texte dicté → lignes à relire. `defaut` : {date, meal} de l'écran (repas par défaut sans repère), et
 * `aujourdhui` : « hier » se compte depuis aujourd'hui, pas depuis le jour affiché ; `decaler(date, n)`
 * rend la date décalée de n jours. Une ligne = {texte, date, meal, food, unite, qte, doutes, candidats} (food null =
 * aliment inconnu, à choisir ou à saisir), ou {texte, date, meal, eau: true, ml, doutes}. */
export function analyser(texte, foods, defaut, decaler) {
  const ix = index(foods);
  const cle = M => motsDe(ecrire(M)).sort().join(' '), noms = new Set(ix.F.map(x => x.nom.slice().sort().join(' ')));
  // « jambon et fromage » reste entier si un aliment de la liste porte exactement ce nom
  const joindre = (cur, L, i) => {
    const debut = nettoyer(cur.filter(x => x.n == null)), suite = [];
    if (!debut.length || !['et', 'avec'].includes(L[i].p)) return false;
    for (let k = i + 1; L[k] && !L[k].stop && !SEPARE.has(L[k].p) && L[k].n == null; k++) { suite.push(L[k]); if (!VIDES.has(L[k].p) && noms.has(cle([...debut, ...suite]))) return true; }
    return false;
  };
  const lignes = [];
  for (const s of segments(lexer(texte), joindre)) {
    const base = { date: s.jour != null ? decaler(defaut.aujourdhui || defaut.date, s.jour) : defaut.date, meal: s.meal || defaut.meal };
    for (const x of decouper(s.mots, ix)) {
      let dit = ecrire(x.mots), q = x.q;
      // quantité seule : « 150 g » reste à choisir ; un nombre sans rien (« trois ») n'est pas compris
      if (x.seul) { lignes.push({ ...base, texte: x.seul, food: null, unite: '', qte: null, ...(q.mesure || q.portion ? { doutes: ['aliment non compris'], candidats: [] } : { incompris: true, doutes: [] }) }); continue; }
      if (EAU.test(plier(dit))) {
        const ml = !q ? 250 : q.mesure ? q.n * q.mesure[1] : q.n * ((q.mot && VOLUME_EAU.get(singulier(plier(q.mot)))) || 250);
        lignes.push({ ...base, texte: dit, eau: true, ml: Math.round(ml), doutes: q && q.mesure ? [] : ['volume estimé'] });
        continue;
      }
      const comp = x.q && x.q.mot ? COMPOSES.get(singulier(plier(x.q.mot))) : null;
      let plat = null;  // aliment de sa liste qui porte le nom du plat composé
      if (comp && x.avec && motsDits(dit)[0].length) {
        const E = trouver(ix, ecrire(x.avec)).filter(r => r.couv >= 0.95 && /tartine|toast|sandwich/.test(plier(r.f.name)));
        if (E.length) { plat = E; dit = ecrire(x.avec); q = { n: q.n }; x.avec = null; }
        else if (!PAIN.test(motsDits(dit)[0][0] || '')) {  // « tartine chèvre miel » de sa liste : un seul aliment
          const p = painHabituel(ix), qp = { n: x.q.n, portion: comp, mot: x.q.mot };
          if (p) { const v = quantite(p.f, qp); lignes.push({ ...base, texte: 'pain', candidats: [p.f.id], food: p.f.id, unite: v.unite, qte: v.qte, doutes: v.doute ? [v.doute] : [], dite: true }); }
          else lignes.push({ ...base, texte: 'pain', candidats: [], food: null, unite: '', qte: rond(x.q.n * comp[1]), doutes: ['pas dans ta liste'] });
          q = null; x.avec = null;
        }
      }
      let T = plat || trouver(ix, dit);
      if (x.avec) {  // « une barre protéinée » : le mot de la portion fait partie du nom de l'aliment
        const dit2 = ecrire(x.avec), T2 = trouver(ix, dit2);
        if (!dit || (T2.length && (!T.length || (T2[0].couv >= T[0].couv && T2[0].score > T[0].score))) || (!T.length && x.colle)) { T = T2; dit = dit2; if (!q.mesure) q = { n: q.n }; }
      }
      if (!motsDits(dit)[0].length) continue;  // « au restaurant », « en plat » : enrobage seul
      const b = T[0];
      const sur = b && ((b.tete && b.couv >= 0.5) || b.couv >= 0.75);
      const ligne = { ...base, texte: dit, candidats: T.slice(0, 5).map(y => y.f.id) };
      if (!sur) {
        // ni aliment proche ni quantité : sans doute de la conversation, rangé à part (« Pas compris »), jamais une ligne
        const i0 = x.mots.length ? s.mots.indexOf(x.mots[0]) : -1, avant = i0 > 0 ? s.mots[i0 - 1] : null;
        const article = !!avant && (avant.n != null || DE.has(avant.p) || ['la', 'le', 'les', 'l', 'un', 'une'].includes(avant.p));
        if (!q && !T.length && !article) { lignes.push({ ...ligne, food: null, unite: '', qte: null, incompris: true, doutes: [] }); continue; }
        lignes.push({ ...ligne, food: null, unite: '', qte: q && q.mesure ? rond(q.n * q.mesure[1]) : null, doutes: ['pas dans ta liste'] }); continue;
      }
      const v = quantite(b.f, q), doutes = [];
      if (b.couv < 0.95) doutes.push('aliment à vérifier');
      else if (T[1] && T[1].couv >= b.couv && b.score - T[1].score < 0.06) doutes.push(`ou « ${T[1].f.name} » ?`);
      if (v.doute) doutes.push(v.doute);
      if (q && q.recolle) doutes.push(`« ${q.recolle} » lu ${q.n}`);
      lignes.push({ ...ligne, food: b.f.id, unite: v.unite, qte: v.qte, doutes, dite: !!q });
    }
  }
  // « du poulet avec du riz… environ 150 g de riz » : un même aliment cité deux fois dans un repas, une fois sans
  // quantité, une fois avec : une seule ligne, celle dont la quantité est dite
  const vu = k => lignes.some(y => y.dite && y.food != null && `${y.date}|${y.meal}|${y.food}` === k);
  return lignes.filter(x => !(x.food != null && !x.dite && vu(`${x.date}|${x.meal}|${x.food}`)));
}

/** Quantité donnée par l'IA (D91) pour l'aliment `f` → {unite, qte, doute}, avec les mêmes règles que la dictée locale.
 * `n` : nombre ou null (non dit) ; `u` : 'g', 'ml', nom d'une portion de l'aliment, ou mot dit (« tasse », « tranche »). */
export function quantiteDite(f, n, u) {
  if (n == null) return quantite(f, null);
  const w = singulier(plier(String(u || '')).trim()), s = (f.servings || []).find(x => plier(x.name) === plier(String(u || '')));
  if (w === 'g' || w === 'ml') return { unite: '', qte: rond(n), doute: (w === 'ml') !== (f.unit === 'ml') ? 'unité à vérifier' : undefined };
  if (s) return { unite: s.name, qte: n };
  if (MESURES.has(w)) return quantite(f, { n, mesure: MESURES.get(w) });
  const k = [...PORTIONS.keys()].find(p => p === w || p.split(' ')[0] === w.split(' ')[0]);
  if (k) return quantite(f, { n, portion: PORTIONS.get(k), mot: String(u) });
  return quantite(f, { n });
}
/** « eau », « eau gazeuse » : l'eau du jour, pas un aliment. Volume en ml d'après la quantité dite. */
export const estEau = t => EAU.test(plier(String(t || '')).trim());
export function volumeEau(n, u) {
  const w = singulier(plier(String(u || '')).trim());
  if (n == null) return 250;
  if (MESURES.has(w)) return Math.round(n * MESURES.get(w)[1]);
  return Math.round(n * (VOLUME_EAU.get(w) || 250));
}

/** Repas par défaut selon l'heure (aucun repas cité) : `h` en heures, minutes comprises (11 h 45 = 11.75). Choix de
 * Maxime (D89) : petit-déjeuner jusqu'à 11 h 45, déjeuner jusqu'à 16 h, en-cas jusqu'à 18 h, dîner ensuite. */
export const repasDeLHeure = h => (h < 11.75 ? 'breakfast' : h < 16 ? 'lunch' : h < 18 ? 'snack' : 'dinner');
export const heureDe = d => d.getHours() + d.getMinutes() / 60;
