// Champ de recherche avec suggestions (combobox), commun à toutes les listes longues du téléphone : exercices de muscu,
// aliments. Mêmes règles que le PC (frontend/src/lib/recherche.ts) : sans accents ni casse, sur tous les mots,
// classement « commence par » puis « début de mot » puis le reste ; à égalité, ordre de la source (habituels et
// récents d'abord). Fonctions pures en tête (tests/recherche.test.mjs), puis rendu HTML et gestion des événements par
// délégation : les vues sont reconstruites en innerHTML, le composant n'a donc aucun état attaché au DOM.

/** Minuscules sans accents, œ → oe, ponctuation et _ → espace : « pates » trouve « Pâtes », « devel » « Développé ». */
export const plier = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/[^a-z0-9]+/g, ' ').trim();
export const mots = q => plier(q).split(' ').filter(Boolean);

/** Chaque mot de la requête figure dans le texte (requête vide : tout correspond). */
export function correspond(texte, q) { const h = plier(texte); return mots(q).every(m => h.includes(m)); }

/** Rang d'un libellé : 0 commence par la requête, 1 tous les mots en début de mot, 2 le reste. */
export function rang(libelle, q) {
  const l = plier(libelle), p = plier(q);
  if (p && l.startsWith(p)) return 0;
  const debuts = l.split(' ');
  return mots(q).every(m => debuts.some(d => d.startsWith(m))) ? 1 : 2;
}

/** Filtre et classe `items` (déjà dans l'ordre de préférence). Champ vide : les `vide` premiers ; sinon au plus `max`.
 * Rend { items, autres (non affichés), total, exact (un libellé égale la requête) }. */
export function rechercher(items, q, { libelle, texte = libelle, vide = 8, max = 30 }) {
  if (!mots(q).length) return { items: items.slice(0, vide), autres: Math.max(0, items.length - vide), total: items.length, exact: false };
  const pq = plier(q);
  const ok = items.map((x, i) => ({ x, i })).filter(({ x }) => correspond(texte(x), q));
  ok.sort((a, b) => rang(libelle(a.x), q) - rang(libelle(b.x), q) || a.i - b.i);
  return { items: ok.slice(0, max).map(e => e.x), autres: Math.max(0, ok.length - max), total: ok.length, exact: ok.some(({ x }) => plier(libelle(x)) === pq) };
}

/** Liste sans doublon (première occurrence gardée). */
export function sansDoublon(items, cle) { const vus = new Set(); return items.filter(x => { const k = cle(x); if (vus.has(k)) return false; vus.add(k); return true; }); }

/** Effet d'une touche (même table que le PC) : flèches (ouvrent, puis bouclent), Début / Fin, Entrée choisit l'option
 * active, Échap ferme la liste puis vide le champ, Tab ferme sans choisir. `n` = options choisissables. */
export function touche(key, e) {
  switch (key) {
    case 'ArrowDown': if (!e.ouvert) return { type: 'ouvrir', actif: e.n ? 0 : -1 }; return e.n ? { type: 'deplacer', actif: (e.actif + 1) % e.n } : { type: 'rien' };
    case 'ArrowUp': if (!e.ouvert) return { type: 'ouvrir', actif: e.n ? e.n - 1 : -1 }; return e.n ? { type: 'deplacer', actif: e.actif <= 0 ? e.n - 1 : e.actif - 1 } : { type: 'rien' };
    case 'Home': return e.ouvert && e.n ? { type: 'deplacer', actif: 0 } : { type: 'rien' };
    case 'End': return e.ouvert && e.n ? { type: 'deplacer', actif: e.n - 1 } : { type: 'rien' };
    case 'Enter': return e.ouvert && e.actif >= 0 && e.actif < e.n ? { type: 'choisir', index: e.actif } : { type: 'rien' };
    case 'Escape': if (e.ouvert) return { type: 'fermer' }; return e.requete ? { type: 'vider' } : { type: 'rien' };
    case 'Tab': return e.ouvert ? { type: 'fermer' } : { type: 'rien' };
    default: return { type: 'rien' };
  }
}

// ---------- rendu ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Sources enregistrées par nom : `source(q)` → { titre?, items: [{ id, lib, sous? }], autres, total, exact, creer?,
 * vide, note? } ; `choisir(item)` reçoit l'élément, ou { creer: requête }. */
const SOURCES = new Map();
const etat = new Map();  // nom → { ouvert, actif, n }
export function enregistrer(nom, def) { SOURCES.set(nom, def); }

/** Options choisissables : les éléments, puis « Créer “…” » si la requête n'a pas d'égal exact et que la source
 * accepte la création. */
export function options(r, q) {
  const l = r.items.map(x => ({ ...x }));
  if (r.creer && mots(q).length && !r.exact) l.push({ creer: q.trim(), lib: r.creer(q.trim()) });
  return l;
}

function corps(nom, q, actif) {
  const def = SOURCES.get(nom); if (!def) return { html: '', n: 0 };
  const r = def.source(q), l = options(r, q), id = `cb-${nom}`;
  const opt = (x, i) => `<li role="option" id="${id}-o${i}" data-cb-i="${i}" class="cb-opt${x.creer != null ? ' cb-creer' : ''}${i === actif ? ' actif' : ''}" aria-selected="${i === actif}">` +
    `<b>${esc(x.lib)}</b>${x.sous ? `<small>${esc(x.sous)}</small>` : ''}</li>`;
  const note = !r.items.length ? r.vide  // rien ne correspond : le dire, même si « Créer » est proposé
    : !mots(q).length && r.note ? r.note  // champ vide : dire combien on peut chercher, pas « N autres »
      : r.autres ? `${r.autres} autre${r.autres > 1 ? 's' : ''} : précise la recherche.`
        : (r.note || '');
  return {
    n: l.length,
    html: (r.titre && !mots(q).length && r.items.length ? `<p class="cb-titre" id="${id}-t">${esc(r.titre)}</p>` : '') +
      `<ul role="listbox" id="${id}-l" class="cb-liste" aria-label="${esc(def.etiquette || 'Suggestions')}">${l.map(opt).join('')}</ul>` +
      (note ? `<p class="cb-note">${esc(note)}</p>` : ''),
  };
}

/** HTML du champ. `ouvert` : liste affichée en permanence (fenêtre dont elle est le contenu, ex. aliments) ; sinon
 * elle s'ouvre au focus et se ferme au choix, à Échap, à Tab ou au clic extérieur. */
export function champ(nom, { etiquette, placeholder = '', valeur = '', ouvert = false }) {
  etat.delete(nom);  // nouveau rendu : aucune option active héritée de l'ancien
  const id = `cb-${nom}`, c = ouvert ? corps(nom, valeur, -1) : { html: '' };
  return `<div class="cb${ouvert ? ' cb-fixe' : ''}" data-cb="${esc(nom)}">` +
    `<label class="cb-lib" for="${id}">${esc(etiquette)}</label>` +
    `<input type="search" id="${id}" role="combobox" aria-autocomplete="list" aria-expanded="${ouvert}" aria-controls="${id}-l" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" value="${esc(valeur)}" placeholder="${esc(placeholder)}">` +
    `<div class="cb-pop" id="${id}-p" aria-live="polite"${ouvert ? '' : ' hidden'}>${c.html}</div></div>`;
}

// ---------- comportement (délégation sur le document) ----------
const racine = t => (t && t.closest ? t.closest('[data-cb]') : null);
const champDe = cb => cb.querySelector('input[role="combobox"]');
const fixe = cb => cb.classList.contains('cb-fixe');
const estOuvert = cb => !cb.querySelector('.cb-pop').hidden;
/** État courant : ouvert lu dans le DOM (une vue reconstruite repart fermée), option active et nombre d'options. */
const lire = cb => { const s = etat.get(cb.dataset.cb), o = estOuvert(cb); return o && s ? { ...s, ouvert: true } : { ouvert: o, actif: -1, n: o ? cb.querySelectorAll('[role="option"]').length : 0 }; };

function afficher(cb, ouvrir, actif = -1) {
  const nom = cb.dataset.cb, inp = champDe(cb), pop = cb.querySelector('.cb-pop');
  const c = corps(nom, inp.value, actif);
  const ouvert = ouvrir || fixe(cb);
  etat.set(nom, { ouvert, actif: actif < c.n ? actif : -1, n: c.n });
  pop.innerHTML = c.html; pop.hidden = !ouvert;
  inp.setAttribute('aria-expanded', String(ouvert));
  majActif(cb);
}
function majActif(cb) {
  const s = etat.get(cb.dataset.cb) || { actif: -1 }, inp = champDe(cb);
  cb.querySelectorAll('[role="option"]').forEach(o => { const on = +o.dataset.cbI === s.actif; o.classList.toggle('actif', on); o.setAttribute('aria-selected', String(on)); if (on) o.scrollIntoView({ block: 'nearest' }); });
  if (s.actif >= 0) inp.setAttribute('aria-activedescendant', `cb-${cb.dataset.cb}-o${s.actif}`); else inp.removeAttribute('aria-activedescendant');
}
function fermer(cb) {
  if (fixe(cb)) { etat.set(cb.dataset.cb, { ...lire(cb), actif: -1 }); majActif(cb); return; }
  const pop = cb.querySelector('.cb-pop');
  pop.hidden = true; champDe(cb).setAttribute('aria-expanded', 'false'); champDe(cb).removeAttribute('aria-activedescendant');
  etat.set(cb.dataset.cb, { ouvert: false, actif: -1, n: 0 });
}
function choisir(cb, i) {
  const nom = cb.dataset.cb, def = SOURCES.get(nom), inp = champDe(cb);
  const l = options(def.source(inp.value), inp.value), x = l[i];
  if (!x) return;
  fermer(cb);
  def.choisir(x.creer != null ? { creer: x.creer } : x);
}
/** Redessine la liste d'un champ affiché (liste fixe ou ouverte) quand sa source a changé sans frappe : données
 * arrivées en différé (base d'aliments chargée, réponse du serveur). L'option active est gardée si elle existe encore. */
export function rafraichir(nom, doc = typeof document !== 'undefined' ? document : null) {
  const cb = doc && [...doc.querySelectorAll('[data-cb]')].find(x => x.dataset.cb === nom);
  if (!cb) return false;
  const s = lire(cb);
  if (!s.ouvert && !fixe(cb)) return false;
  afficher(cb, s.ouvert, s.actif);
  return true;
}
/** Ouvert et pas en liste fixe : le seul combobox qu'un clic extérieur peut fermer. */
const ouvertCourant = () => [...document.querySelectorAll('[data-cb]')].find(cb => !fixe(cb) && estOuvert(cb));

let geste = null;  // clic extérieur en cours : { id, x, y }
export function installer(doc = document) {
  doc.addEventListener('focusin', e => { const cb = racine(e.target); if (cb && e.target === champDe(cb) && !estOuvert(cb)) afficher(cb, true); });
  doc.addEventListener('input', e => {
    const cb = racine(e.target); if (!cb || e.target !== champDe(cb)) return;
    const def = SOURCES.get(cb.dataset.cb); if (def && def.saisie) def.saisie(e.target.value);
    afficher(cb, true, mots(e.target.value).length ? 0 : -1);  // requête tapée : le premier résultat est prêt pour Entrée
  });
  // capture : Échap ferme la liste avant que la fenêtre qui la contient ne se ferme
  doc.addEventListener('keydown', e => {
    const cb = racine(e.target); if (!cb || e.target !== champDe(cb)) return;
    const s = lire(cb);
    const g = touche(e.key, { ouvert: s.ouvert && (!fixe(cb) || s.actif >= 0 || e.key !== 'Escape'), actif: s.actif, n: s.n, requete: e.target.value });
    if (g.type === 'rien') return;
    if (g.type !== 'fermer' || e.key !== 'Tab') e.preventDefault();
    e.stopPropagation();
    if (g.type === 'ouvrir') afficher(cb, true, g.actif);
    else if (g.type === 'deplacer') { etat.set(cb.dataset.cb, { ...s, actif: g.actif }); majActif(cb); }
    else if (g.type === 'choisir') choisir(cb, g.index);
    else if (g.type === 'fermer') fermer(cb);
    else if (g.type === 'vider') { e.target.value = ''; const def = SOURCES.get(cb.dataset.cb); if (def && def.saisie) def.saisie(''); afficher(cb, false); }
  }, true);
  doc.addEventListener('click', e => {
    const o = e.target.closest && e.target.closest('[data-cb] [role="option"]'); if (!o) return;
    choisir(racine(o), +o.dataset.cbI);
  });
  // clic extérieur : ferme seulement si le geste commence et finit hors du composant, même pointeur, sans glissement
  doc.addEventListener('pointerdown', e => {
    const cb = ouvertCourant();
    geste = cb && !cb.contains(e.target) ? { id: e.pointerId, x: e.clientX, y: e.clientY, cb } : null;
  }, true);
  doc.addEventListener('pointercancel', () => { geste = null; }, true);
  doc.addEventListener('pointerup', e => {
    const g = geste; geste = null;
    if (!g || e.pointerId !== g.id || !g.cb.isConnected || g.cb.contains(e.target)) return;
    if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5) fermer(g.cb);
  }, true);
}
