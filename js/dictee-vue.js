// Fenêtre « Repas dictés » (D87, refaite en D89) : une seule vue, la liste des aliments rangés par repas, modifiable
// sur place (aliment, quantité, unité, repas), comme les séries d'une séance de muscu. Chaque dictée ajoute ses
// aliments à la liste ; rien n'est enregistré avant « Enregistrer ». Fonctions pures, testées dans
// tests/dictee-vue.test.mjs ; les clics sont dans app.js.
// d : {date, meal (repas par défaut), texte (tout ce qui a été dit), lignes: [ligne], incompris: [{t, s, date, meal, eau?}],
//      session: {id, cible ('jour' | repas), date, texte, retires: [{c, f, food}] (clés des lignes retirées), vus: [texte]} | null, n (compteur de repères)}
// ligne : champs de la fenêtre de saisie d'alim.js (date, meal, food, unite, qte, rapide, nom, kcal) plus k (repère),
// texte (ce qui a été dit), cle (morceau et quantité dits), s (dictée qui l'a produite), touche (modifiée à la main).
import { esc, addD } from './plan.js';
import { REPAS_LIB, aliment, apercuSaisie, rapideValide, kc, lireNombre, payloadSaisie, portionLib, titreJour, blocYazio, choixAliment } from './alim.js';
import { analyser } from './dictee.js';
import { plier, champ } from './recherche.js';
import { disponible, ajouter, sansFin } from './voix.js';

export const ORDRE = ['breakfast', 'lunch', 'snack', 'dinner'];
const ICONE = '<svg viewBox="0 0 24 24" aria-hidden="true" class="dt-ico"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';
export const boutonDicter = enCours => `<button type="button" class="btn btn-secondaire btn-large dt-ouvrir" data-act="al-dicter" aria-haspopup="dialog">${ICONE}${enCours ? 'Reprendre la dictée en cours' : 'Dicter un repas'}</button>`;
const nb = v => (v == null ? '' : String(v).replace('.', ','));
const leRepas = m => (m === 'snack' ? 'l’en-cas' : `le ${REPAS_LIB[m].toLowerCase()}`);

// ---------- état ----------
export const nouvelleDictee = (date, meal) => ({ date, meal, texte: '', lignes: [], incompris: [], session: null, n: 0 });
const repere = d => `l${++d.n}`;
const cle = x => `${x.date}|${x.meal}|${plier(x.texte || '')}|${x.unite || ''}|${x.qte ?? ''}`;
export const cleDe = x => x.cle || cle(x);

const faible = x => plier(x.texte || '');
const marque = x => ({ c: cleDe(x), f: faible(x), food: x.food ?? null });  // ligne retirée : ses trois clés
const lireMarque = r => (typeof r === 'string' ? { c: r, f: null, food: null } : r);
/** Lignes relues : une ligne déjà là garde son objet (recherche en cours, corrections) ; corrigée à la main, elle reste
 * telle quelle ; retirée, elle ne revient pas. Reconnue au morceau dit et à sa quantité, sinon au morceau seul (la suite
 * du texte a changé son repas ou sa quantité), sinon à l'aliment trouvé, sinon à un morceau provisoire que la version
 * définitive complète (« 150 g de ri » → « 150 g de riz »). */
const PASSES = [
  [(x, y) => x.cle === cleDe(y), (x, r) => x.cle === r.c],
  [(x, y) => !!faible(x) && faible(x) === faible(y), (x, r) => !!faible(x) && faible(x) === r.f],
  [(x, y) => x.food != null && x.food === y.food, (x, r) => x.food != null && x.food === r.food],
  [(x, y) => faible(y).length >= 2 && faible(x).startsWith(faible(y)), (x, r) => !!r.f && r.f.length >= 2 && faible(x).startsWith(r.f)],
];
export function reprendre(nouv, avant, retires) {
  const reste = [...(avant || [])], ret = (retires || []).map(lireMarque), R = nouv.map(() => undefined);
  for (const [avecLigne, avecRetrait] of PASSES) {
    nouv.forEach((x, i) => {
      if (R[i] !== undefined) return;
      const j = ret.findIndex(r => avecRetrait(x, r)); if (j >= 0) { ret.splice(j, 1); R[i] = null; return; }
      const k = reste.findIndex(y => avecLigne(x, y)); if (k < 0) return;
      const [y] = reste.splice(k, 1);
      if (!y.touche) { for (const c of Object.keys(y)) if (!['k', 's', 'q', 'yz'].includes(c)) delete y[c]; Object.assign(y, x); }
      y.cle = x.cle; R[i] = y;
    });
  }
  return nouv.map((x, i) => (R[i] === undefined ? x : R[i])).filter(Boolean);
}

/** Dictée gardée par une version précédente (texte, puis liste à relire) : remise au format d'une seule liste. */
export function migrer(N, d, T) {
  if (!d || !d.date) return null;
  if (Array.isArray(d.incompris) && Array.isArray(d.lignes)) return { ...d, n: d.n || 0, session: d.session || null };
  const n = { ...nouvelleDictee(d.date, d.meal || 'lunch'), texte: d.texte || '' };
  const L = Array.isArray(d.lignes) ? d.lignes : Array.isArray(d.avant) ? d.avant : null;
  if (L) n.lignes = L.filter(x => !x.eau).map(x => ({ ...x, k: repere(n), qte: x.qte == null ? '' : String(x.qte), touche: true }));
  else if (n.texte.trim()) { const t = n.texte; n.texte = ''; ecrit(N, n, t, 'jour', T); n.session = null; }
  return n;
}

export function debut(d, cible, date = d.date) { d.session = { id: `s${++d.n}`, cible, date, texte: '', retires: [], vus: [] }; return d.session; }

/** Morceau dit (ou écrit) pour la dictée `s` : ajouté à son texte, puis tout ce texte est relu (un repère de repas dit
 * au début vaut pour la suite). `provisoire` : fin de texte gardée sans confirmation, que ce morceau remplace. */
export function entendu(N, d, s, t, T, provisoire = '') {
  if (!s) return;
  s.texte = ajouter(sansFin(s.texte, provisoire), t);
  d.texte = ajouter(sansFin(d.texte, provisoire), t);
  relire(N, d, s, T);
}
export function ecrit(N, d, t, cible, T) { entendu(N, d, debut(d, cible), t, T); }
/** Dictée avec IA (D91) : un enregistrement = une dictée. `lignes` : celles de l'IA (format d'analyser), ou null pour
 * l'analyse locale du texte (IA en panne). */
export function entenduIA(N, d, s, t, lignes, T) {
  if (!s) return;
  s.texte = ajouter(s.texte, t); d.texte = ajouter(d.texte, t);
  if (Array.isArray(lignes)) s.ia = lignes; else delete s.ia;
  relire(N, d, s, T);
}

function relire(N, d, s, T) {
  const repas = s.cible === 'jour' ? null : s.cible, vus = [...s.vus], nouv = [], inc = [];
  let eau = false;
  const source = Array.isArray(s.ia) ? s.ia : analyser(s.texte, N.foods || [], { date: s.date, meal: repas || d.meal, aujourdhui: T }, addD);
  for (const x of source) {
    const y = repas ? { ...x, meal: repas, date: s.date } : x;  // micro d'un repas : tout va dans ce repas
    if (y.eau) { eau = true; continue; }
    if (y.incompris) {
      const j = vus.indexOf(y.texte);
      if (j >= 0) vus.splice(j, 1); else inc.push({ t: y.texte, s: s.id, date: y.date, meal: y.meal });
      continue;
    }
    const { doutes, candidats, incompris, dite, ...l } = y;
    nouv.push({ ...l, cle: cle(y), qte: nb(y.qte) });
  }
  if (eau) inc.push({ t: 'eau', s: s.id, eau: true });
  const avant = d.lignes.filter(x => x.s === s.id);
  const R = reprendre(nouv, avant, s.retires).map(x => (x.k ? x : { ...x, k: repere(d), s: s.id }));
  const gardees = new Set(R.map(x => x.k));
  const corrigees = avant.filter(x => x.touche && !gardees.has(x.k));  // modifiée à la main : jamais perdue à la relecture
  d.lignes = [...d.lignes.filter(x => x.s !== s.id), ...corrigees, ...R];
  d.incompris = [...d.incompris.filter(x => x.s !== s.id), ...inc];
}

// ---------- modifications d'une ligne ----------
export const ligneDe = (d, k) => d.lignes.find(x => x.k === k) || null;
const touche = x => { x.touche = true; delete x.q; delete x.yz; return x; };

/** Retire une ligne ; rend la fonction qui la remet à sa place. */
export function retirer(d, k) {
  const i = d.lignes.findIndex(x => x.k === k); if (i < 0) return null;
  const [x] = d.lignes.splice(i, 1), s = d.session && x.s === d.session.id ? d.session : null, m = marque(x);
  if (s) s.retires.push(m);  // la relecture de cette dictée ne la remet pas
  return () => {
    if (d.lignes.some(y => y.k === x.k)) return;
    d.lignes.splice(Math.min(i, d.lignes.length), 0, x);
    if (s) { const j = s.retires.indexOf(m); if (j >= 0) s.retires.splice(j, 1); }
  };
}
export function deplacer(d, k, meal) { const x = ligneDe(d, k); if (x && REPAS_LIB[meal]) touche(x).meal = meal; return x; }
export function ajouterLigne(d, meal, date = d.date, texte = '') {
  const x = { k: repere(d), date, meal: REPAS_LIB[meal] ? meal : d.meal, food: null, unite: '', qte: '', texte, touche: true };
  d.lignes.push(x); return x;
}
/** « Pas compris : … ajouter » : le morceau devient une ligne à choisir. */
export function depuisIncompris(d, i) {
  const y = d.incompris[i]; if (!y || y.eau) return null;
  d.incompris.splice(i, 1);
  if (d.session && y.s === d.session.id) d.session.vus.push(y.t);
  return ajouterLigne(d, y.meal || d.meal, y.date || d.date, y.t);
}
/** Aliment choisi : la quantité dite reste (« 200 g de … », « 2 tranches » si l'aliment a cette portion), sinon la
 * dernière quantité utilisée, une portion ou 100. */
export function choisir(N, x, id) {
  const f = aliment(N, id); if (!f) return x;
  const q = lireNombre(x.qte), garde = !x.rapide && q != null && q > 0 && (!x.unite || (f.servings || []).some(s => s.name === x.unite));
  const b = choixAliment(N, { date: x.date, meal: x.meal }, f.id);
  Object.assign(x, { food: f.id, rapide: false, unite: garde ? x.unite || '' : b.unite, qte: garde ? x.qte : b.qte });
  delete x.nom; delete x.kcal;
  return touche(x);
}
export function rapide(x, nom) {
  Object.assign(x, { rapide: true, food: null, unite: '', qte: '', nom: String(nom || '').trim(), kcal: x.kcal || '' });
  return touche(x);
}
/** Cran suivant du « − / + » : 5 g (ou ml) jusqu'à 30, puis 10 ; une demi-portion. Jamais sous un cran. */
export function pas(x, sens) {
  const q = lireNombre(x.qte) ?? 0, p = x.unite ? 0.5 : (sens > 0 ? q < 30 : q <= 30) ? 5 : 10;
  const k = q / p + 1e-9 * sens, v = Math.max(sens < 0 ? p : 0, (sens > 0 ? Math.floor(k) + 1 : Math.ceil(k) - 1) * p);
  return nb(Math.round(v * 10) / 10);
}
/** Bascule g ↔ portion : même poids, arrondi à la demi-portion. */
export function unite(N, x, u) {
  const f = aliment(N, x.food), s = u ? (f && f.servings || []).find(y => y.name === u) : null;
  if (!f || (u && !s)) return x;
  const a = apercuSaisie(N, x);
  x.qte = u ? nb(a && s.amount > 0 ? Math.max(0.5, Math.round(a.amount / s.amount * 2) / 2) : 1) : nb(a ? Math.round(a.amount) : 100);
  x.unite = u || '';
  return touche(x);
}

// ---------- valeurs et enregistrement ----------
export const ligneValide = (N, x) => (x.rapide ? rapideValide(x) : x.food != null && !!apercuSaisie(N, x));
export function kcalLigne(N, x) {
  if (x.rapide) return rapideValide(x) ? lireNombre(x.kcal) : null;
  const a = x.food != null ? apercuSaisie(N, x) : null; return a ? a.kcal : null;
}
export const aCompleter = (N, L) => L.filter(x => !ligneValide(N, x)).length;
export const total = (N, L) => L.reduce((s, x) => s + (kcalLigne(N, x) || 0), 0);
/** Saisies à enregistrer : [{type, payload}], lignes valides seulement. */
export const saisies = (N, L, uid) => L.filter(x => ligneValide(N, x)).map(x => ({ type: 'meal_item', payload: payloadSaisie(N, x, uid()) }));

// ---------- rendu ----------
export const ecouteTxt = d => (d.session && d.session.cible !== 'jour' ? `Je t’écoute pour ${leRepas(d.session.cible)}…` : 'Je t’écoute…');
/** Ligne d'écoute : texte entendu, ou durée de l'enregistrement (IA), ou étape en cours (transcription, analyse). */
export function ligneEcoute(d) {
  if (d.ecoute) return d.temps != null ? `${ecouteTxt(d)} ${d.temps} · touche le micro ou × pour finir` : d.partiel || ecouteTxt(d);
  return d.travail || '';
}
const STOP = '<button type="button" class="dt-stop" data-act="al-dt-stop" aria-label="Arrêter le micro">×</button>';
export function equivalent(N, x) {
  const f = aliment(N, x.food), a = x.unite ? apercuSaisie(N, x) : null;
  return a ? `= ${nb(Math.round(a.amount * 10) / 10)} ${f.unit === 'ml' ? 'ml' : 'g'}` : '';
}
const kcTxt = k => (k != null ? `${kc(k)} kcal` : '');
const idRepas = (date, m) => `dr-${date}-${m}`;

function ligne(N, d, x, yazio) {
  const f = x.food != null ? aliment(N, x.food) : null, K = esc(x.k), ouvert = d.ouverte === x.k, menu = d.menu === x.k;
  const nom = f ? f.name : x.rapide ? x.nom : x.texte ? `Choisir « ${x.texte} »` : 'Choisir un aliment';
  let h = `<div class="dl${ligneValide(N, x) ? '' : ' dl-ko'}" data-k="${K}"><div class="dl1">` +
    `<button type="button" class="dl-nom${f || x.rapide ? '' : ' vide'}" data-act="al-dt-nom" data-k="${K}" aria-expanded="${ouvert}"><span>${esc(nom)}</span><i aria-hidden="true">▾</i></button>` +
    `<span class="dl-kc" id="dk-${K}">${kcTxt(kcalLigne(N, x))}</span>` +
    `<button type="button" class="dl-menu" data-act="al-dt-menu" data-k="${K}" aria-haspopup="menu" aria-expanded="${menu}" aria-label="Déplacer ou retirer : ${esc(nom)}">⋯</button></div>`;
  if (f) {
    const u = f.unit === 'ml' ? 'ml' : 'g', S = f.servings || [], vus = S.slice(0, 3);
    if (x.unite && !vus.some(s => s.name === x.unite)) vus.push(...S.filter(s => s.name === x.unite));
    const us = [['', u], ...vus.map(s => [s.name, portionLib(s.name)])], on = v => v === (x.unite || '');
    h += `<div class="dl2"><button type="button" class="dl-pm" data-act="al-dt-pm" data-k="${K}" data-d="-1" aria-label="Moins">−</button>` +
      `<input class="dl-q" type="text" inputmode="decimal" autocomplete="off" data-dtq="${K}" value="${esc(x.qte ?? '')}" aria-label="Quantité de ${esc(f.name)}${x.unite ? ` en ${esc(portionLib(x.unite))}` : ` en ${u}`}">` +
      `<button type="button" class="dl-pm plus" data-act="al-dt-pm" data-k="${K}" data-d="1" aria-label="Plus">+</button>` +
      (us.length > 1 ? `<span class="seg dl-un" role="group" aria-label="Unité">${us.map(([v, l]) => `<button type="button" data-act="al-dt-un" data-k="${K}" data-u="${esc(v)}" class="${on(v) ? 'on' : ''}" aria-pressed="${on(v)}">${esc(l)}</button>`).join('')}</span>` : `<span class="dl-eq">${u}</span>`) +
      `<span class="dl-eq" id="de-${K}">${equivalent(N, x)}</span></div>`;
  } else if (x.rapide) {
    h += `<div class="dl2"><label class="dl-lib" for="dri-${K}">Énergie (kcal)</label><input class="dl-q" id="dri-${K}" type="text" inputmode="decimal" autocomplete="off" data-dtk="${K}" value="${esc(x.kcal ?? '')}"></div>`;
  }
  if (ouvert) {
    h += `<div class="dl-cherche">${champ('dt-q', { etiquette: 'Rechercher un aliment', placeholder: 'riz, skyr, banane…', valeur: x.q ?? '', ouvert: true })}` +
      `<div class="act col al-yz-bloc">${blocYazio(x, yazio, 'al-dt', ` data-k="${K}"`)}</div></div>`;
  }
  if (menu) {
    h += `<div class="dl-pop" role="menu" aria-label="${esc(nom)}"><p class="dl-pt">Déplacer vers</p>` +
      ORDRE.filter(m => m !== x.meal).map(m => `<button type="button" role="menuitem" data-act="al-dt-dep" data-k="${K}" data-m="${m}">${REPAS_LIB[m]}</button>`).join('') +
      `<button type="button" role="menuitem" class="r" data-act="al-dt-x" data-k="${K}">Retirer</button></div>`;
  }
  return h + '</div>';
}

function boite(N, d, date, m, L, o) {
  const ec = !!(d.ecoute && d.session && d.session.cible === m && d.session.date === date), lib = REPAS_LIB[m];
  const quand = date !== d.date ? ` · ${titreJour(date, o.T)}` : '';
  return `<section class="dt-rep"><h4 class="dt-rh"><span>${lib}${esc(quand)}</span><small id="${idRepas(date, m)}">${L.length ? kcTxt(total(N, L)) : ''}</small></h4>` +
    L.map(x => ligne(N, d, x, o.yazio)).join('') +
    `<div class="dt-fant"><button type="button" class="dt-aj" data-act="al-dt-aj" data-m="${m}" data-date="${date}"><span class="dt-plus" aria-hidden="true">+</span>Ajouter un aliment</button>` +
    (o.voix ? `<button type="button" class="dt-mic${ec ? ' on' : ''}" data-act="al-dt-micro" data-m="${m}" data-date="${date}" aria-pressed="${ec}" aria-label="${ec ? 'Arrêter le micro' : `Dicter ${leRepas(m)}${esc(quand)}`}">${ICONE}</button>${ec ? STOP : ''}` : '') +
    '</div></section>';
}

/** Pied : ce qui reste à choisir, total et enregistrement (mis à jour seul pendant la frappe d'une quantité). */
export function pied(N, d) {
  const L = d.lignes, n = L.length, ko = aCompleter(N, L);
  return `<div class="dt-total"><span${ko ? ' class="dt-reste" role="status"' : ''}>${ko ? `${ko} aliment${ko > 1 ? 's' : ''} à choisir ou à compléter` : 'Total de la dictée'}</span><b>${kc(total(N, L))} kcal</b></div>` +
    `<button type="button" class="btn btn-principal btn-large" data-act="al-dt-ok"${ko || !n ? ' disabled' : ''}>${n ? `Enregistrer ${n} aliment${n > 1 ? 's' : ''}` : 'Enregistrer'}</button>`;
}
/** Totaux affichés (jour, repas, pied) : [id, html]. */
export function totaux(N, d) {
  const R = [['dt-tot', kcTxt(total(N, d.lignes))], ['dt-pied', pied(N, d)]];
  for (const date of new Set([d.date, ...d.lignes.map(x => x.date)])) for (const m of ORDRE) {
    const G = d.lignes.filter(x => x.date === date && x.meal === m); R.push([idRepas(date, m), G.length ? kcTxt(total(N, G)) : '']);
  }
  return R;
}

/** o : {T, voix (micro disponible), yazio ('ok' | 'hors' | 'absent')}. Champs d'affichage de d : ecoute, partiel,
 * erreur, ouverte (repère de la ligne dont la recherche est ouverte), menu, ecrit (texte tapé sans micro). */
export function fenDictee(N, d, T, { voix = disponible(), yazio = 'absent' } = {}) {
  const o = { T, voix, yazio }, L = d.lignes, jour = !!(d.ecoute && d.session && d.session.cible === 'jour');
  let h = '<h3 id="fen-titre">Repas dictés</h3>' +
    `<div class="dt-jour"><b>${esc(titreJour(d.date, T))}</b><span class="dt-tot" id="dt-tot">${kcTxt(total(N, L))}</span>` +
    (voix ? `<button type="button" class="dt-mic grand${jour ? ' on' : ''}" data-act="al-dt-micro" data-m="" data-date="${d.date}" aria-pressed="${jour}" aria-label="${jour ? 'Arrêter le micro' : 'Dicter la journée'}">${ICONE}</button>${jour ? STOP : ''}` : '') + '</div>';
  if (voix) h += `<p class="dt-partiel${d.travail && !d.ecoute ? ' dt-travail' : ''}" id="dt-partiel" role="status">${d.ecoute || d.travail ? esc(ligneEcoute(d)) : L.length ? '' : 'Touche un micro et dis ce que tu as mangé, en une ou plusieurs fois : en haut pour la journée, ou celui d’un repas. Retouche-le (ou ×) quand tu as fini.'}</p>`;
  else {
    h += `<div class="fm dt-ecrit"><label for="dt-txt">Écris ce que tu as mangé, en vrac</label><textarea id="dt-txt" class="dt-txt" rows="3" maxlength="4000" data-dt="ecrit" placeholder="ce midi 150 g de riz et deux œufs, ce soir des pâtes">${esc(d.ecrit || '')}</textarea>` +
      `<button type="button" class="btn btn-secondaire btn-large" data-act="al-dt-ecrit"${(d.ecrit || '').trim() ? '' : ' disabled'}>Ajouter à la liste</button></div>`;
  }
  if (d.info) h += `<p class="texte-doux dt-info" role="status">${esc(d.info)}</p>`;
  if (d.erreur) h += `<p class="alerte" role="alert">${esc(d.erreur)}</p>`;
  for (const date of [...new Set([d.date, ...L.map(x => x.date)])].sort()) for (const m of ORDRE) {
    const G = L.filter(x => x.date === date && x.meal === m);
    if (date === d.date || G.length) h += boite(N, d, date, m, G, o);
  }
  const inc = d.incompris.map((y, i) => ({ y, i })).filter(({ y }) => !y.eau);
  if (inc.length) h += `<p class="dt-inc">Pas compris : ${inc.map(({ y, i }) => `« ${esc(y.t)} » <button type="button" data-act="al-dt-inc" data-i="${i}">ajouter</button>`).join(', ')} · rien n’a été ajouté.</p>`;
  if (d.incompris.some(y => y.eau)) h += '<p class="dt-inc">L’eau entendue n’est pas ajoutée ici : note-la avec les verres de l’onglet Alimentation.</p>';
  if ((d.texte || '').trim()) h += `<details class="dt-texte"><summary>Voir le texte dicté</summary><p>${esc(d.texte)}</p></details>`;
  if (L.length || (d.texte || '').trim()) h += '<div class="act"><button type="button" class="btn btn-discret" data-act="al-dt-jeter">Tout effacer</button></div>';
  return h + `<div class="dt-pied" id="dt-pied">${pied(N, d)}</div>`;
}

// ---------- dictée avec IA (Réglages, D91) ----------
/** ia : {cle (une clé est enregistrée), res, ok, occupe} ; serveur : la dictée IA passe par le serveur (D94) */
export function sectionIA(ia, { serveur = false } = {}) {
  let h = '<section class="reglages-bloc"><h2 class="titre-section">Dictée avec IA</h2>';
  if (serveur) h += '<p class="texte-doux">La dictée avec IA passe par le serveur, avec sa clé Groq : rien à coller ici. Une clé collée ci-dessous ne sert que si le serveur n’en a pas.</p>';
  else h += '<p class="texte-doux">Avec ta clé Groq (gratuite), ta voix est enregistrée jusqu’à ce que tu retouches le micro, transcrite par Whisper, puis découpée en aliments par un modèle de langage. Sont envoyés à Groq : l’audio et le texte du repas, et la liste de tes aliments (noms et portions). La clé reste sur ce téléphone. Sans clé, la dictée du téléphone est utilisée.</p>';
  if (ia.cle) {
    h += '<p class="texte-doux">Clé Groq enregistrée sur ce téléphone.</p>' +
      `<button type="button" class="btn btn-secondaire btn-large" data-act="ia-tester"${ia.occupe ? ' disabled' : ''}>${ia.occupe ? 'Test…' : 'Tester la clé'}</button>` +
      '<button type="button" class="btn btn-discret" data-act="ia-retirer">Retirer la clé</button>';
  } else {
    h += '<label class="champ" for="ia-cle"><span>Clé Groq</span><input type="password" id="ia-cle" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="gsk_…"></label>' +
      `<button type="button" class="btn btn-principal btn-large" data-act="ia-tester"${ia.occupe ? ' disabled' : ''}>${ia.occupe ? 'Test…' : 'Tester et enregistrer'}</button>` +
      '<p class="texte-doux"><a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">Créer une clé gratuite</a> (compte Groq), puis colle-la ici.</p>';
  }
  return h + `<p class="res${ia.res ? (ia.ok ? ' res-ok' : ' res-ko') : ''}" id="ia-res" role="status">${esc(ia.res || '')}</p></section>`;
}

// ---------- Yazio (Réglages et onglet Alimentation) ----------
/** y : {natif, connecte, perdu, email, file, erreur, occupe} */
export function sectionYazio(y, essai = {}) {
  let h = '<section class="reglages-bloc"><h2 class="titre-section">Yazio</h2>';
  if (!y.natif) return h + '<p class="texte-doux">Les repas saisis ici partent dans Yazio par le PC, à sa prochaine synchro. L’envoi direct demande l’appli Android.</p></section>';
  if (y.connecte) {
    const n = y.file.length;
    h += `<p class="texte-doux">Connecté${y.email ? ` avec ${esc(y.email)}` : ''}. Chaque repas saisi ici part aussitôt dans Yazio, même PC éteint.</p>` +
      (n ? `<p class="${y.erreur ? 'alerte' : 'texte-doux'}" role="status">${n} aliment${n > 1 ? 's' : ''} pas encore envoyé${n > 1 ? 's' : ''}${y.erreur ? ` : ${esc(y.erreur)}` : ''}</p><button type="button" class="btn btn-secondaire btn-large" data-act="yz-envoyer"${y.occupe ? ' disabled' : ''}>${y.occupe ? 'Envoi…' : 'Envoyer maintenant'}</button>` : '<p class="texte-doux" role="status">Tout est envoyé.</p>') +
      '<button type="button" class="btn btn-discret" data-act="yz-sortir">Déconnecter Yazio de ce téléphone</button>';
    return h + '</section>';
  }
  return h + `<p class="texte-doux">${y.perdu ? 'Yazio demande de se reconnecter.' : 'Connecte ton compte une seule fois : tes repas partiront dans Yazio depuis ce téléphone, même PC éteint.'} Ton mot de passe n’est pas gardé.</p>` +
    `<label class="champ" for="yz-mail"><span>E-mail Yazio</span><input type="email" id="yz-mail" value="${esc(essai.email || y.email || '')}" autocapitalize="off" autocomplete="off" spellcheck="false"></label>` +
    '<label class="champ" for="yz-mdp"><span>Mot de passe Yazio</span><input type="password" id="yz-mdp" autocomplete="off"></label>' +
    '<button type="button" class="btn btn-principal btn-large" data-act="yz-entrer">Connecter Yazio</button><p class="res" id="yz-res" role="status"></p></section>';
}
/** Ligne sous le titre de l'onglet : seulement s'il y a quelque chose à savoir. */
export function etatYazio(y) {
  if (!y.natif) return '';
  if (y.perdu) return '<p class="m al-att" role="status">Yazio s’est déconnecté. <button type="button" class="btn btn-discret btn-petit" data-act="yz-ouvrir">Se reconnecter</button></p>';
  const n = y.connecte ? y.file.length : 0;
  return n && y.erreur ? `<p class="m al-att" role="status">${n} aliment${n > 1 ? 's' : ''} pas encore dans Yazio : ${esc(y.erreur)}.</p>` : '';
}
