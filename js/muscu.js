// Saisie muscu (D68) : brouillons gardés sur le téléphone, envoyés au PC par l'action `strength_session`.
// Fonctions pures (testées par tests/muscu.test.mjs) puis rendu HTML ; les clics sont gérés par app.js.
import { esc, jl, jour, lundi, ecart } from './plan.js';
import { etatBrouillon, LIB } from './etat.js';
import { pastille } from './ui.js';
import { rechercher, sansDoublon, plier, champ, mots, correspond } from './recherche.js';

const nb = v => (v == null || v === '' ? null : +v);
const kg = v => String(Math.round(v * 100) / 100).replace('.', ',');
/** Nombre tapé au clavier (« 102,5 » ou « 102.5 ») ; null si vide ou illisible. */
export function lireNombre(v) {
  const s = String(v ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!s || !/^\d*\.?\d*$/.test(s) || s === '.') return null;
  return +s;
}
/** Charge affichée dans le champ : « 102,5 » ; vide pour le poids du corps (0) ou une case vide. */
export const champKg = v => (v ? kg(v) : '');
/** Statut d'un brouillon en clair (états d'envoi de la charte) : jamais « enregistrée » tant que rien n'est parti. */
export function statutBrouillon(b, actions, opts) {
  const e = etatBrouillon(b, actions, opts);
  if (e === 'refuse') return 'Refusée : ' + b.erreur;
  return e ? LIB[e] : '';
}

/** Charge avant répétitions (D75) : « 60 kg × 10 · 4 séries », « 60 kg × 10, 8, 8 », « 60 kg × 10, 62,5 kg × 8 » ;
 * poids du corps : « 4 × 10 », « 10, 8 ». */
export function resume(sets) {
  const s = (sets || []).map(x => (Array.isArray(x) ? { reps: x[0], load_kg: x[1] } : x)).filter(x => x.reps != null || x.load_kg || x.duration_s);
  if (!s.length) return '';
  const r = x => (x.reps == null ? (x.duration_s ? `${Math.round(x.duration_s)} s` : '?') : String(x.reps)), c = x => (x.load_kg ? `${kg(x.load_kg)} kg × ` : '');
  const memeC = s.every(x => (x.load_kg || 0) === (s[0].load_kg || 0)), memeR = s.every(x => r(x) === r(s[0]));
  const hal = s.every(x => x.side === 'each') ? ' (par haltère)' : '';
  if (memeC && memeR) return (s[0].load_kg ? c(s[0]) + r(s[0]) + (s.length > 1 ? ` · ${s.length} séries` : '') : (s.length > 1 ? `${s.length} × ` : '') + r(s[0])) + hal;
  if (memeC) return c(s[0]) + s.map(r).join(', ') + hal;
  return s.map(x => c(x) + r(x)).join(', ') + hal;
}

// ---------- échelle de charge et type déduit des exercices (D75, mêmes règles que le PC : analytics/strength_kind.py)
const PAS_DEFAUT = 2.5;
/** Gainage : durée par défaut (s) et nombre de séries préremplies quand l'exercice n'a pas d'historique. */
const DUREE_DEFAUT = 60, SERIES_CHRONO = 3;
/** Charge suivante (+1) ou précédente (−1) sur l'échelle des charges réellement utilisées pour l'exercice (calculée
 * par le PC : `exercises[k].loads` et `step`) ; au-delà de l'échelle, au pas ; repli 2,5 kg ; jamais sous 0. */
export function chargeSuivante(snap, k, cur, dir) {
  const b = bloc(snap), e = b && b.exercises && (b.exercises[k] || b.exercises[cle(k)]);
  const vals = (e && e.loads) || [], step = (e && e.step) || PAS_DEFAUT;
  if (cur == null) return dir > 0 ? (vals[0] ?? step) : 0;
  if (dir > 0) { const up = vals.find(v => v > cur + 1e-9); return up ?? Math.round((cur + step) * 100) / 100; }
  const down = vals.filter(v => v < cur - 1e-9);
  return down.length ? down[down.length - 1] : Math.max(0, Math.round((cur - step) * 100) / 100);
}
const KIND_LAB = { dos: 'Dos', leg: 'Jambes', pecs: 'Pecs', epaules: 'Épaules', bras: 'Bras', abdos: 'Abdos', hyrox: 'Hyrox' };
const KIND_RE = [['hyrox', /hyrox/], ['dos', /\bdos\b/], ['pecs', /pec/], ['epaules', /epaule/], ['bras', /bras|biceps|triceps/], ['leg', /\bleg|jambe|cuisse|fessier|squat/], ['abdos', /abdo|gainage|core/]];
export const typesDuTitre = t => { const s = String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); return KIND_RE.filter(([, re]) => re.test(s)).map(([k]) => k); };
/** Type déduit des exercices d'un brouillon face à son intitulé : null si moins de deux exercices classés ou aucun type
 * à 60 % ; `mismatch` quand l'intitulé ne nomme pas ce type ; `title` = typologie vers laquelle basculer. */
export function typeDesExercices(b, snap) {
  const B = bloc(snap), kinds = (B && B.kinds) || {};
  const classes = [...new Set(b.ex.map(e => e.k))].map(k => kinds[k] || kinds[cle(k)]).filter(Boolean);
  if (classes.length < 2) return null;
  const n = {}; classes.forEach(k => { n[k] = (n[k] || 0) + 1; });
  const [k, c] = Object.entries(n).sort((x, y) => y[1] - x[1])[0];
  if (c / classes.length < 0.6) return null;
  const tk = typesDuTitre((b.title || '').trim() || b.typ);
  const typs = (B && B.typologies) || [];
  const title = (B && B.kind_titles && B.kind_titles[k]) || (typs.find(t => typesDuTitre(t.title).join() === k) || {}).title || null;
  return { kind: k, label: KIND_LAB[k] || k, part: c / classes.length, mismatch: tk.length > 0 && !tk.includes(k), title };
}

/** Clé normalisée approchée (comme coach.analytics.strength.key_of) pour retrouver un exercice saisi librement. */
export const cle = n => String(n || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

export const bloc = snap => (snap && snap.strength) || null;

export function libelle(snap, k) {
  const b = bloc(snap), e = b && b.exercises && b.exercises[k];
  return e ? e.label : String(k).replace(/_/g, ' ');
}

/** Dernière performance connue d'un exercice, avant la date de la séance en cours. */
export function derniere(snap, k, avant) {
  const b = bloc(snap); if (!b || !b.exercises) return null;
  const e = b.exercises[k] || b.exercises[cle(k)];
  return e && e.last && (!avant || e.last.date < avant) ? e.last : null;
}

/** Exercices habituels d'une typologie : ceux du PC (fréquence décroissante) puis ceux ajoutés sur ce téléphone. */
export function habituels(snap, typ, perso) {
  const b = bloc(snap), base = (b && b.lists && b.lists[typ]) || [];
  const ajout = ((perso || {})[typ] || []).filter(n => !base.includes(n) && !base.includes(cle(n)));
  return [...base, ...ajout];
}

/** Liste complète pour une typologie, connue ou non : les habituels d'abord, puis tous les autres exercices du
 * catalogue (ordre alphabétique des libellés). Aucun exercice connu n'est inaccessible. */
export function liste(snap, typ, perso) {
  const hab = habituels(snap, typ, perso), b = bloc(snap), ex = (b && b.exercises) || {};
  const vus = new Set(hab);
  const reste = Object.keys(ex).filter(k => !vus.has(k)).sort((x, y) => String(ex[x].label || x).localeCompare(String(ex[y].label || y), 'fr'));
  return [...hab, ...reste];
}

/** Exercices des séances saisies, de la plus récente à la plus ancienne (toutes typologies). */
export function recents(snap) {
  const S = ((bloc(snap) || {}).sessions || []).slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.id || 0) - (a.id || 0)));
  return sansDoublon(S.flatMap(s => (s.exercises || []).map(e => e.exercise)), k => k);
}

/** Recherche d'ajout : habituels du type, puis récents, puis le reste du catalogue, moins les exercices déjà dans la
 * séance ; sur le libellé et la clé, sans accent ni casse, tous les mots. */
export function chercherAjout(snap, typ, perso, deja, q) {
  const tous = sansDoublon([...habituels(snap, typ, perso), ...recents(snap), ...liste(snap, typ, perso)], k => k).filter(k => !deja.has(k));
  return rechercher(tous, q, { libelle: k => libelle(snap, k), texte: k => libelle(snap, k) + ' ' + k, vide: 8, max: 30 });
}

/** Exercices proposés pour une requête (clés), dans l'ordre affiché. */
export const proposer = (snap, typ, perso, deja, q) => chercherAjout(snap, typ, perso, deja, q).items;

/** Source du champ « Ajouter un exercice » (composant de recherche commun). Pas de « Créer » quand le nom tapé est
 * celui d'un exercice connu ou déjà dans la séance. */
export function sourceAjout(snap, b, perso, q) {
  const deja = new Set(b.ex.map(e => e.k)), t = String(q || '').trim();
  const r = chercherAjout(snap, b.typ, perso, deja, t);
  const exact = r.exact || [...deja, ...liste(snap, b.typ, perso)].some(k => plier(libelle(snap, k)) === plier(t) || cle(k) === cle(t));
  return {
    ...r, exact,
    titre: 'Habituels et récents',
    items: r.items.map(k => { const d = derniere(snap, k, b.date); return { id: k, lib: libelle(snap, k), sous: d ? `Dernière fois : ${resume(d.sets)}` : '' }; }),
    note: t ? '' : `Tape pour chercher parmi ${r.total} exercices, ou un nom nouveau pour le créer.`,
    vide: t ? `Aucun exercice connu ne correspond à « ${t} ».` : 'Aucun exercice connu : tape le nom de l’exercice pour le créer.',
    creer: n => `Créer « ${n} »`,
  };
}

/** Libellé affiché d'une typologie (« Jambes ») ; la donnée stockée reste son titre (« Muscu leg »). */
export function libTyp(snap, title) {
  const b = bloc(snap), t = b && (b.typologies || []).find(x => x.title === title);
  return t ? t.label : title || 'Muscu';
}

const copieSets = sets => (sets || []).map(x => (Array.isArray(x) ? { reps: x[0], load_kg: x[1] } : { ...x }));
/** Série préremplie d'après une série passée : reps, charge, durée et « par haltère » ; jamais le RIR. */
const reprise = (x, pd) => {
  const o = { reps: x.reps ?? null, load_kg: x.load_kg ?? null };
  if (x.duration_s) o.duration_s = x.duration_s;
  if (x.side === 'each' && !pd) o.side = 'each';  // exercice par haltère au catalogue : le PC double déjà, pas de side
  o.ok = false;
  return o;
};
const chronoDe = (sets, snap, k) => { const B = bloc(snap), e = B && B.exercises && (B.exercises[k] || B.exercises[cle(k)]); return !!((e && e.timed) || (sets || []).some(x => x.duration_s && !x.reps)); };
/** Exercice chronométré : durée en secondes par série à la place des répétitions. */
export const estChrono = (e, snap) => (e.chrono != null ? !!e.chrono : chronoDe(e.sets, snap, e.k));
/** Charge donnée par haltère (toutes les séries en side « each ») : le PC compte alors la charge deux fois. */
/** Exercice toujours fait aux haltères (catalogue du PC : `exercises[k].per_dumbbell`) : la charge est par haltère d'office. */
export const parHaltereCatalogue = (snap, k) => { const B = bloc(snap), e = B && B.exercises && (B.exercises[k] || B.exercises[cle(k)]); return !!(e && e.per_dumbbell); };
export const parHaltere = e => e.sets.length > 0 && e.sets.every(x => x.side === 'each');
/** RIR saisi : entier de 0 à 5, sinon vide (champ optionnel, pas de demi-valeur). */
export const lireRir = v => { const s = String(v ?? '').trim(); return /^[0-5]$/.test(s) ? +s : null; };

/** Nouveau brouillon : reprend les exercices et toutes les séries de la dernière séance de ce type ; à défaut, les
 * exercices du type déjà faits (dernière performance connue). */
export function nouveau(uid, date, typ, snap) {
  const b = { uid, session_id: null, date, typ: typ.title, title: typ.title, note: '', ex: [], etat: 'local', modifie: Date.now() };
  const B = bloc(snap); if (!B) return b;
  const der = (B.sessions || []).filter(x => x.title === typ.title && x.date <= date).sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : y.id - x.id))[0];
  if (der) {
    const vus = new Set();
    for (const e of der.exercises || []) {
      if (vus.has(e.exercise)) continue; vus.add(e.exercise);
      const sets = copieSets(e.sets).filter(x => !x.set_type || x.set_type === 'normal');
      b.ex.push({ k: e.exercise, note: '', chrono: chronoDe(sets, snap, e.exercise), sets: sets.map(x => reprise(x, parHaltereCatalogue(snap, e.exercise))) });
    }
  } else {
    for (const k of habituels(snap, typ.title)) { if (derniere(snap, k, date)) ajouterExercice(b, k, snap); }
  }
  return b;
}

/** Brouillon à partir d'une séance de l'instantané (édition d'une séance déjà sur le PC). */
export function depuisSeance(s, uid, typs) {
  const t = (typs || []).find(x => x.title === s.title);
  return {
    uid: s.uid || uid, session_id: s.id, date: s.date, typ: t ? t.title : (typs && typs[0] ? typs[0].title : s.title),
    title: s.title || '', note: s.note || '', etat: 'local', modifie: Date.now(),
    ex: (s.exercises || []).map(e => ({ k: e.exercise, note: e.note || '', chrono: e.sets.some(x => x.duration_s && !x.reps), sets: e.sets.map(x => ({ ...x, ok: true })) })),
  };
}

export function ajouterSerie(b, i) {
  const e = b.ex[i], p = e.sets[e.sets.length - 1];
  e.sets.push(p ? reprise(p) : { reps: null, load_kg: null, ok: false });
}

// Retraits et déplacements (retour du 14/12/2026, D86) : appliqués tout de suite, annulables par le bandeau. La trace
// d'annulation garde les objets eux-mêmes (pas leur position) : elle reste juste si l'ordre a bougé entre-temps.
/** Retire la série `j` de l'exercice `i` (la dernière si `j` est absent) ; rend la trace d'annulation, ou null. */
export function retirerSerie(b, i, j) {
  const e = b.ex[i]; if (!e || !e.sets.length) return null;
  const k = j == null ? e.sets.length - 1 : j;
  if (k < 0 || k >= e.sets.length) return null;
  const [x] = e.sets.splice(k, 1);
  return { quoi: 'serie', e, x, j: k };
}
/** Retire l'exercice `i` avec ses séries ; rend la trace d'annulation, ou null. */
export function retirerExercice(b, i) {
  if (i < 0 || i >= b.ex.length) return null;
  const [e] = b.ex.splice(i, 1);
  return { quoi: 'exercice', e, i };
}
/** Remet ce qu'un retrait a enlevé, à sa place d'origine (bornée) ; une série dont l'exercice a disparu revient avec
 * lui. Rend false si rien n'est à remettre (déjà remis). */
export function remettre(b, r) {
  if (!r) return false;
  if (r.quoi === 'exercice') {
    if (b.ex.includes(r.e)) return false;
    b.ex.splice(Math.min(r.i, b.ex.length), 0, r.e); return true;
  }
  if (r.e.sets.includes(r.x)) return false;
  r.e.sets.splice(Math.min(r.j, r.e.sets.length), 0, r.x);
  if (!b.ex.includes(r.e)) b.ex.push(r.e);
  return true;
}
/** Monte (d = −1) ou descend (d = +1) l'exercice `i` d'un cran ; rend sa nouvelle place, ou null en butée. */
export function deplacerExercice(b, i, d) {
  const n = i + d;
  if (i < 0 || i >= b.ex.length || n < 0 || n >= b.ex.length) return null;
  [b.ex[i], b.ex[n]] = [b.ex[n], b.ex[i]];
  return n;
}

/** Bascule un exercice entre répétitions et durée (exercice libre, isométrique) : l'autre valeur est vidée. */
export function basculerChrono(b, i, snap) {
  const e = b.ex[i], chrono = !estChrono(e, snap);
  e.chrono = chrono;
  e.sets.forEach(x => { if (chrono) x.reps = null; else x.duration_s = null; });
}
/** Bascule « par haltère » sur toutes les séries de l'exercice (les autres côtés d'origine sont conservés). */
export function basculerHaltere(b, i) {
  const e = b.ex[i], on = !parHaltere(e);
  e.sets.forEach(x => { if (on) x.side = 'each'; else if (x.side === 'each') delete x.side; });
}

/** Valeur après un appui sur − / + : une case vide part de la série précédente (ou de 10 répétitions) ; la charge
 * suit l'échelle des charges réellement utilisées pour l'exercice (chargeSuivante) quand `snap` est donné. */
export function pas(b, i, j, f, d, snap) {
  const sets = b.ex[i].sets, v = nb(sets[j][f]);
  if (v == null) {
    const prec = j > 0 ? nb(sets[j - 1][f]) : null;
    if (prec != null) return prec;
    if (f === 'reps') return 10;
    if (f === 'duration_s') return DUREE_DEFAUT;
    return snap ? chargeSuivante(snap, b.ex[i].k, null, d) : Math.max(0, d);
  }
  if (f === 'load_kg' && snap) return chargeSuivante(snap, b.ex[i].k, v, d);
  if (f === 'duration_s') return Math.max(0, v + 5 * d);
  return Math.max(0, Math.round((v + d) * 100) / 100);
}

/** Ajoute un exercice, prérempli comme la dernière fois (toutes les séries, mêmes répétitions et charges). */
export function ajouterExercice(b, k, snap) {
  const d = derniere(snap, k, b.date), avec = d && d.sets && d.sets.length;
  const chrono0 = chronoDe([], snap, k), pd = parHaltereCatalogue(snap, k);
  const sets = avec ? copieSets(d.sets)
    : chrono0 ? Array.from({ length: SERIES_CHRONO }, () => ({ reps: null, load_kg: null, duration_s: DUREE_DEFAUT }))
      : [{ reps: null, load_kg: null }];
  b.ex.push({ k, note: '', chrono: chronoDe(sets, snap, k), sets: sets.map(x => reprise(x, pd)) });
}

/** Exercices sans aucune série remplie : ignorés à l'envoi (prévenir avant). */
export const sansSerie = b => b.ex.filter(e => !e.sets.some(remplie)).length;

const remplie = x => nb(x.reps) != null || nb(x.load_kg) != null || x.duration_s != null || x.distance_m != null;
/** Série validée en salle : cochée (`ok`), ou d'un ancien brouillon sans coche. Seules les cochées partent au PC. */
export const cochee = x => x.ok !== false;
/** Séries remplies mais non cochées : ignorées à l'enregistrement (prévenir sans bloquer). */
export const nonCochees = b => b.ex.reduce((n, e) => n + e.sets.filter(x => remplie(x) && !cochee(x)).length, 0);

/** Série envoyée au PC : RIR et durée absents quand ils sont vides (anciens brouillons, anciens PC). */
function sortie(x) {
  const o = { ...x, reps: nb(x.reps), load_kg: nb(x.load_kg) };
  for (const f of ['rir', 'duration_s']) { const v = nb(x[f]); if (v == null) delete o[f]; else o[f] = v; }
  return o;
}

export function payload(b) {
  return {
    uid: b.uid, session_id: b.session_id, date: b.date, title: (b.title || '').trim() || b.typ, note: (b.note || '').trim() || null,
    exercises: b.ex.map(e => ({
      exercise: e.k, note: (e.note || '').trim() || null,
      sets: e.sets.filter(cochee).map(({ ok, ...x }) => sortie(x)).filter(x => x.reps != null || x.load_kg != null || x.duration_s != null || x.distance_m != null),
    })).filter(e => e.sets.length || e.note),
  };
}

export const vide = b => !payload(b).exercises.some(e => e.sets.length);
/** Aucune série remplie, cochée ou non : rien à envoyer (« Envoyer » reste grisé, avec la raison). */
export const sansSaisie = b => !b.ex.some(e => e.sets.some(remplie));
/** Coche toutes les séries remplies (« Les compter comme faites » avant l'envoi). */
export function cocherTout(b) { b.ex.forEach(e => e.sets.forEach(x => { if (remplie(x)) x.ok = true; })); }

// ---------- rendu ----------
const TYPE = { warmup: 'échauffement', rest_pause: 'rest-pause', dropset: 'dégressive', stretch: 'étirement', cardio: 'cardio' };
const COCHE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

// Une série = une rangée : coche, charge (− valeur +), répétitions ou durée (− valeur +). La réserve (RIR) et le
// retrait de la série sont sur une seconde rangée, seulement quand « Détails des séries » est ouvert.
function serie(x, i, j, snap, k, chrono, det) {
  const pm = (f, d, lib) => `<button type="button" class="pas-b" data-act="mu-pm" data-e="${i}" data-s="${j}" data-f="${f}" data-d="${d}" aria-label="${lib}">${d > 0 ? '+' : '−'}</button>`;
  // charge : champ texte au clavier décimal (virgule ou point acceptés, « 102,5 » affiché ; vide au poids du corps)
  const champ = (f, v, lib) => (f === 'load_kg'
    ? `<input type="text" inputmode="decimal" autocomplete="off" data-mu="${f}" data-e="${i}" data-s="${j}" value="${esc(champKg(v))}" placeholder="0" aria-label="${lib} série ${j + 1}">`
    : `<input type="text" inputmode="numeric" autocomplete="off" data-mu="${f}" data-e="${i}" data-s="${j}" value="${v == null ? '' : esc(String(v))}" placeholder="–" aria-label="${lib} série ${j + 1}">`);
  const extra = [x.set_type && TYPE[x.set_type], x.distance_m ? Math.round(x.distance_m) + ' m' : ''].filter(Boolean).join(' · ');
  const cur = nb(x.load_kg), moins = chargeSuivante(snap, k, cur, -1), plus = chargeSuivante(snap, k, cur, 1);
  const ok = cochee(x);
  let h = `<div class="serie${ok ? ' fait' : ''}">` +
    `<button type="button" class="serie-ok" role="checkbox" aria-checked="${ok}" data-act="mu-ok" data-e="${i}" data-s="${j}" aria-label="Série ${j + 1} faite">${COCHE}</button>` +
    `<div class="pas">${pm('load_kg', -1, cur != null ? `Charge précédente : ${kg(moins)} kg` : 'Moins de charge')}${champ('load_kg', x.load_kg, 'Charge en kg')}${pm('load_kg', 1, cur != null ? `Charge suivante : ${kg(plus)} kg` : 'Plus de charge')}</div>` +
    (chrono
      ? `<div class="pas">${pm('duration_s', -1, 'Cinq secondes de moins')}${champ('duration_s', x.duration_s, 'Durée en secondes')}${pm('duration_s', 1, 'Cinq secondes de plus')}</div>`
      : `<div class="pas">${pm('reps', -1, 'Une répétition de moins')}${champ('reps', x.reps, 'Répétitions')}${pm('reps', 1, 'Une répétition de plus')}</div>`) +
    '</div>';
  if (extra) h += `<div class="serie-extra">${esc(extra)}</div>`;
  if (det) {
    h += `<div class="serie-det"><label>Série ${j + 1} · réserve (RIR)<select data-mu="rir" data-e="${i}" data-s="${j}"><option value=""${x.rir == null ? ' selected' : ''}>non notée</option>${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}"${x.rir === n ? ' selected' : ''}>${n} rép.</option>`).join('')}</select></label>` +
      `<button type="button" class="btn btn-discret danger" data-act="mu-s-x" data-e="${i}" data-s="${j}" aria-label="Retirer la série ${j + 1}">Retirer la série ${j + 1}</button></div>`;
  }
  return h;
}

/** Détails des séries (réserve et retrait série par série) ouverts : choix explicite, sinon ouverts d'office quand une
 * réserve est notée. Les refermer ne retire aucune valeur. */
export const detailsOuverts = e => (e.det != null ? !!e.det : e.sets.some(x => x.rir != null));
const FLECHE = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d < 0 ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'}"/></svg>`;

function carteExercice(e, i, b, snap, ctx) {
  const d = derniere(snap, e.k, b.date), chrono = estChrono(e, snap);
  const det = detailsOuverts(e), menu = ctx.menu === i, nom = esc(libelle(snap, e.k)), n = b.ex.length;
  const fl = (dir, lib, off) => `<button type="button" class="btn-icone mu-ordre" data-act="mu-ex-mv" data-e="${i}" data-d="${dir}" aria-label="${lib} ${nom}"${off ? ' disabled' : ''}>${FLECHE(dir)}</button>`;
  return `<section class="carte mu-ex" aria-labelledby="mu-ex-${i}"><div class="mu-exh"><h2 id="mu-ex-${i}">${nom}</h2>` +
    (n > 1 ? fl(-1, 'Monter', i === 0) + fl(1, 'Descendre', i === n - 1) : '') +
    `<button type="button" class="btn-icone" data-act="mu-menu" data-e="${i}" aria-expanded="${menu}" aria-controls="mu-opt-${i}" aria-label="Options de l’exercice">⋯</button></div>` +
    (menu ? `<div class="mu-opt" id="mu-opt-${i}">` +
      (parHaltereCatalogue(snap, e.k) ? '<p class="texte-doux">Charge par haltère (toujours pour cet exercice)</p>' : `<label class="case"><input type="checkbox" data-mu="haltere" data-e="${i}"${parHaltere(e) ? ' checked' : ''}> Charge par haltère</label>`) +
      `<button type="button" class="btn btn-secondaire" data-act="mu-chrono" data-e="${i}">${chrono ? 'Compter en répétitions' : 'Compter en durée'}</button>` +
      `<label class="champ"><span>Note sur l’exercice</span><input type="text" data-mu="exnote" data-e="${i}" value="${esc(e.note || '')}"></label>` +
      `<button type="button" class="btn btn-discret danger" data-act="mu-ex-x" data-e="${i}">Retirer l’exercice</button></div>` : '') +
    (d ? `<p class="mu-der">Dernière fois : ${esc(resume(d.sets))} <span>· ${jl(d.date)}</span></p>` : '') +
    (e.sets.length ? `<div class="mu-col" aria-hidden="true"><span>Faite</span><span>kg</span><span>${chrono ? 'secondes' : 'répétitions'}</span></div>` : '') +
    e.sets.map((x, j) => serie(x, i, j, snap, e.k, chrono, det)).join('') +
    `<div class="mu-exb"><button type="button" class="btn btn-secondaire" data-act="mu-s-add" data-e="${i}">+ Série</button>` +
    `<button type="button" class="btn btn-secondaire" data-act="mu-s-moins" data-e="${i}" aria-label="Retirer la dernière série"${e.sets.length ? '' : ' disabled'}>− Série</button>` +
    `<button type="button" class="btn btn-discret" data-act="mu-det" data-e="${i}" aria-expanded="${det}">${det ? 'Masquer les détails' : 'Retirer une série, RIR'}</button></div>` +
    (e.note && !menu ? `<p class="texte-doux">Note : ${esc(e.note)}</p>` : '') + '</section>';
}

/** Message sous le bouton « Envoyer » : ce qui manque ou ce qui ne partira pas (prévenir sans bloquer). */
export function avantEnvoi(b) {
  if (sansSaisie(b)) return 'Remplis au moins une série pour pouvoir envoyer.';
  const nc = nonCochees(b), n = sansSerie(b);
  const l = [];
  if (nc) l.push(`${nc} série${nc > 1 ? 's' : ''} pas cochée${nc > 1 ? 's' : ''} : on te demandera à l’envoi.`);
  if (n) l.push(`${n} exercice${n > 1 ? 's' : ''} sans série ${n > 1 ? 'seront ignorés' : 'sera ignoré'}.`);
  return l.join(' ');
}

export function editeur(b, snap, ctx) {
  const B = bloc(snap) || { typologies: [] };
  const typs = B.typologies || [];
  const ty = typeDesExercices(b, snap);
  const e = etatBrouillon(b, ctx.actions, { enCours: ctx.enCours });
  return `<div class="mu-ed">` +
    `<div class="mu-statut" role="status">${e ? pastille(e) : ''}${b.erreur ? `<span class="texte-danger">${esc(b.erreur)}</span>` : ''}</div>` +
    `<div class="mu-tete"><label class="champ"><span>Type</span><select data-mu="typ">${typs.map(t => `<option value="${esc(t.title)}"${t.title === b.typ ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select></label>` +
    `<label class="champ"><span>Date</span><input type="date" data-mu="date" value="${esc(b.date)}"></label></div>` +
    (ty && ty.mismatch ? `<div class="mu-kind" role="note"><span>Exercices plutôt <b>${esc(ty.label)}</b> : le type ne correspond pas.</span>${ty.title ? `<button type="button" class="btn btn-secondaire" data-act="mu-kind" data-t="${esc(ty.title)}">Passer en ${esc(ty.label)}</button>` : ''}</div>` : '') +
    `<label class="champ"><span>Titre (facultatif)</span><input type="text" data-mu="title" value="${esc(b.title === b.typ ? '' : b.title)}" placeholder="${esc(libTyp(snap, b.typ))}"></label>` +
    b.ex.map((x, i) => carteExercice(x, i, b, snap, ctx)).join('') +
    `<div class="mu-aj">${champ('mu-ajout', { etiquette: 'Ajouter un exercice', placeholder: 'Rechercher : développé, squat…' })}</div>` +
    `<label class="champ"><span>Note de séance</span><textarea data-mu="note" rows="2">${esc(b.note || '')}</textarea></label>` +
    `<button type="button" class="btn btn-discret danger mu-suppr" data-act="mu-suppr">${enregistree(b) ? 'Supprimer la séance' : 'Supprimer le brouillon'}</button>` +
    `<div class="mu-act"><p class="mu-nc" role="status">${esc(avantEnvoi(b))}</p>` +
    `<button type="button" class="btn btn-principal btn-large" data-act="mu-env"${sansSaisie(b) ? ' disabled' : ''}>Envoyer</button></div></div>`;
}

/** Séance déjà connue du PC (ouverte depuis le PC ou déjà envoyée) : la supprimer passe par le PC. */
export const enregistree = b => b.session_id != null || b.etat === 'envoye' || !!b.action_id;

const nex = s => { const n = (s.exercises || s.ex || []).length; return n + ' exercice' + (n > 1 ? 's' : ''); };

/** Séances connues du PC (instantané), sans celles qu'un brouillon reprend ni celles dont la suppression est en
 * attente ; les plus récentes d'abord. */
export function seancesPC(snap, brouillons, actions) {
  const B = bloc(snap) || {};
  const uids = new Set(brouillons.map(b => b.uid)), ids = new Set(brouillons.map(b => b.session_id).filter(x => x != null));
  const supp = new Set((actions || []).filter(a => a.type === 'delete_strength_session').map(a => a.payload.session_id ?? a.payload.uid));
  // séances de plus de 3 semaines : historique compact, en lecture seule
  const vues = new Set((B.sessions || []).map(s => s.id));
  const anciennes = (B.history || []).filter(s => !vues.has(s.id)).map(s => ({ id: s.id, date: s.date, title: s.title, lecture: true,
    exercises: (s.x || []).map(([k, sets]) => ({ exercise: k, sets: sets || [] })) }));
  return [...(B.sessions || []), ...anciennes].filter(s => !ids.has(s.id) && !(s.uid && uids.has(s.uid)) && !supp.has(s.id) && !(s.uid && supp.has(s.uid))).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
}

export function accueil(snap, brouillons, ctx) {
  const B = bloc(snap);
  if (!B) return '<div class="vide"><p>La saisie muscu n’est pas encore disponible : elle arrivera avec la prochaine mise à jour des données.</p></div>';
  if (ctx.choix) {
    return `<h2 class="titre-section">Quel type de séance ?</h2>` +
      `<div class="mu-typs">${B.typologies.map(t => `<button type="button" class="btn btn-secondaire btn-large" data-act="mu-typ" data-t="${esc(t.title)}">${esc(t.label)}</button>`).join('')}</div>` +
      `<button type="button" class="btn btn-discret" data-act="mu-fermer">Annuler</button>`;
  }
  const pc = seancesPC(snap, brouillons, ctx.actions);
  const titre = x => (x.title && x.title !== (x.typ || x.title) ? x.title : libTyp(snap, x.typ || x.title));
  const pv = ctx.prevu;
  const ligne = (act, attr, t, sous, droite) => `<li><button type="button" class="ligne" data-act="${act}" ${attr}><span class="ligne-t"><b>${t}</b><small>${sous}</small></span>${droite || ''}</button></li>`;
  const garde = brouillons.filter(b => etatBrouillon(b, ctx.actions, { enCours: ctx.enCours }));
  const f = ctx.filtre || {};
  const typs = sansDoublon(pc.map(s => libTyp(snap, s.title)), x => x);
  return (pv ? `<div class="carte carte-action"><div><span class="texte-doux">Prévu aujourd’hui</span><b>${esc(pv.label)}</b></div><button type="button" class="btn btn-principal" data-act="mu-commencer" data-i="${pv.i}">Commencer</button></div>` : '') +
    `<button type="button" class="btn ${pv ? 'btn-secondaire' : 'btn-principal'} btn-large" data-act="mu-nouveau">+ Nouvelle séance</button>` +
    (garde.length ? '<h2 class="titre-section">Sur ce téléphone</h2><ul class="liste">' + garde.map(b =>
      ligne('mu-ouvrir', `data-u="${esc(b.uid)}"`, `${jl(b.date)} · ${esc(titre(b))}`, nex(b), pastille(etatBrouillon(b, ctx.actions, { enCours: ctx.enCours })))).join('') + '</ul>' : '') +
    '<h2 class="titre-section">Séances</h2>' +
    (pc.length ? (typs.length > 1 ? `<div class="seg mu-filtres" role="group" aria-label="Filtrer par type">${['', ...typs].map(t =>
      `<button type="button" data-act="mu-filtre" data-f="${esc(t)}" aria-pressed="${(f.typ || '') === t}">${t ? esc(t) : 'Toutes'}</button>`).join('')}</div>` : '') +
      `<label class="champ mu-q"><input type="search" data-muq placeholder="Filtrer par exercice (ex. squat)" aria-label="Filtrer par exercice" value="${esc(f.q || '')}" autocomplete="off"></label>` +
      `<div id="mu-histo">${listeHistorique(snap, pc, f, ctx)}</div>`
      : '<div class="vide"><p>Aucune séance muscu enregistrée.</p></div>');
}

/** Détail d'une séance ancienne (lecture seule) : un exercice par ligne avec ses séries. */
export function detailHistorique(snap, s) {
  return '<ul class="liste">' + (s.exercises || []).map(e => `<li class="ligne"><span class="ligne-t"><b>${esc(libelle(snap, e.exercise))}</b><small>${esc(resume(e.sets)) || 'pas de série de travail'}</small></span></li>`).join('') + '</ul>' +
    '<p class="texte-doux">Séance de plus de trois semaines : consultable ici, modifiable sur le PC.</p>';
}

const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
/** En-tête d'une semaine (lundi `l`) vue le jour `auj` : « Cette semaine », « Semaine dernière », « Semaine du 1 déc. ». */
export function libSemaine(l, auj) {
  const k = ecart(l, lundi(auj)) / 7;
  if (k === 0) return 'Cette semaine';
  if (k === 1) return 'Semaine dernière';
  const d = jour(l), a = jour(auj);
  return `Semaine du ${d.getDate()} ${MOIS[d.getMonth()]}` + (d.getFullYear() !== a.getFullYear() ? ' ' + d.getFullYear() : '');
}

export const SEMAINES = 6;
/** Historique muscu : séances (plus récentes d'abord) filtrées par type (`typ`, libellé) et par exercice (`q`, tous
 * les mots), regroupées par semaine (lundi) ; `n` semaines au plus. Rend { groupes: [{ lundi, items }], reste, total }. */
export function historique(snap, sessions, { typ = '', q = '', n = SEMAINES } = {}) {
  const avecQ = mots(q).length > 0;
  const ok = (sessions || []).filter(s => (!typ || libTyp(snap, s.title) === typ) &&
    (!avecQ || (s.exercises || []).some(e => correspond(libelle(snap, e.exercise) + ' ' + e.exercise, q))));
  const G = [];
  for (const s of ok) {
    const l = lundi(s.date);
    if (!G.length || G[G.length - 1].lundi !== l) G.push({ lundi: l, items: [] });
    G[G.length - 1].items.push(s);
  }
  return { groupes: G.slice(0, n), reste: Math.max(0, G.length - n), total: ok.length };
}

/** Liste de l'historique (re-rendue seule quand on tape dans le filtre exercice : le clavier reste ouvert). */
export function listeHistorique(snap, pc, f, ctx) {
  const auj = ctx.auj || new Date().toISOString().slice(0, 10);
  const H = historique(snap, pc, { typ: f.typ, q: f.q, n: f.n || SEMAINES });
  if (!H.total) return `<div class="vide"><p>Aucune séance${f.typ ? ' « ' + esc(f.typ) + ' »' : ''}${mots(f.q).length ? ' avec « ' + esc(f.q) + ' »' : ''}.</p></div>`;
  const avecQ = mots(f.q).length > 0;
  const sous = s => {
    if (avecQ) {
      const e = (s.exercises || []).filter(x => correspond(libelle(snap, x.exercise) + ' ' + x.exercise, f.q));
      return e.map(x => esc(libelle(snap, x.exercise)) + (resume(x.sets) ? ' : ' + esc(resume(x.sets)) : '')).join(' · ');
    }
    return nex(s) + (s.kind_check && s.kind_check.mismatch ? ` · exercices plutôt ${esc(s.kind_check.label)}` : '');
  };
  return H.groupes.map(g => `<h3 class="mu-semaine"><span>${esc(libSemaine(g.lundi, auj))}</span><small>${g.items.length} séance${g.items.length > 1 ? 's' : ''}</small></h3>` +
    '<ul class="liste">' + g.items.map(s => `<li><button type="button" class="ligne" data-act="${s.lecture ? 'mu-voir' : 'mu-editer'}" data-id="${s.id}"><span class="ligne-t"><b>${jl(s.date)} · ${esc(libTyp(snap, s.title))}</b><small>${sous(s)}</small></span>${s.uid && ctx.recents && ctx.recents.has(s.uid) ? pastille('applique') : ''}</button></li>`).join('') + '</ul>').join('') +
    (H.reste ? `<button type="button" class="btn btn-secondaire btn-large" data-act="mu-plus">Voir ${Math.min(H.reste, SEMAINES)} semaine${Math.min(H.reste, SEMAINES) > 1 ? 's' : ''} de plus</button>` : '');
}
