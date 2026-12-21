// Onglet Alimentation (D78, parité téléphone) : modèle (bloc `nutrition` de l'instantané + saisies en attente),
// écrans (jour, tendances) et fenêtre de saisie d'un aliment. Logique pure, sans accès au DOM global : testée dans
// tests/alim.test.mjs. Même règles que le PC (frontend/src/lib/alim.ts) : un jour non saisi est un trou, jamais 0 kcal.
import { esc, addD, jour } from './plan.js';
import { rechercher, plier as plierR, champ, mots } from './recherche.js';

export const REPAS = ['breakfast', 'lunch', 'dinner', 'snack'];
export const REPAS_LIB = { breakfast: 'Petit-déjeuner', lunch: 'Déjeuner', dinner: 'Dîner', snack: 'En-cas' };
export const TYPE_JOUR = { rest: 'Repos', easy: 'Jour facile', key: 'Séance clé', long: 'Sortie longue' };
export const PHASE_LIB = { seche: 'Sèche', prise_muscle: 'Prise de muscle', maintien: 'Maintien', plaisir: 'Plaisir' };
const SOURCE_TERME = { measured: 'mesuré', calculated: 'calculé', setting: 'réglage' };
const CHAMPS = ['kcal', 'protein_g', 'carb_g', 'fat_g', 'fiber_g'];
export const VERRE = 250;

// ---------- formats ----------
const nf = (v, d = 0) => (v == null || Number.isNaN(+v) ? '—' : Number(v).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const kc = v => (v == null ? '—' : nf(Math.round(v)));
export const litres = ml => (ml == null ? '—' : nf(ml / 1000, 1) + ' L');
const g0 = v => (v == null ? '—' : nf(Math.round(v)));
const nombre = v => nf(v, Number.isInteger(+v) ? 0 : 1);

// Portions telles que Yazio les nomme (anglais) : libellé français à l'affichage seulement (même table que le PC).
const PORTION_FR = {
  piece: 'pièce', slice: 'tranche', portion: 'portion', serving: 'portion', teaspoon: 'c. à café', tablespoon: 'c. à soupe',
  cup: 'tasse', glass: 'verre', bottle: 'bouteille', can: 'canette', package: 'paquet', pack: 'paquet', bar: 'barre',
  bowl: 'bol', plate: 'assiette', handful: 'poignée', pot: 'pot', jar: 'pot', scoop: 'dose', each: 'pièce', unit: 'unité',
  pinch: 'pincée', leaf: 'feuille', egg: 'œuf', fillet: 'filet', stick: 'bâtonnet', cube: 'cube', mug: 'mug', shot: 'shot',
  whole: 'pièce', fruit: 'fruit', cake: 'gâteau', roll: 'petit pain', burger: 'pain', bag: 'sachet', sausage: 'saucisse',
};
// « portion.medium », « cup.sliced » : portion de base et précision
const PRECISION = { regular: b => b, whole: b => b, small: b => `${b}, petite`, medium: b => `${b}, moyenne`, large: b => `${b}, grande`, half: b => `demi-${b}`, sliced: b => `${b} en tranches`, mashed: b => `${b} en purée`, chopped: b => `${b} hachée`, halves: b => `${b} en moitiés` };
export const portionLib = n => {
  const k = String(n).trim().toLowerCase(), [b, p, ...r] = k.split('.');
  return PORTION_FR[k] ?? (p && !r.length && PORTION_FR[b] && PRECISION[p] ? PRECISION[p](PORTION_FR[b]) : n);
};
const pluriel = (n, q) => (q >= 2 && /^[a-zàâçéèêëîïôûùüÿœ]+$/i.test(n) && !/[sxz]$/i.test(n) ? n + 's' : n);

/** « 2 portions (80 g) », « 200 g », « 1,5 assiette (450 g) ». */
export function quantite(x) {
  const u = x.unit || 'g';
  const amt = x.amount != null ? `${nombre(x.amount)} ${u}` : '';
  if (x.serving_name && x.serving_qty != null) {
    const n = `${nombre(x.serving_qty)} ${pluriel(portionLib(x.serving_name), x.serving_qty)}`;
    return amt ? `${n} (${amt})` : n;
  }
  return amt;
}

/** Minuscules sans accents : « pates » trouve « Pâtes » (recherche commune, js/recherche.js). */
export const plier = plierR;
/** Aliments correspondant à la requête (nom et marque, tous les mots), classés comme partout. */
export const cherche = (foods, q, max = 30) => rechercher(foods || [], q, { libelle: f => f.name, texte: f => `${f.name} ${f.producer || ''}`, max }).items;

/** Part d'une jauge, bornée à 100 % ; null sans objectif. */
export const part = (v, t) => (!t || t <= 0 ? null : Math.max(0, Math.min(1, (v || 0) / t)));
/** Écart à l'objectif : « in » à ± 10 %, sinon au-dessus ou en dessous (même convention que le PC). */
export function bande(v, t) {
  if (v == null || !t || t <= 0) return null;
  const r = v / t - 1;
  return Math.abs(r) <= 0.1 ? 'in' : r > 0 ? 'above' : 'below';
}
/** Centre de l'anneau : restant, ou dépassement ; jour non saisi : tout l'objectif reste. */
export function restant(d) {
  if (!d.target) return null;
  const r = Math.round(d.target.kcal - ((d.eaten && d.eaten.kcal) || 0));
  return r < 0 ? { v: -r, lib: 'kcal au-delà', depasse: true } : { v: r, lib: 'kcal restantes', depasse: false };
}

// ---------- modèle : instantané + saisies en attente ----------
export function jourVide(date) {
  return { date, logged: false, eaten: null, target: null, why: null, water_ml: null, weight_kg: null, meals: {}, sessions: [], analysis: [], warnings: [], absent: true };
}
const items = d => REPAS.flatMap(m => d.meals[m] || []);
const arrondi = v => (v == null ? null : Math.round(v * 10) / 10);

/** Valeurs figées d'un aliment consommé (mêmes calculs que le PC : pour 100 × quantité, portion × nombre). */
export function grammes(food, serving, qty) {
  if (serving) { const s = (food.servings || []).find(x => x.name === serving); if (s) return Math.round(s.amount * qty * 10) / 10; }
  return qty;
}
export function valeursAliment(food, amount) {
  const k = Math.max(0, amount) / 100, o = {};
  for (const c of CHAMPS) o[c] = food[c] == null ? null : arrondi(food[c] * k);
  return o;
}
function recalculer(d) {
  const its = items(d);
  if (its.length) {
    const e = {};
    for (const c of CHAMPS) e[c] = its.every(x => x[c] == null) ? null : arrondi(its.reduce((a, x) => a + (x[c] || 0), 0));
    d.eaten = e;
  } else if (!d.totalSeul) d.eaten = null;  // plus aucun aliment : jour redevenu non saisi (jamais 0)
  d.logged = d.eaten != null;
}
function trouver(N, p) {
  for (const d of N.days) for (const m of REPAS) {
    const L = d.meals[m] || [], i = L.findIndex(x => (p.uid && (x.uid === p.uid || x.yz === p.uid)) || (p.item_id != null && x.id === p.item_id));
    if (i >= 0) return { d, m, L, i };
  }
  return null;
}
function jourDe(N, date) {
  let d = N.days.find(x => x.date === date);
  if (!d) { d = jourVide(date); N.days.push(d); N.days.sort((a, b) => (a.date < b.date ? -1 : 1)); }
  return d;
}
function valeurs(N, p, ancien) {
  const yf = p.yazio_food && p.yazio_food.yz ? p.yazio_food : null;
  const cf = p.catalog_food && p.catalog_food.ref ? p.catalog_food : null;  // base ouverte ou partagé (D94)
  const fid = p.food_id ?? (yf ? 'yz:' + yf.yz : cf ? cf.ref : null) ?? (ancien && ancien.food_id);
  if (fid != null) {
    const fiche = yf || cf;
    const f = aliment(N, fid) || (fiche && !p.food_id ? { ...fiche, id: fid } : null);
    const amount = p.amount ?? (f && p.serving_name ? grammes(f, p.serving_name, p.serving_qty ?? 1) : ancien && ancien.amount);
    let v;
    if (f) v = valeursAliment(f, amount);
    else if (ancien && ancien.amount) { v = {}; for (const c of CHAMPS) v[c] = ancien[c] == null ? null : arrondi(ancien[c] * amount / ancien.amount); }
    else return null;
    return { food_id: fid, name: f ? f.name : ancien.name, amount, unit: f ? f.unit : ancien.unit, serving_name: p.serving_name ?? null, serving_qty: p.serving_qty ?? null, ...v };
  }
  const o = { name: p.name ?? (ancien && ancien.name), amount: p.amount ?? (ancien && ancien.amount) ?? null };
  for (const c of CHAMPS) o[c] = c in p ? p[c] : ancien ? ancien[c] : null;
  return o.name && o.kcal != null ? o : null;
}

/** Applique une saisie (`meal_item` ou `water`) au bloc nutrition, comme le PC. `marque` s'ajoute aux éléments
 * touchés (attente d'envoi). Renvoie le message du PC, ou lève une erreur (conflit). Sert à l'affichage optimiste et
 * au PC simulé de la démonstration. */
export function appliquerSaisie(N, type, p, marque) {
  if (type === 'water') { const d = jourDe(N, p.date); d.water_ml = p.ml; if (marque) d.eauAttente = marque.attente; return 'Eau enregistrée'; }
  if (type !== 'meal_item') throw new Error('action inconnue');
  if (p.op === 'add') {
    const v = valeurs(N, p, null); if (!v) throw new Error('aliment invalide');
    const x = trouver(N, { uid: p.uid });
    if (x) x.L.splice(x.i, 1);
    const d = jourDe(N, p.date);
    (d.meals[p.meal] = d.meals[p.meal] || []).push({ id: null, uid: p.uid, ...v, source: 'appli', ...(marque || {}) });
    recalculer(d); if (x && x.d !== d) recalculer(x.d);
    return 'Aliment ajouté';
  }
  const x = trouver(N, p);
  if (!x) throw new Error('aliment introuvable dans ta liste');
  if (p.op === 'delete') { x.L.splice(x.i, 1); recalculer(x.d); return 'Aliment retiré'; }
  if (p.op !== 'update') throw new Error('opération inconnue');
  const old = x.L[x.i], v = valeurs(N, p, old); if (!v) throw new Error('aliment invalide');
  const nouv = { ...old, ...v, source: 'appli', ...(marque || {}) };
  x.L.splice(x.i, 1);
  const d = p.date ? jourDe(N, p.date) : x.d, m = p.meal || x.m;
  (d.meals[m] = d.meals[m] || []).push(nouv);
  recalculer(x.d); if (d !== x.d) recalculer(d);
  return 'Aliment modifié';
}

/** Clé d'un aliment venu d'ailleurs que le catalogue du PC : produit Yazio (D88), ou base ouverte et aliments
 * partagés (D94, « off:… », « ciqual:… », « partage:… »). */
export const cleAliment = f => (f && f.yz ? 'yz:' + f.yz : f && f.ref ? f.ref : null);
const memeNom = f => `${plierR(f.name)}|${plierR(f.producer || '')}`;

/** Bloc nutrition affiché : instantané, puis saisies du téléphone pas encore accusées (affichage optimiste).
 * `extra` : aliments choisis sur ce téléphone hors du catalogue de l'instantané (Yazio D88, base ouverte D94), pas
 * encore revenus du PC. Les aliments partagés par un autre profil (`shared_foods`, D94) s'ajoutent au catalogue,
 * marqués `partage`, sauf ceux déjà dans l'historique. */
export function modeleAlim(snap, actions, T, extra = []) {
  const N0 = snap && snap.nutrition;
  if (!N0) return null;
  if (N0.error) return { erreur: N0.error };
  const N = JSON.parse(JSON.stringify(N0));
  const connus = new Set((N.foods || []).map(cleAliment).filter(Boolean));
  const ajout = (extra || []).filter(f => { const k = cleAliment(f); if (!k || connus.has(k)) return false; connus.add(k); return true; });
  const noms = new Set([...(N.foods || []), ...ajout].map(memeNom));
  const partages = (N.shared_foods || []).filter(f => { const k = cleAliment(f); if (!k || connus.has(k) || noms.has(memeNom(f))) return false; connus.add(k); return true; })
    .map(f => ({ ...f, id: cleAliment(f), uses: 0, last: null, partage: true }));
  N.foods = [...(N.foods || []), ...ajout.map(f => ({ ...f, id: cleAliment(f) })), ...partages];
  delete N.shared_foods;
  for (const d of N.days) d.totalSeul = d.eaten != null && !items(d).length;
  N.attente = 0;
  for (const a of actions || []) {
    if (a.type !== 'meal_item' && a.type !== 'water') continue;
    try { appliquerSaisie(N, a.type, a.payload, { attente: a.etat }); N.attente++; } catch (e) { N.attente++; /* l'accusé du PC dira le conflit */ }
  }
  if (T && T > N.today && !N.days.some(d => d.date === T)) jourDe(N, T);  // PC éteint : le jour du téléphone reste saisissable
  return N;
}

// Une correction d'une saisie encore sur le téléphone la remplace ; un retrait d'un aliment jamais parti l'efface.
export function fusionner(actions, a) {
  const p = a.payload, libre = x => x.etat === 'a_envoyer' && !x.depot;  // en cours de dépôt : figée, une correction devient une nouvelle action
  if (a.type === 'water') {
    const i = actions.findIndex(x => libre(x) && x.type === 'water' && x.payload.date === p.date);
    return i < 0 ? { actions: [...actions, a], action: a } : { actions: actions.map((x, j) => (j === i ? { ...x, payload: p, created_at: a.created_at, retenu: a.retenu } : x)), action: { ...actions[i], payload: p } };
  }
  if (a.type === 'meal_item' && p.op !== 'add' && p.uid) {
    const i = actions.findIndex(x => libre(x) && x.type === 'meal_item' && x.payload.op === 'add' && x.payload.uid === p.uid);
    if (i >= 0) {
      if (p.op === 'delete') return { actions: actions.filter((_, j) => j !== i), action: null, efface: actions[i] };
      const { op, item_id, ...reste } = p;
      const b = { ...actions[i], payload: { ...actions[i].payload, ...reste, op: 'add' }, created_at: a.created_at };
      return { actions: actions.map((x, j) => (j === i ? b : x)), action: b };
    }
  }
  if (a.type === 'meal_item' && p.op === 'update') {
    const meme = x => libre(x) && x.type === 'meal_item' && x.payload.op === 'update' && ((p.uid && x.payload.uid === p.uid) || (p.item_id != null && x.payload.item_id === p.item_id));
    const i = actions.findIndex(meme);
    if (i >= 0) { const b = { ...actions[i], payload: p, created_at: a.created_at }; return { actions: actions.map((x, j) => (j === i ? b : x)), action: b }; }
  }
  return { actions: [...actions, a], action: a };
}

/** Saisie qui remet un aliment retiré (« Annuler ») : nouvel ajout de l'appli, mêmes quantités ou mêmes valeurs. */
export function remise(it, date, meal, uid, N) {
  const q = { amount: it.amount, serving_name: it.serving_name ?? null, serving_qty: it.serving_qty ?? null, label: it.name };
  if (typeof it.food_id === 'number' && it.amount) return { op: 'add', uid, date, meal, food_id: it.food_id, ...q };
  const f = it.food_id != null && it.amount && N ? aliment(N, it.food_id) : null;  // produit Yazio choisi ici (D88)
  if (f) return { op: 'add', uid, date, meal, ...refAliment(f), ...q };
  const p = { op: 'add', uid, date, meal, name: it.name, kcal: it.kcal ?? 0, label: it.name };
  for (const c of ['protein_g', 'carb_g', 'fat_g', 'fiber_g']) if (it[c] != null) p[c] = it[c];
  if (it.amount) p.amount = it.amount;
  return p;
}

// ---------- écrans ----------
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
export function titreJour(date, T) {
  const d = jour(date), base = `${d.getDate()} ${MOIS[d.getMonth()]}`;
  const k = Math.round((d - jour(T)) / 864e5);
  return k === 0 ? `Aujourd’hui, ${base}` : k === -1 ? `Hier, ${base}` : k === 1 ? `Demain, ${base}` : `${JOURS[d.getDay()]} ${base}`;
}
const attenteTxt = a => (a === 'a_envoyer' ? 'pas encore envoyé' : 'envoyé, pas encore pris en compte');

function anneau(d) {
  const R = 62, C = 2 * Math.PI * R, t = restant(d), e = d.eaten ? d.eaten.kcal : null;
  const f = part(e, d.target && d.target.kcal) ?? 0;
  const dit = e == null ? 'rien de saisi' : `${kc(e)} kcal mangées`;
  const aria = t ? `${dit} sur ${kc(d.target.kcal)} ; ${kc(t.v)} ${t.lib}` : `${dit}, objectif non calculé`;
  return `<div class="al-anneau"><div class="al-cote"><b>${kc(e)}</b><span>mangé</span></div>` +
    `<div class="al-rond" role="img" aria-label="${esc(aria)}"><svg viewBox="0 0 150 150" aria-hidden="true"><circle cx="75" cy="75" r="${R}" class="al-fondr"/>` +
    (f > 0 ? `<circle cx="75" cy="75" r="${R}" class="${t && t.depasse ? 'al-trop' : 'al-plein'}" stroke-dasharray="${(C * f).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 75 75)"/>` : '') +
    `</svg><div class="al-centre${t && t.depasse ? ' trop' : ''}">${t ? `<b>${kc(t.v)}</b><span>${t.lib}</span>` : '<b>—</b><span>objectif non calculé</span>'}</div></div>` +
    `<div class="al-cote"><b>${d.target ? kc(d.target.kcal) : '—'}</b><span>objectif</span></div></div>`;
}
function jauges(d) {
  const t = d.target, e = d.eaten || {};
  return '<div class="al-macros">' + [['Protéines', 'protein_g', 'pro'], ['Glucides', 'carb_g', 'glu'], ['Lipides', 'fat_g', 'lip']].map(([lib, k, cl]) => {
    const v = d.eaten ? e[k] : null, o = t ? t[k] : null, p = part(v, o);
    return `<div class="al-mac"><span>${lib}</span><b>${g0(v)}<small>${o ? ` / ${g0(o)} g` : ' g'}</small></b><div class="jauge" aria-hidden="true"><i class="al-${cl}" style="width:${((p ?? 0) * 100).toFixed(1)}%"></i></div></div>`;
  }).join('') + '</div>';
}
function eau(d) {
  const ml = d.water_ml || 0, t = d.target ? d.target.water_ml : null;
  const cible = t || 2000, max = Math.max(cible, ml), f = Math.min(1, ml / max);
  const reperes = Array.from({ length: Math.floor(max / 500) }, (_, i) => (i + 1) * 500).filter(v => v < max);
  return `<div class="al-eau"><div><span class="m">Eau</span><b>${litres(d.water_ml ?? 0)}${t != null ? ` <small>/ ${litres(t)}</small>` : ''}</b>${d.eauAttente ? `<span class="enatt">${attenteTxt(d.eauAttente)}</span>` : ''}</div>` +
    `<div class="al-verres" aria-hidden="true"><i style="width:${(f * 100).toFixed(1)}%"></i>${reperes.map(v => `<u style="left:${(v / max * 100).toFixed(1)}%"></u>`).join('')}</div>` +
    `<div class="al-pm"><button type="button" class="btn btn-secondaire" data-act="al-eau" data-d="-1" aria-label="Retirer un verre de 250 ml"${ml <= 0 ? ' disabled' : ''}>−</button><button type="button" class="btn btn-secondaire" data-act="al-eau" data-d="1" aria-label="Ajouter un verre de 250 ml">+</button></div></div>`;
}
function valeurTerme(x) {
  const v = x.value;
  if (v == null) return '—';
  if (typeof v === 'string') return esc(v);
  const signe = u => `${v > 0 ? '+' : v < 0 ? '−' : ''}${nf(Math.abs(v), Number.isInteger(v) ? 0 : 1)} ${u}`;
  switch (x.unit) {
    case '%': return signe('%');
    case 'points': return signe(Math.abs(v) > 1 ? 'points' : 'point');
    case 'kg': return `${nf(v, 1)} kg`;
    case null: case undefined: case '': return `× ${nf(v, 2)}`;
    default: return `${nf(v)} ${esc(x.unit)}`;
  }
}
export function pourquoi(d) {
  const t = d.target;
  if (!t) return '';
  if (!d.why || !(d.why.terms || []).length) return '<p class="m al-why">Le détail du calcul de ce jour n’est pas encore arrivé sur le téléphone.</p>';
  const T = d.why.terms, en = T.find(x => x.key === 'energy'), rep = new Set(['g', 'ml']);
  const ligne = (x, src) => `<tr><td>${esc(x.label)}<small>${esc(src)}</small></td><td>${valeurTerme(x)}</td></tr>`;
  const energie = T.filter(x => x !== en && !rep.has(x.unit || '')), macros = T.filter(x => rep.has(x.unit || ''));
  return '<div class="al-why" role="region" aria-label="Calcul de l’objectif du jour"><table>' +
    energie.map(x => ligne(x, (SOURCE_TERME[x.source] || x.source || '') + (x.note ? ' · ' + x.note : ''))).join('') +
    `<tr class="tot"><td>Objectif d’énergie${en && en.note ? `<small>${esc(en.note)}</small>` : ''}</td><td>${kc(t.kcal)} kcal</td></tr></table>` +
    (macros.length ? '<table>' + macros.map(x => ligne(x, x.note || SOURCE_TERME[x.source] || '')).join('') + '</table>' : '') +
    (d.why.notes || []).filter(n => !n.startsWith('Aucune phase choisie')).map(n => `<p class="m">${esc(n)}</p>`).join('') + '</div>';
}
function bandeauJour(d, st) {
  const t = d.target;
  const ss = (d.sessions || []).map(s => `<span><b>${esc(s.title)}</b><small>${s.duration_s ? ` · ${Math.round(s.duration_s / 60)} min` : ''}${s.kcal ? ` · ${kc(s.kcal)} kcal` : ''}</small> ${s.status === 'done' ? '<i class="okc" aria-label="faite">✓</i>' : '<small>prévue</small>'}</span>`).join('');
  return `<div class="al-band"><span class="al-chip ${t ? t.day_type : 'rest'}">${t ? TYPE_JOUR[t.day_type] || t.day_type : 'Jour'}</span><div class="al-sess">${ss || '<span class="m">Aucune séance</span>'}</div></div>` +
    (t ? `<button type="button" class="btn btn-discret al-whyb" data-act="al-why" aria-expanded="${st.pourquoi ? 'true' : 'false'}">${st.pourquoi ? '▾' : '▸'} Pourquoi ${kc(t.kcal)} kcal ?</button>` + (st.pourquoi ? pourquoi(d) : '') : '');
}
function ligneItem(it, m) {
  const cle = it.id != null ? `data-id="${it.id}"` : `data-uid="${esc(it.uid)}"`;
  return `<li><button type="button" data-act="al-item" data-m="${m}" ${cle} aria-haspopup="dialog"><span class="n">${esc(it.name)}${it.attente ? `<small class="enatt"> · ${attenteTxt(it.attente)}</small>` : ''}</span><span class="q">${esc(quantite(it))}</span><span class="k">${kc(it.kcal)}</span></button></li>`;
}
function repas(d) {
  return REPAS.map(m => {
    const L = d.meals[m] || [], k = L.reduce((a, x) => a + (x.kcal || 0), 0);
    const pgl = c => g0(L.reduce((a, x) => a + (x[c] || 0), 0));
    return `<section class="al-repas" aria-label="${REPAS_LIB[m]}"><div class="al-rh"><h3>${REPAS_LIB[m]}</h3>${L.length ? `<b>${kc(k)}<small> kcal</small></b>` : '<small class="m">rien pour l’instant</small>'}</div>` +
      (L.length ? `<ul class="al-items">${L.map(x => ligneItem(x, m)).join('')}</ul><div class="m al-pgl">P ${pgl('protein_g')} g · G ${pgl('carb_g')} g · L ${pgl('fat_g')} g</div>` : '<p class="m al-vide">Rien de saisi.</p>') +
      `<button type="button" class="btn btn-secondaire al-aj" data-act="al-ajout" data-m="${m}" aria-haspopup="dialog">+ Ajouter</button></section>`;
  }).join('');
}

export function vueJour(N, st, T) {
  const D = N.days, i = Math.max(0, D.findIndex(x => x.date === st.date)), d = D[i];
  if (!d) return '<p class="m">Aucun jour disponible pour l’instant.</p>';
  let h = `<div class="al-nav"><button type="button" class="al-fl" data-act="al-j" data-d="${i > 0 ? D[i - 1].date : ''}" aria-label="Jour précédent"${i > 0 ? '' : ' disabled'}>‹</button>` +
    `<div class="al-t"><b>${titreJour(d.date, T)}</b>${d.date !== T && D.some(x => x.date === T) ? `<button type="button" class="btn btn-discret btn-petit" data-act="al-j" data-d="${T}">Aujourd’hui</button>` : ''}</div>` +
    `<button type="button" class="al-fl" data-act="al-j" data-d="${i < D.length - 1 ? D[i + 1].date : ''}" aria-label="Jour suivant"${i < D.length - 1 ? '' : ' disabled'}>›</button></div>`;
  if (d.absent) h += '<p class="m al-note" role="note">Objectif pas encore calculé pour ce jour : il arrivera à la prochaine mise à jour. Les aliments ajoutés ici sont gardés.</p>';
  h += `<section class="al-resume" aria-label="Résumé du jour">${anneau(d)}${jauges(d)}${eau(d)}${bandeauJour(d, st)}`;
  if (!d.logged) h += '<p class="m al-note" role="note">Journée non saisie : elle est exclue des moyennes et des tendances (jamais comptée à 0).</p>';
  const passe = !T || d.date < T;  // journée en cours ou à venir : pas d'écart à l'objectif, elle n'est pas finie
  const ph = passe ? (d.analysis || []).filter(a => a !== 'Jour non saisi.') : [];
  if (passe && (d.warnings || []).length) h += `<ul class="al-ana warn">${d.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>`;
  if (ph.length) h += `<ul class="al-ana">${ph.map(a => `<li>${esc(a)}</li>`).join('')}</ul>`;
  return h + `</section>${repas(d)}`;
}

function graphe(days) {
  const W = 358, H = 150, b = 18, n = days.length, pas = (W - 8) / n, bw = Math.max(3, Math.min(22, pas * 0.68));
  const max = Math.max(1, ...days.map(x => Math.max(x.kcal || 0, x.target_kcal || 0))) * 1.08;
  const y = v => (H - b) - v / max * (H - b - 6);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Apport d’énergie par jour face à l’objectif ; jours non saisis hachurés"><defs><pattern id="al-hach" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" class="al-hf"/><line x1="0" y1="0" x2="0" y2="5" class="al-hl"/></pattern></defs>`;
  days.forEach((x, k) => {
    const cx = 4 + pas * k + pas / 2, x0 = cx - bw / 2;
    if (x.logged && x.kcal != null) s += `<rect x="${x0.toFixed(1)}" y="${y(x.kcal).toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - b - y(x.kcal)).toFixed(1)}" rx="2" class="al-b ${bande(x.kcal, x.target_kcal) || 'in'}"/>`;
    else if (x.target_kcal) s += `<rect x="${x0.toFixed(1)}" y="${y(x.target_kcal).toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - b - y(x.target_kcal)).toFixed(1)}" rx="2" fill="url(#al-hach)"/>`;
    if (x.target_kcal) s += `<rect x="${(x0 - 1).toFixed(1)}" y="${(y(x.target_kcal) - 1).toFixed(1)}" width="${(bw + 2).toFixed(1)}" height="2.5" class="al-obj"/>`;
    if (n <= 7 || k % 7 === 0 || k === n - 1) s += `<text x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle">${jour(x.date).getDate()}/${jour(x.date).getMonth() + 1}</text>`;
  });
  return s + `<line x1="0" x2="${W}" y1="${H - b}" y2="${H - b}" class="gr"/></svg>`;
}
export function vueTendances(N, st) {
  const T = N.trends;
  if (!T) return '<p class="m">Tendances pas encore disponibles.</p>';
  const w = st.fen === '28' ? '28' : '7', s = T[`summary_${w}`], days = T.days.slice(-(+w));
  const off = s.days - s.days_logged;
  const tu = (n, v, sous) => `<div class="tu"><div class="n">${n}</div><b>${v}</b><div class="s">${sous}</div></div>`;
  let h = `<div class="seg al-fen" role="group" aria-label="Fenêtre">${['7', '28'].map(k => `<button type="button" data-act="al-fen" data-f="${k}" class="${k === w ? 'on' : ''}" aria-pressed="${k === w}">${k} jours</button>`).join('')}</div>`;
  h += '<div class="tuiles">' +
    tu('Jours saisis', `${s.days_logged} / ${s.days}`, off ? `${off} non saisi${off > 1 ? 's' : ''}, exclus des moyennes` : 'aucun trou') +
    tu('Énergie moyenne', s.avg ? `${kc(s.avg.kcal)}<small>kcal</small>` : '—', s.target_avg ? `objectif ${kc(s.target_avg.kcal)} kcal` : 'objectif non calculé') +
    tu('Protéines moyennes', s.avg ? `${g0(s.avg.protein_g)}<small>g</small>` : '—', s.target_avg ? `objectif ${g0(s.target_avg.protein_g)} g` : '—') +
    tu('Énergie dans la cible', s.compared_days ? `${s.in_target.kcal} / ${s.compared_days}` : '—', s.compared_days ? `± 10 % · ${s.below_target.kcal} en dessous` : 'aucun jour comparable') + '</div>';
  if (!s.days_logged) h += '<p class="m al-note">Aucun jour saisi sur la fenêtre : rien à comparer. Les journées s’ajoutent dans « Jour » ou arrivent par la synchro Yazio.</p>';
  else h += `<div class="al-graphe">${graphe(days)}</div><div class="zl"><span><i class="al-in"></i>± 10 % de l’objectif</span><span><i class="al-above"></i>au-dessus</span><span><i class="al-below"></i>en dessous</span><span><i class="al-hi"></i>non saisi</span><span><i class="al-ob"></i>objectif</span></div>`;
  const A = T.analysis || [], i28 = A.findIndex(a => a.startsWith('28 derniers jours')), L = i28 < 0 ? A : w === '7' ? A.slice(0, i28) : A.slice(i28);
  if (L.length) h += `<ul class="al-ana">${L.map(a => `<li>${esc(a)}</li>`).join('')}</ul>`;
  const G = (T.gaps || []).filter(g => days.length && g.to >= days[0].date);
  if (G.length) h += `<p class="m">Non saisis : ${G.map(g => g.days > 1 ? `du ${jour(g.from).getDate()}/${jour(g.from).getMonth() + 1} au ${jour(g.to).getDate()}/${jour(g.to).getMonth() + 1}` : `le ${jour(g.from).getDate()}/${jour(g.from).getMonth() + 1}`).join(', ')}.</p>`;
  return h;
}

export function vueAlim(N, st, T, { dicter = '', yazio = '' } = {}) {
  if (!N) return '<p class="m">L’alimentation n’est pas encore disponible. Elle apparaîtra à une prochaine mise à jour.</p>';
  if (N.erreur) return `<div class="alerte" role="alert"><b>${esc(N.erreur)}</b></div>`;
  const ph = N.phase || {};
  let h = `<h2>Alimentation<small>${esc(PHASE_LIB[ph.kind] || ph.kind || '')}${ph.assumed ? ' (par défaut)' : ''}</small></h2>`;
  h += `<div class="ong" role="tablist" aria-label="Alimentation">${[['jour', 'Jour'], ['tend', 'Tendances']].map(([k, l]) => `<button type="button" role="tab" data-act="al-ong" data-o="${k}" aria-selected="${st.onglet === k}" tabindex="${st.onglet === k ? 0 : -1}" class="${st.onglet === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  if (N.attente) h += `<p class="m al-att" role="status">${N.attente} saisie${N.attente > 1 ? 's' : ''} d’alimentation pas encore prise${N.attente > 1 ? 's' : ''} en compte (affichée${N.attente > 1 ? 's' : ''} ici en attendant).</p>`;
  h += yazio + (st.onglet === 'tend' ? '' : dicter);
  return h + `<div class="al">${st.onglet === 'tend' ? vueTendances(N, st) : vueJour(N, st, T)}</div>`;
}

// ---------- fenêtre de saisie ----------
// st : {date, meal, q, food (id) | rapide, cible (aliment édité : {id|uid}), unite ('' = g/ml, sinon nom de portion),
//       qte (texte), champs rapides : nom, kcal, p, g, l}
export const lireNombre = v => { const n = parseFloat(String(v ?? '').replace(',', '.').replace(/\s/g, '')); return Number.isFinite(n) ? n : null; };
/** Aliment par identifiant : numéro du PC, ou « yz:<produit> » pour un produit Yazio choisi sur ce téléphone (D88),
 * retrouvé aussi une fois arrivé au catalogue de l'instantané sous son numéro. */
export function aliment(N, id) {
  if (id == null || !N) return null;
  const F = N.foods || [];
  return F.find(f => f.id === id) || (typeof id === 'string' ? F.find(f => cleAliment(f) === id) : null) || null;
}
const foodDe = aliment;
/** Référence d'un aliment dans une saisie : son numéro, ou la fiche que le PC créera (produit Yazio, ou aliment de
 * la base ouverte / partagé, D94 : mêmes valeurs que celles affichées ici). */
export function refAliment(f) {
  if (typeof f.id === 'number') return { food_id: f.id };
  const { yz, ref, name, producer, unit, kcal, protein_g, carb_g, fat_g, fiber_g, servings } = f;
  const fiche = { name, producer: producer ?? null, unit, kcal, protein_g: protein_g ?? null, carb_g: carb_g ?? null, fat_g: fat_g ?? null, fiber_g: fiber_g ?? null, servings: servings || [] };
  return yz ? { yazio_food: { yz, ...fiche } } : { catalog_food: { ref, ...fiche } };
}

const SOURCE_LIB = { ciqual: 'Ciqual', off: 'Open Food Facts' };
const sousAliment = f => `${f.partage ? 'partagé · ' : ''}${f.producer ? f.producer + ' · ' : SOURCE_LIB[f.src] ? SOURCE_LIB[f.src] + ' · ' : ''}${kc(f.kcal)} kcal / 100 ${f.unit === 'ml' ? 'ml' : 'g'}`;
export const MAX_HISTO = 15, MAX_PARTAGE = 8, MAX_TOTAL = 40;

/** Source du champ « Rechercher un aliment » (composant commun). Champ vide : les aliments les plus utilisés (à
 * défaut, les aliments partagés). Sinon, dans l'ordre (D94) : (1) l'historique, (2) les aliments partagés par un
 * autre profil, (3) la base embarquée (Ciqual et Open Food Facts courants), (4) la base complète du serveur quand il
 * répond ; chaque groupe classé comme partout, sans doublon. « Saisie rapide « … » » quand aucun nom ne correspond
 * exactement. `ext` : { base: résultat de base-aliments.chercher pour q ou null, baseEtat: '' | 'charge' | 'erreur',
 * enLigne: { etat: 'charge' | 'ok' | 'erreur', items } ou null }. Les éléments hors catalogue portent leur fiche `f`. */
export function sourceAliments(N, q, ext = {}) {
  const F = N.foods || [], t = String(q || '').trim();
  const H = F.filter(f => !f.partage), P = F.filter(f => f.partage);
  const opts = { libelle: f => f.name, texte: f => `${f.name} ${f.producer || ''}` };
  const item = f => ({ id: f.id, lib: f.name, sous: sousAliment(f), ...(typeof f.id === 'number' || aliment(N, f.id) ? {} : { f }) });
  if (!mots(t).length) {
    const r = rechercher(H.length ? H : P, t, { ...opts, vide: 25, max: 30 });
    return {
      ...r, titre: H.length ? 'Habituels' : P.length ? 'Aliments partagés' : '', items: r.items.map(item),
      vide: 'Aucun aliment enregistré pour l’instant : tape son nom pour le chercher, ou fais une saisie rapide.',
      creer: n => `Saisie rapide « ${n} »`,
    };
  }
  const rh = rechercher(H, t, { ...opts, max: MAX_HISTO }), rp = rechercher(P, t, { ...opts, max: MAX_PARTAGE });
  const vus = new Set([...rh.items, ...rp.items].map(f => cleAliment(f) || f.id)), L = [...rh.items, ...rp.items];
  const ajouter = liste => { for (const f of liste || []) { if (L.length >= MAX_TOTAL) break; const k = cleAliment(f); if (k && !vus.has(k)) { vus.add(k); L.push(f); } } };
  const b = ext.base, e = ext.enLigne;
  ajouter(b && b.items);
  ajouter(e && e.etat === 'ok' ? e.items : null);
  const total = rh.total + rp.total + (b ? b.total : 0);
  const notes = [];
  if (ext.baseEtat === 'charge') notes.push('Chargement de la base d’aliments…');
  if (e && e.etat === 'charge') notes.push('Recherche sur le serveur…');
  return {
    items: L.map(item), autres: Math.max(0, total - L.length), total,
    exact: rh.exact || rp.exact || !!(b && b.exact) || L.some(f => plierR(f.name) === plierR(t)),
    note: notes.join(' '),
    vide: `${notes.length ? notes.join(' ') + ' ' : ''}Aucun aliment ne correspond à « ${t} »${notes.length ? ' pour l’instant' : ''}. Cherche-le dans Yazio, ou fais une saisie rapide avec ses kcal.`,
    creer: n => `Saisie rapide « ${n} »`,
  };
}
/** Quantité saisie → grammes et valeurs ; null si la quantité est invalide. */
export function apercuSaisie(N, st) {
  const f = foodDe(N, st.food), q = lireNombre(st.qte);
  if (!f || q == null || q <= 0 || q > (st.unite ? 100 : 10000)) return null;
  const amount = grammes(f, st.unite || null, q);
  if (amount <= 0 || amount > 10000) return null;
  return { amount, ...valeursAliment(f, amount) };
}
export function texteApercu(N, st) {
  const a = apercuSaisie(N, st), f = foodDe(N, st.food);
  if (!a) return 'Quantité à indiquer';
  return `<b>${kc(a.kcal)} kcal</b> · P ${g0(a.protein_g)} g · G ${g0(a.carb_g)} g · L ${g0(a.fat_g)} g${st.unite ? ` <small>(${nombre(a.amount)} ${f.unit === 'ml' ? 'ml' : 'g'})</small>` : ''}`;
}
export function rapideValide(st) {
  const k = lireNombre(st.kcal);
  const ok = x => x === '' || x == null || ((v => v != null && v >= 0 && v <= 1000)(lireNombre(x)));
  return !!(st.nom || '').trim() && k != null && k >= 0 && k <= 10000 && ok(st.p) && ok(st.g) && ok(st.l);
}
const selRepas = st => `<label for="al-meal">Repas</label><select id="al-meal" data-al="meal">${REPAS.map(m => `<option value="${m}"${m === st.meal ? ' selected' : ''}>${REPAS_LIB[m]}</option>`).join('')}</select>`;

/** Recherche dans toute la base Yazio (D88). mode : 'ok' (appli Android connectée), 'hors' (pas connectée), 'absent'. */
export function blocYazio(st, mode, act = 'al', attr = '') {
  if (mode === 'absent') return '<p class="texte-doux al-yz-note">La recherche dans toute la base Yazio demande l’appli Android.</p>';
  if (mode !== 'ok') return '<p class="texte-doux al-yz-note">Pour chercher dans toute la base Yazio, connecte Yazio dans les réglages. <button type="button" class="btn btn-discret btn-petit" data-act="yz-ouvrir">Réglages</button></p>';
  const y = st.yz || {}, charge = y.etat === 'charge';
  let h = `<button type="button" class="btn btn-secondaire btn-large al-yz-btn" data-act="${act}-yz"${attr}${charge || y.choix ? ' disabled' : ''}>${charge ? 'Recherche dans Yazio…' : 'Chercher dans Yazio'}</button>`;
  if (y.erreur) h += `<p class="alerte" role="alert">${esc(y.erreur)}</p>`;
  if (y.etat === 'ok' && !y.items.length) h += `<p class="texte-doux" role="status">Rien trouvé dans Yazio pour « ${esc(y.q)} ». Essaie un autre mot.</p>`;
  if (y.items && y.items.length) {
    h += `<h4 class="dt-g">Dans Yazio · « ${esc(y.q)} »</h4><ul class="dt-liste al-yz">` + y.items.map(x => `<li class="dt-l"><button type="button" class="dt-ed" data-act="${act}-yz-pick"${attr} data-p="${esc(x.yz)}"${y.choix ? ' disabled' : ''}><span class="n">${esc(x.name)}</span><span class="k">${y.choix === x.yz ? '…' : `${kc(x.kcal)} kcal`}</span><span class="q">${x.producer ? esc(x.producer) + ' · ' : ''}pour 100 ${x.unit}</span></button></li>`).join('') + '</ul>';
  }
  return h;
}

export function fenSaisie(N, st, T, yazio = 'absent') {
  const quand = titreJour(st.date, T);
  const edit = !!st.cible;
  const pied = '<div class="act col">' + (edit ? '<button type="button" class="btn btn-danger btn-large" data-act="al-suppr">Retirer du repas</button>' : '') + '</div>';
  if (st.rapide) {
    const champ = (k, lib, mode) => `<div><label for="al-${k}">${lib}</label><input type="text" id="al-${k}" data-al="${k}" inputmode="${mode}" value="${esc(st[k] ?? '')}" autocomplete="off"></div>`;
    return `<h3 id="fen-titre">${edit ? 'Modifier' : 'Saisie rapide'} · ${REPAS_LIB[st.meal]}</h3><div class="m">${quand}${edit ? '' : ' · aliment absent de la liste'}</div><div class="fm">` +
      `${champ('nom', 'Nom', 'text')}${champ('kcal', 'Énergie (kcal)', 'decimal')}<div class="ln">${champ('p', 'Protéines (g)', 'decimal')}${champ('g', 'Glucides (g)', 'decimal')}${champ('l', 'Lipides (g)', 'decimal')}</div>${selRepas(st)}` +
      `<div class="act col"><button type="button" class="btn btn-principal btn-large" data-act="al-ok"${rapideValide(st) ? '' : ' disabled'}>Enregistrer</button>${edit ? '' : '<button type="button" class="btn btn-secondaire" data-act="al-liste">‹ Retour à la liste</button>'}</div></div>` + pied;
  }
  const f = foodDe(N, st.food);
  if (!f) {
    return `<h3 id="fen-titre">Ajouter · ${REPAS_LIB[st.meal]}</h3><div class="m">${quand}</div>` +
      `<div class="fm">${champ('al-q', { etiquette: 'Rechercher un aliment', placeholder: 'riz, skyr, banane…', valeur: st.q || '', ouvert: true })}</div>` +
      `<div class="act col al-yz-bloc">${blocYazio(st, yazio)}</div>` +
      `<div class="act col"><button type="button" class="btn btn-secondaire btn-large" data-act="al-rapide">Saisie rapide (nom et kcal)</button></div>`;
  }
  const u = f.unit === 'ml' ? 'ml' : 'g';
  const unites = [['', u], ...(f.servings || []).map(s => [s.name, `${portionLib(s.name)} · ${nombre(s.amount)} ${u}`])];
  return `<h3 id="fen-titre">${esc(f.name)}</h3><div class="m">${quand} · ${f.producer ? esc(f.producer) + ' · ' : ''}${kc(f.kcal)} kcal / 100 ${u}</div><div class="fm">` +
    (unites.length > 1 ? `<label>Unité</label><div class="seg al-un" role="group" aria-label="Unité">${unites.map(([k, l]) => `<button type="button" data-act="al-unite" data-u="${esc(k)}" class="${k === (st.unite || '') ? 'on' : ''}" aria-pressed="${k === (st.unite || '')}">${esc(l)}</button>`).join('')}</div>` : '') +
    `<label for="al-qte">Quantité${st.unite ? '' : ` (${u})`}</label><div class="al-qte"><button type="button" class="btn btn-secondaire" data-act="al-pm" data-d="-1" aria-label="Moins">−</button><input type="text" id="al-qte" data-al="qte" inputmode="decimal" value="${esc(st.qte ?? '')}" autocomplete="off"><button type="button" class="mu-pm pl" data-act="al-pm" data-d="1" aria-label="Plus">+</button></div>` +
    `<div class="al-ap" id="al-ap" role="status">${texteApercu(N, st)}</div>${selRepas(st)}` +
    `<div class="act col"><button type="button" class="btn btn-principal btn-large" data-act="al-ok"${apercuSaisie(N, st) ? '' : ' disabled'}>Enregistrer</button>${edit ? '' : '<button type="button" class="btn btn-secondaire" data-act="al-liste">‹ Autre aliment</button>'}</div></div>` + pied;
}

/** Pas du « − / + » : 10 g ou 10 ml, une demi-portion. */
export function pasQte(st, sens) {
  const q = lireNombre(st.qte) ?? 0, p = st.unite ? 0.5 : 10;
  const k = q / p + 1e-9 * sens, v = Math.max(0, (sens > 0 ? Math.floor(k) + 1 : Math.ceil(k) - 1) * p);  // cran suivant de la grille
  return String(Math.round(v * 10) / 10).replace('.', ',');
}
/** État de départ de la fenêtre pour un aliment choisi : dernière quantité utilisée, sinon une portion, sinon 100. */
export function choixAliment(N, st, id) {
  const f = foodDe(N, id); if (!f) return st;
  const l = f.last, s = (f.servings || [])[0];
  let unite = '', qte = '100';
  if (l && l.serving_name && (f.servings || []).some(x => x.name === l.serving_name)) { unite = l.serving_name; qte = String(l.serving_qty ?? 1); }
  else if (l && l.amount) qte = String(l.amount);
  else if (s) { unite = s.name; qte = '1'; }
  return { ...st, food: id, rapide: false, unite, qte: qte.replace('.', ',') };
}
/** Fenêtre d'édition d'un aliment du jour. */
export function etatEdition(N, it, date, meal) {
  const cible = it.id != null ? { id: it.id, uid: it.uid || null } : { id: null, uid: it.uid };
  if (it.food_id != null && foodDe(N, it.food_id)) {
    const unite = it.serving_name && (foodDe(N, it.food_id).servings || []).some(x => x.name === it.serving_name) ? it.serving_name : '';
    return { date, meal, cible, food: it.food_id, rapide: false, unite, qte: String(unite ? it.serving_qty ?? 1 : it.amount ?? '').replace('.', ',') };
  }
  const t = v => (v == null ? '' : String(v).replace('.', ','));
  return { date, meal, cible, rapide: true, nom: it.name, kcal: t(it.kcal), p: t(it.protein_g), g: t(it.carb_g), l: t(it.fat_g), food_id: it.food_id ?? null, amount: it.amount ?? null };
}
/** Payload de l'action `meal_item` à partir de la fenêtre ; null si la saisie est incomplète. */
export function payloadSaisie(N, st, uid) {
  const base = st.cible ? { op: 'update', ...(st.cible.id != null ? { item_id: st.cible.id } : {}), ...(st.cible.uid ? { uid: st.cible.uid } : {}), meal: st.meal }
    : { op: 'add', uid, date: st.date, meal: st.meal };
  if (st.rapide) {
    if (!rapideValide(st)) return null;
    const p = { ...base, name: st.nom.trim(), kcal: lireNombre(st.kcal), label: st.nom.trim() };
    for (const [k, c] of [['p', 'protein_g'], ['g', 'carb_g'], ['l', 'fat_g']]) { const v = lireNombre(st[k]); if (v != null) p[c] = v; }
    return p;
  }
  const a = apercuSaisie(N, st), f = foodDe(N, st.food);
  if (!a) return null;
  const p = { ...base, amount: a.amount, serving_name: st.unite || null, serving_qty: st.unite ? lireNombre(st.qte) : null, label: f.name };
  if (!st.cible) Object.assign(p, refAliment(f));
  return p;
}
