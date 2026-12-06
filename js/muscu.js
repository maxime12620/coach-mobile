// Saisie muscu (D68) : brouillons gardés sur le téléphone, envoyés au PC par l'action `strength_session`.
// Fonctions pures (testées par tests/muscu.test.mjs) puis rendu HTML ; les clics sont gérés par app.js.
import { esc, jl, statutEnvoi } from './plan.js';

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
/** Statut d'un brouillon envoyé : action encore sur le téléphone (hors ligne) ou partie, en attente du PC. */
export function statutBrouillon(b, actions) {
  if (b.erreur) return 'refusée par le PC : ' + b.erreur;
  if (b.etat !== 'envoye') return 'gardée sur ce téléphone · pas encore envoyée';
  return statutEnvoi((actions || []).find(a => a.id === b.action_id) || { etat: 'envoyee' }, true);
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

const sansAccent = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Liste complète pour une typologie, connue ou non : les habituels d'abord, puis tous les autres exercices du
 * catalogue (ordre alphabétique des libellés). Aucun exercice connu n'est inaccessible. */
export function liste(snap, typ, perso) {
  const hab = habituels(snap, typ, perso), b = bloc(snap), ex = (b && b.exercises) || {};
  const vus = new Set(hab);
  const reste = Object.keys(ex).filter(k => !vus.has(k)).sort((x, y) => String(ex[x].label || x).localeCompare(String(ex[y].label || y), 'fr'));
  return [...hab, ...reste];
}

/** Exercices à proposer dans la liste d'ajout : liste complète moins ceux déjà dans la séance, filtrée par la recherche
 * (libellé ou clé, sans accent ni casse). */
export function proposer(snap, typ, perso, deja, q) {
  const f = sansAccent(q).trim();
  return liste(snap, typ, perso).filter(k => !deja.has(k) && (!f || sansAccent(libelle(snap, k)).includes(f) || sansAccent(k).includes(f)));
}

/** Options HTML de la liste d'ajout (reconstruites sans re-rendu quand la recherche change). */
export function optionsAjout(snap, b, perso, q) {
  const props = proposer(snap, b.typ, perso, new Set(b.ex.map(e => e.k)), q);
  return `<option value="">${q && q.trim() ? `${props.length} résultat${props.length > 1 ? 's' : ''}` : '+ Ajouter un exercice'}</option>` +
    props.map(k => `<option value="${esc(k)}">${esc(libelle(snap, k))}</option>`).join('') + '<option value="__libre">Autre exercice…</option>';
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

// ---------- rendu ----------
const TYPE = { warmup: 'échauff.', rest_pause: 'rest-pause', dropset: 'dégressive', stretch: 'étirement', cardio: 'cardio' };

function serie(x, i, j, snap, k, chrono) {
  const pm = (f, d, lib) => `<button type="button" class="mu-pm ${d > 0 ? 'pl' : 'mo'}" data-act="mu-pm" data-e="${i}" data-s="${j}" data-f="${f}" data-d="${d}" aria-label="${lib}">${d > 0 ? '+' : '−'}</button>`;
  // charge : champ texte au clavier décimal (virgule ou point acceptés, « 102,5 » affiché ; vide au poids du corps)
  const champ = (f, v, mode, lib) => (f === 'load_kg'
    ? `<input type="text" inputmode="decimal" autocomplete="off" data-mu="${f}" data-e="${i}" data-s="${j}" value="${esc(champKg(v))}" aria-label="${lib} série ${j + 1}">`
    : `<input type="number" inputmode="${mode}" step="1" min="0" data-mu="${f}" data-e="${i}" data-s="${j}" value="${v == null ? '' : esc(String(v))}" aria-label="${lib} série ${j + 1}">`);
  const extra = [x.set_type && TYPE[x.set_type], x.distance_m ? Math.round(x.distance_m) + ' m' : ''].filter(Boolean).join(' · ');
  const cur = nb(x.load_kg), moins = chargeSuivante(snap, k, cur, -1), plus = chargeSuivante(snap, k, cur, 1);
  const ok = cochee(x);
  return `<div class="mu-s${ok ? ' fait' : ''}"><button type="button" class="mu-ok${ok ? ' on' : ''}" data-act="mu-ok" data-e="${i}" data-s="${j}" aria-pressed="${ok}" aria-label="Série ${j + 1} ${ok ? 'faite' : 'à valider'}">${ok ? '✓' : j + 1}</button>` +
    `<div class="mu-st">${pm('load_kg', -1, cur != null ? `Charge précédente : ${kg(moins)} kg` : 'Charge de moins')}${champ('load_kg', x.load_kg, 'decimal', 'Charge')}${pm('load_kg', 1, cur != null ? `Charge suivante : ${kg(plus)} kg` : 'Charge de plus')}</div>` +
    (chrono
      ? `<div class="mu-st">${pm('duration_s', -1, 'Cinq secondes de moins')}${champ('duration_s', x.duration_s, 'numeric', 'Durée en secondes')}${pm('duration_s', 1, 'Cinq secondes de plus')}<small>s</small></div>`
      : `<div class="mu-st">${pm('reps', -1, 'Une répétition de moins')}${champ('reps', x.reps, 'numeric', 'Répétitions')}${pm('reps', 1, 'Une répétition de plus')}</div>`) +
    `<select class="mu-rir" data-mu="rir" data-e="${i}" data-s="${j}" aria-label="Répétitions en réserve, série ${j + 1}"><option value=""${x.rir == null ? ' selected' : ''}>RIR</option>${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}"${x.rir === n ? ' selected' : ''}>${n}</option>`).join('')}</select>` +
    `<button type="button" class="mu-x" data-act="mu-s-x" data-e="${i}" data-s="${j}" aria-label="Retirer la série ${j + 1}">×</button>` +
    (extra ? `<small class="mu-t">${esc(extra)}</small>` : '') + '</div>';
}

export function editeur(b, snap, ctx) {
  const B = bloc(snap) || { typologies: [] };
  const typs = B.typologies || [];
  const statut = b.erreur ? 'Refusée par le PC : ' + b.erreur : b.session_id != null || b.etat === 'envoye' ? 'Enregistrée' : 'Brouillon sur ce téléphone';
  const ty = typeDesExercices(b, snap), nc = nonCochees(b);
  return `<div class="mu-ed">` +
    `<div class="titre-vue"><button type="button" class="bt2" data-act="mu-fermer">‹ Séances</button><div class="m mu-etat${b.erreur ? ' err' : ''}">${esc(statut)}</div></div>` +
    `<div class="mu-tete"><select data-mu="typ" aria-label="Type de séance">${typs.map(t => `<option value="${esc(t.title)}"${t.title === b.typ ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select>` +
    `<input type="date" data-mu="date" value="${esc(b.date)}" aria-label="Date"></div>` +
    (ty && ty.mismatch ? `<div class="mu-kind" role="note"><span>Exercices plutôt <b>${esc(ty.label)}</b> : le type ne correspond pas.</span>${ty.title ? `<button type="button" class="bt2" data-act="mu-kind" data-t="${esc(ty.title)}">Passer en ${esc(ty.label)}</button>` : ''}</div>` : '') +
    `<input type="text" class="mu-titre" data-mu="title" value="${esc(b.title === b.typ ? '' : b.title)}" placeholder="Titre (facultatif) · ${esc(libTyp(snap, b.typ))}" aria-label="Titre de la séance">` +
    b.ex.map((e, i) => {
      const d = derniere(snap, e.k, b.date);
      return `<section class="mu-ex"><div class="mu-exh"><b>${esc(libelle(snap, e.k))}</b>` +
        `<button type="button" class="mu-x" data-act="mu-ex-x" data-e="${i}" aria-label="Retirer l’exercice">×</button></div>` +
        (d ? `<div class="m">La dernière fois : ${esc(resume(d.sets))} <small>(${jl(d.date)})</small></div>` : '') +
        (e.sets.length ? `<div class="mu-col"><span>kg</span><span>${estChrono(e, snap) ? 'durée (s)' : 'rép.'}</span></div>` : '') +
        e.sets.map((x, j) => serie(x, i, j, snap, e.k, estChrono(e, snap))).join('') +
        `<div class="mu-opt">${parHaltereCatalogue(snap, e.k) ? '<span class="m">Charge par haltère</span>' : `<label><input type="checkbox" data-mu="haltere" data-e="${i}"${parHaltere(e) ? ' checked' : ''}> Charge par haltère</label>`}` +
        `<button type="button" class="bt2" data-act="mu-chrono" data-e="${i}">${estChrono(e, snap) ? 'Passer en répétitions' : 'Passer en durée'}</button></div>` +
        `<div class="mu-bas"><button type="button" class="bt2" data-act="mu-s-add" data-e="${i}">+ Série</button>` +
        `<input type="text" data-mu="exnote" data-e="${i}" value="${esc(e.note || '')}" placeholder="Note" aria-label="Note sur l’exercice"></div></section>`;
    }).join('') +
    `<div class="mu-aj"><input type="search" data-mu="filtre" autocomplete="off" placeholder="Rechercher un exercice" aria-label="Rechercher un exercice dans la liste">` +
    `<select data-mu="ajout" aria-label="Ajouter un exercice">${optionsAjout(snap, b, ctx.perso, '')}</select>` +
    (ctx.libre ? `<div class="mu-libre"><input type="text" data-mu="libre" placeholder="Nom de l’exercice" aria-label="Nom du nouvel exercice"><button type="button" class="bt2 pri" data-act="mu-libre-ok">Ajouter</button></div>` : '') +
    `</div><textarea data-mu="note" rows="2" placeholder="Note de séance" aria-label="Note de séance">${esc(b.note || '')}</textarea>` +
    (sansSerie(b) && !vide(b) ? `<div class="m mu-ign" role="status">${sansSerie(b)} exercice${sansSerie(b) > 1 ? 's' : ''} sans série ${sansSerie(b) > 1 ? 'seront ignorés' : 'sera ignoré'} à l’envoi</div>` : '') +
    `<div class="m mu-nc" role="status">${nc ? `${nc} série${nc > 1 ? 's' : ''} non cochée${nc > 1 ? 's' : ''} : ${nc > 1 ? 'elles ne seront pas comptées' : 'elle ne sera pas comptée'}` : vide(b) ? 'Coche les séries faites pour les enregistrer' : ''}</div>` +
    `<div class="act mu-act"><button type="button" class="bt2 pri mu-gros" data-act="mu-env"${vide(b) ? ' disabled' : ''}>Enregistrer</button>` +
    `<button type="button" class="bt2 rouge" data-act="mu-suppr">${ctx.confirmer ? 'Oui, supprimer' : enregistree(b) ? 'Supprimer la séance' : 'Supprimer le brouillon'}</button></div></div>`;
}

/** Séance déjà connue du PC (ouverte depuis le PC ou déjà envoyée) : la supprimer passe par le PC. */
export const enregistree = b => b.session_id != null || b.etat === 'envoye' || !!b.action_id;

export function accueil(snap, brouillons, ctx) {
  const B = bloc(snap);
  if (!B) return '<p class="m">Le PC doit être mis à jour pour la saisie muscu (instantané sans bloc muscu).</p>';
  if (ctx.choix) {
    return `<div class="titre-vue"><button type="button" class="bt2" data-act="mu-fermer">‹ Séances</button><h2>Nouvelle séance</h2></div>` +
      `<div class="mu-typs">${B.typologies.map(t => `<button type="button" class="bt2" data-act="mu-typ" data-t="${esc(t.title)}">${esc(t.label)}</button>`).join('')}</div>`;
  }
  const uids = new Set(brouillons.map(b => b.uid)), ids = new Set(brouillons.map(b => b.session_id).filter(x => x != null));
  const supp = new Set((ctx.actions || []).filter(a => a.type === 'delete_strength_session').map(a => a.payload.session_id ?? a.payload.uid));
  const pc = (B.sessions || []).filter(s => !ids.has(s.id) && !(s.uid && uids.has(s.uid)) && !supp.has(s.id) && !(s.uid && supp.has(s.uid))).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
  const nex = s => { const n = (s.exercises || s.ex || []).length; return n + ' exercice' + (n > 1 ? 's' : ''); };
  const titre = x => (x.title && x.title !== (x.typ || x.title) ? x.title : libTyp(snap, x.typ || x.title));
  const pv = ctx.prevu;
  return (pv ? `<div class="mu-prevu"><span>Prévu aujourd’hui : <b>${esc(pv.label)}</b></span><button type="button" class="bt2 pri" data-act="mu-commencer" data-i="${pv.i}">Commencer</button></div>` : '') +
    `<div class="act"><button type="button" class="bt2${pv ? '' : ' pri'} mu-gros" data-act="mu-nouveau">+ Nouvelle séance muscu</button></div>` +
    (brouillons.length ? '<h2 class="mu-h">Sur ce téléphone</h2><div class="lst">' + brouillons.map(b =>
      `<button type="button" class="bt2" data-act="mu-ouvrir" data-u="${esc(b.uid)}">${jl(b.date)} · ${esc(titre(b))} <small>· ${nex(b)} · ${b.erreur ? 'refusée' : b.etat === 'envoye' ? 'enregistrée' : 'brouillon'}</small></button>`).join('') + '</div>' : '') +
    '<h2 class="mu-h">Séances récentes</h2>' +
    (pc.length ? '<div class="lst">' + pc.map(s => `<button type="button" class="bt2" data-act="mu-editer" data-id="${s.id}">${jl(s.date)} · ${esc(libTyp(snap, s.title))} <small>· ${nex(s)}${s.kind_check && s.kind_check.mismatch ? ` · <span class="enatt">exercices plutôt ${esc(s.kind_check.label)}</span>` : ''}</small></button>`).join('') + '</div>'
      : '<p class="m">Aucune séance muscu ces trois dernières semaines.</p>');
}
