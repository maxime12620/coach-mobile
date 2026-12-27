// Dictée avec IA (D91) : Groq, API compatible OpenAI, clé gratuite propre à l'utilisateur, gardée sur le téléphone.
//   1. transcription du son (Whisper large v3 turbo), quelques noms d'aliments habituels en indice d'orthographe ;
//   2. découpage du texte en aliments par un modèle de langage, sortie JSON contrôlée champ par champ.
// Le résultat prend la forme exacte des lignes de dictee.js (analyser) : la fenêtre « Repas dictés » ne change pas.
// Toute panne (réseau, quota, clé refusée, JSON invalide) se replie sur l'analyse locale du texte.
// Envoyé à Groq : le son, le texte du repas, la liste des aliments (noms, portions). Jamais la clé ailleurs qu'à Groq.
// api.groq.com répond avec les en-têtes CORS (Access-Control-Allow-Origin: *, vérifié le 21/12/2026) : fetch direct,
// dans la PWA comme dans l'appli Android (origine https://localhost). Testé dans tests/ia.test.mjs.
// Par le serveur (D94) : avec le transport serveur, `opts.serveur` (client de js/serveur.js) remplace l'appel direct :
// le serveur appelle Groq avec sa clé (mêmes requêtes, backend/src/coach/services/groq_ia.py) et ajoute à chaque
// aliment hors historique la fiche d'un bon candidat de sa base ouverte (`base`). Aucune clé sur le téléphone.
import { analyser, quantiteDite, estEau, volumeEau } from './dictee.js';
import { plier } from './recherche.js';

export const GROQ = 'https://api.groq.com/openai/v1';
export const MODELE_AUDIO = 'whisper-large-v3-turbo';
// 1er choix : sortie JSON garantie par un schéma (json_schema strict, modèles GPT-OSS chez Groq), raisonnement moyen
// (« low » oubliait la moitié d'un plat composé lors de l'essai réel du 21/12, pour ~1 s de gagné) ; repli si refusé (400/404)
export const MODELES_TEXTE = [
  { id: 'openai/gpt-oss-120b', schema: true },
  { id: 'llama-3.3-70b-versatile', schema: false },
];
export const CREER_CLE = 'https://console.groq.com/keys';
const REPAS = ['breakfast', 'lunch', 'snack', 'dinner'];
export const MAX_ALIMENTS = 150;

export class ErreurIA extends Error { constructor(code, message) { super(message); this.code = code; } }
const MESSAGES = {
  cle: 'Clé Groq refusée : vérifie-la dans Réglages.',
  quota: 'Quota gratuit de Groq atteint pour l’instant.',
  reseau: 'Pas de réseau pour l’IA.',
  serveur: 'Groq ne répond pas correctement pour l’instant.',
  format: 'Réponse de l’IA illisible.',
  taille: 'Enregistrement trop long pour l’IA.',
  modele: 'Modèle de Groq indisponible.',
  absent: 'Pas de clé Groq sur le serveur.',
};
// erreurs du serveur (D94) → mêmes codes que l'appel direct ; le message du serveur est déjà en français
const CODES_SERVEUR = { groq_absent: 'absent', groq_cle: 'cle', groq_quota: 'quota', groq_reseau: 'reseau', groq_serveur: 'serveur', groq_format: 'format', groq_taille: 'taille', groq_modele: 'modele', groq_requete: 'format' };
async function parServeur(f) {
  try { return await f(); }
  catch (e) {
    const code = CODES_SERVEUR[e && e.erreur] || (e && e.code === 0 ? 'reseau' : 'serveur');
    throw new ErreurIA(code, (e && e.erreur && e.message) || (e && e.code === 0 ? e.message : MESSAGES[code]));
  }
}
export const messageIA = e => (e instanceof ErreurIA ? e.message : MESSAGES.serveur);

/** Appel à Groq ; les pannes deviennent des ErreurIA (code + message court, en français). */
async function appel(fetchF, cle, chemin, init = {}, delai = 30000) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, t = ctl ? setTimeout(() => ctl.abort(), delai) : null;
  let r;
  try { r = await fetchF(GROQ + chemin, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${cle}` }, signal: ctl ? ctl.signal : undefined }); }
  catch (e) { throw new ErreurIA('reseau', MESSAGES.reseau); }
  finally { if (t) clearTimeout(t); }
  if (r.status === 401 || r.status === 403) throw new ErreurIA('cle', MESSAGES.cle);
  if (r.status === 429) throw new ErreurIA('quota', MESSAGES.quota);
  if (r.status === 413) throw new ErreurIA('taille', MESSAGES.taille);
  if (r.status === 400 || r.status === 404) throw new ErreurIA('modele', MESSAGES.modele);
  if (!r.ok) throw new ErreurIA('serveur', MESSAGES.serveur);
  try { return await r.json(); } catch (e) { throw new ErreurIA('format', MESSAGES.format); }
}

/** Vérifie la clé (liste des modèles). Rend le nombre de modèles accessibles. */
export async function tester(cle, { fetch: f = globalThis.fetch } = {}) {
  const r = await appel(f, cle, '/models', { method: 'GET' }, 15000);
  return Array.isArray(r && r.data) ? r.data.length : 0;
}

/** Aliments envoyés à l'IA : les plus utilisés, au plus 150 ; id texte (identifiants numériques ou « yz:… »). */
export function alimentsPourIA(foods, n = MAX_ALIMENTS) {
  return (foods || []).filter(f => f && f.id != null && f.name).slice().sort((a, b) => (b.uses || 0) - (a.uses || 0)).slice(0, n)
    .map(f => ({ id: String(f.id), nom: String(f.name).slice(0, 80), unite: f.unit === 'ml' ? 'ml' : 'g', portions: (f.servings || []).slice(0, 6).map(s => s.name) }));
}
/** Indice d'orthographe pour Whisper : quelques noms habituels (le prompt est limité à 224 jetons). */
export function indiceAudio(foods) {
  let s = 'Repas dicté en français :';
  for (const a of alimentsPourIA(foods, 40)) { if (s.length + a.nom.length > 600) break; s += ` ${a.nom},`; }
  return s.replace(/,$/, '.');
}

/** Son → texte. */
export async function transcrire(cle, blob, { fetch: f = globalThis.fetch, foods = [], nom = 'repas.webm', serveur = null, indice = null } = {}) {
  if (serveur) {
    const t = await parServeur(() => serveur.iaTranscrire(blob, nom, indice || indiceAudio(foods)));
    if (typeof t !== 'string') throw new ErreurIA('format', MESSAGES.format);
    return t.trim();
  }
  const fd = new FormData();
  fd.append('file', blob, nom);
  fd.append('model', MODELE_AUDIO);
  fd.append('language', 'fr');
  fd.append('response_format', 'json');
  fd.append('temperature', '0');
  const p = indice || indiceAudio(foods); if (p) fd.append('prompt', p);
  const r = await appel(f, cle, '/audio/transcriptions', { method: 'POST', body: fd }, 60000);
  if (!r || typeof r.text !== 'string') throw new ErreurIA('format', MESSAGES.format);
  return r.text.trim();
}

export const CONSIGNE = [
  'Tu extrais les aliments d’un repas dicté en français (texte transcrit d’un enregistrement, avec ses hésitations).',
  'Réponds uniquement par un objet JSON {"aliments": [...]}. Chaque élément :',
  '- texte : le morceau de phrase qui cite l’aliment ;',
  '- aliment_id : l’id d’un aliment de la liste fournie quand c’est clairement lui (préférer ces aliments déjà mangés), sinon null ;',
  '- nom : nom court de l’aliment ;',
  '- quantite : nombre (« un », « une » = 1, « deux » = 2, « un demi » = 0.5), ou null si aucune quantité n’est dite ;',
  '- unite : "g", "ml", le nom exact d’une portion de l’aliment (ex. "slice", "piece"), ou le mot dit ("tasse", "tranche", "pot", "cuillère à soupe"), ou null ;',
  '- repas : "breakfast", "lunch", "snack", "dinner", ou null si rien ne l’indique ;',
  '- jour : 0 pour aujourd’hui, -1 pour hier, -2 pour avant-hier.',
  'Règles : ignore l’enrobage (lieu, « au restaurant », « en entrée », « en plat », verbes, hésitations) ;',
  '« avec », « et », « puis » séparent deux aliments. Un plat composé se décompose TOUJOURS en deux éléments :',
  'tartine, toast ou sandwich de X → (1) le pain : le pain le plus courant de la liste, quantite = nombre de tartines, unite = sa portion tranche ("slice") ou "tartine" ;',
  '(2) X : l’aliment de la liste qui correspond (« chèvre » → la bûche de chèvre, par exemple), sinon aliment_id null avec son nom, quantite null.',
  'Tasse, bol ou verre de X → X, quantite = nombre de tasses, unite = "tasse" (ou "bol", "verre"). Un aliment sans quantité dite (« du chocolat en poudre ») : quantite null, unite null.',
  'Exemple : « deux tartines de cancoillotte » → {nom pain…, quantite 2, unite "slice"} puis {aliment_id null, nom "cancoillotte", quantite null, unite null}.',
  'L’eau seule : nom "eau". N’invente aucun aliment qui n’a pas été dit ; chaque aliment dit apparaît une fois (deux fois pour un plat composé).',
  'Heures dites : avant 11 h 45 petit-déjeuner, avant 16 h déjeuner, avant 18 h en-cas, ensuite dîner.',
].join('\n');

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['aliments'],
  properties: { aliments: { type: 'array', items: { type: 'object', additionalProperties: false,
    required: ['texte', 'aliment_id', 'nom', 'quantite', 'unite', 'repas', 'jour'],
    properties: {
      texte: { type: 'string' }, aliment_id: { type: ['string', 'null'] }, nom: { type: 'string' },
      quantite: { type: ['number', 'null'] }, unite: { type: ['string', 'null'] },
      repas: { type: ['string', 'null'], enum: [...REPAS, null] }, jour: { type: 'integer' },
    } } } },
};
const local = d => {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Texte → sortie brute de l'IA (objet JSON lu, non validé). */
export async function extraire(cle, texte, { fetch: f = globalThis.fetch, foods = [], maintenant = new Date(), serveur = null } = {}) {
  // liste compacte (« 6: Pain de mie complet (g, slice) ») : moins de jetons, le quota gratuit se compte en jetons par minute
  const liste = alimentsPourIA(foods).map(a => `${a.id}: ${a.nom} (${[a.unite, ...a.portions].join(', ')})`);
  if (serveur) return parServeur(() => serveur.iaExtraire({ texte, maintenant: local(maintenant), aliments: liste }));
  const contenu = JSON.stringify({ maintenant: local(maintenant), texte, aliments_deja_manges: liste });
  let derniere = null;
  for (const m of MODELES_TEXTE) {
    const corps = {
      model: m.id, temperature: 0, max_completion_tokens: 2000,
      messages: [{ role: 'system', content: CONSIGNE }, { role: 'user', content: contenu }],
      response_format: m.schema ? { type: 'json_schema', json_schema: { name: 'repas', strict: true, schema: SCHEMA } } : { type: 'json_object' },
      ...(m.schema ? { reasoning_effort: 'medium' } : {}),
    };
    let r;
    try { r = await appel(f, cle, '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) }, 30000); }
    catch (e) { if (e.code === 'modele') { derniere = e; continue; } throw e; }  // modèle retiré ou schéma refusé : modèle suivant
    const txt = r && r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content;
    try { return JSON.parse(String(txt || '').replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch (e) { throw new ErreurIA('format', MESSAGES.format); }
  }
  throw derniere || new ErreurIA('modele', MESSAGES.modele);
}

const chaine = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const borne = (v, max) => (v == null ? null : typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);
/** Fiche d'aliment proposée par le serveur (base ouverte, D94) → aliment de l'appli, ou null si douteuse. */
export function ficheBase(b) {
  if (!b || typeof b !== 'object' || typeof b.ref !== 'string' || !/^(off|ciqual):[A-Za-z0-9]{1,40}$/.test(b.ref)) return null;
  const name = chaine(b.name, 300); if (!name) return null;
  const v = {};
  for (const k of ['kcal', 'protein_g', 'carb_g', 'fat_g', 'fiber_g']) { v[k] = borne(b[k], 1000); if (v[k] === undefined) return null; }
  if (v.kcal == null) return null;
  const servings = (Array.isArray(b.servings) ? b.servings : []).filter(x => x && chaine(x.name, 80) && typeof x.amount === 'number' && x.amount > 0 && x.amount <= 10000).slice(0, 30).map(x => ({ name: x.name.trim(), amount: x.amount }));
  return { id: b.ref, ref: b.ref, src: b.ref.split(':')[0], name, producer: chaine(b.producer, 200), unit: b.unit === 'ml' ? 'ml' : 'g', ...v, servings, uses: 0, last: null };
}
/** Sortie de l'IA → éléments sûrs : types, bornes, ids existants. Un élément douteux est corrigé (null) ou écarté ;
 * une structure inutilisable lève ErreurIA('format'). */
export function valider(sortie, foods) {
  const L = Array.isArray(sortie) ? sortie : sortie && Array.isArray(sortie.aliments) ? sortie.aliments : null;
  if (!L) throw new ErreurIA('format', MESSAGES.format);
  const ids = new Map((foods || []).map(f => [String(f.id), f.id]));
  const R = [];
  for (const x of L.slice(0, 40)) {
    if (!x || typeof x !== 'object') continue;
    const nom = chaine(x.nom, 80); if (!nom) continue;
    const id = x.aliment_id == null ? null : String(x.aliment_id);
    const q = typeof x.quantite === 'number' ? x.quantite : typeof x.quantite === 'string' ? parseFloat(x.quantite.replace(',', '.')) : NaN;
    const jour = Number.isInteger(x.jour) && x.jour <= 0 && x.jour >= -7 ? x.jour : 0;
    const connu = id != null && ids.has(id) ? ids.get(id) : null, base = connu == null ? ficheBase(x.base) : null;
    R.push({
      texte: chaine(x.texte, 200) || nom, nom,
      food: connu ?? (base ? base.id : null),
      ...(base ? { base } : {}),
      quantite: Number.isFinite(q) && q > 0 && q <= 5000 ? Math.round(q * 100) / 100 : null,
      unite: chaine(x.unite, 40),
      repas: REPAS.includes(x.repas) ? x.repas : null,
      jour,
    });
  }
  if (L.length && !R.length) throw new ErreurIA('format', MESSAGES.format);
  return R;
}

/** Éléments validés → lignes au format d'analyser (dictee.js). `defaut` : {date, meal, aujourdhui}. */
export function versLignes(items, foods, defaut, decaler) {
  const par = new Map((foods || []).map(f => [f.id, f]));
  return items.map(x => {
    const base = { date: x.jour ? decaler(defaut.aujourdhui || defaut.date, x.jour) : defaut.date, meal: x.repas || defaut.meal, texte: x.nom };
    const f = x.food != null ? par.get(x.food) : null;
    if (!f && estEau(x.nom)) return { ...base, eau: true, ml: volumeEau(x.quantite, x.unite), doutes: [] };
    if (!f) {
      const g = x.quantite != null && /^(g|ml|grammes?|millilitres?)$/i.test(plier(x.unite || '')) ? x.quantite : null;
      return { ...base, candidats: [], food: null, unite: '', qte: g, doutes: ['pas dans ta liste'] };
    }
    const v = quantiteDite(f, x.quantite, x.unite);
    return { ...base, candidats: [f.id], food: f.id, unite: v.unite, qte: v.qte, doutes: v.doute ? [v.doute] : [], dite: x.quantite != null };
  });
}

/** Texte → lignes, par l'IA si possible, sinon par l'analyse locale. Rend {lignes, ia (bool), erreur (message ou ''),
 * nouveaux : aliments de la base ouverte proposés par le serveur, à garder sur le téléphone avec les lignes}. */
export async function analyserIA(cle, texte, foods, defaut, decaler, opts = {}) {
  try {
    const items = valider(await extraire(cle, texte, { ...opts, foods }), foods);
    const nouveaux = [...new Map(items.filter(x => x.base).map(x => [x.base.id, x.base])).values()];
    return { lignes: versLignes(items, [...(foods || []), ...nouveaux], defaut, decaler), ia: true, erreur: '', nouveaux };
  } catch (e) {
    if (!(e instanceof ErreurIA)) console.error('ia', e);
    return { lignes: analyser(texte, foods, defaut, decaler), ia: false, erreur: messageIA(e), code: e.code || 'serveur', nouveaux: [] };
  }
}
