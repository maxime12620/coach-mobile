// Envoi des repas vers Yazio depuis le téléphone (D87), PC éteint compris. Appli Android seulement : la couche native
// fait les appels (une PWA en est empêchée par le navigateur, ses repas partent alors par le PC).
// - Connexion une seule fois ; le mot de passe n'est jamais gardé, seuls les jetons le sont, dans le coffre Android.
// - File de ce qui reste à envoyer, une entrée par aliment (la dernière version remplace la précédente). L'identifiant
//   Yazio est celui de la saisie, le même que sur le PC (services/yazio_push.py) : aucun doublon, quel que soit
//   l'appareil qui envoie en premier, et un renvoi après une coupure est sans effet.
// Règles de l'API constatées le 16/12/2026 : POST 409 si l'id existe (on supprime puis on ajoute), DELETE toujours accepté.
// Logique sans DOM ni accès direct au réseau : testée dans tests/yazio.test.mjs.
import { REPAS, aliment } from './alim.js';

const BASE = 'https://yzapi.yazio.com/v19';
const HEURES = { breakfast: '08:00:00', lunch: '12:30:00', snack: '16:30:00', dinner: '20:00:00' };
const NUT = [['kcal', 'energy.energy'], ['protein_g', 'nutrient.protein'], ['carb_g', 'nutrient.carb'], ['fat_g', 'nutrient.fat']];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export class ErreurYazio extends Error {
  /** code : 'reseau' (à réessayer), 'session' (se reconnecter), 'refus' (Yazio refuse le contenu), 'app' (identifiants absents) */
  constructor(code, message) { super(message); this.code = code; }
}

// ---------- ce qui doit changer chez Yazio ----------
const r1 = v => Math.round((+v || 0) * 10) / 10;
/** Aliment du jour → élément Yazio {genre, el} ; null sans identifiant ou sans valeur (recette non détaillée). */
function element(N, d, meal, it) {
  const id = it.uid || it.yz;
  if (!id || !UUID.test(id)) return null;
  const base = { id, date: `${d.date} ${HEURES[meal]}`, daytime: meal };
  const f = it.food_id != null ? aliment(N, it.food_id) : null;
  if (f && f.yz && it.amount) {
    const s = it.serving_name && it.serving_qty ? it.serving_name : null;
    return { genre: 'products', el: { ...base, product_id: f.yz, amount: Math.round(it.amount * 100) / 100, serving: s, serving_quantity: s ? it.serving_qty : null } };
  }
  if (it.kcal == null) return null;
  return { genre: 'simple_products', el: { ...base, name: String(it.name).trim(), is_ai_generated: false, nutrients: Object.fromEntries(NUT.map(([k, y]) => [y, r1(it[k])])) } };
}
/** Photo des aliments du bloc nutrition : id Yazio → élément (texte). */
export function photo(N) {
  const R = new Map();
  if (!N || !N.days) return R;
  for (const d of N.days) for (const m of REPAS) for (const it of d.meals[m] || []) { const e = element(N, d, m, it); if (e) R.set(e.el.id, JSON.stringify(e)); }
  return R;
}
/** Envois à faire entre deux photos (avant et après une saisie faite sur ce téléphone). */
export function ecarts(avant, apres) {
  const R = [];
  for (const [id, e] of apres) if (avant.get(id) !== e) R.push({ id, op: 'envoyer', ...JSON.parse(e) });
  for (const id of avant.keys()) if (!apres.has(id)) R.push({ id, op: 'retirer' });
  return R;
}
let serie = 0;
/** Ajoute des envois à la file : une seule entrée par aliment, la plus récente. */
export function enfiler(file, envois) {
  const ids = new Set(envois.map(e => e.id));
  return [...file.filter(e => !ids.has(e.id)), ...envois.map(e => ({ ...e, v: `${Date.now()}-${++serie}` }))];
}

/** File revue à l'arrivée d'un instantané : le PC a pu changer ou envoyer l'aliment entre-temps, et renvoyer une
 * version périmée déferait sa correction. `brut` / `courant` : photos sans et avec les saisies en attente d'accusé ;
 * `N` : bloc nutrition reçu. Une saisie encore en attente reste ; une saisie prise en compte et déjà chez Yazio sort
 * de la file ; sinon c'est l'état actuel qui partira. Un retrait reste (le rejouer est sans effet). */
export function realigner(file, brut, courant, N) {
  const attente = new Set(ecarts(brut, courant).map(e => e.id)), absents = new Set();
  for (const d of (N && N.days) || []) for (const m of REPAS) for (const it of (d.meals || {})[m] || []) if (it.yn) absents.add(it.uid || it.yz);
  return file.flatMap(e => {
    const c = courant.get(e.id);
    if (!c) return e.op === 'retirer' ? [e] : [];
    if (!attente.has(e.id) && !absents.has(e.id)) return [];
    return e.op === 'envoyer' && JSON.stringify({ genre: e.genre, el: e.el }) === c ? [e] : enfiler([], [{ id: e.id, op: 'envoyer', ...JSON.parse(c) }]);
  });
}
/** Saisies en attente de départ, marquées de ce que Yazio vient de recevoir : le PC saura reconnaître une correction
 * faite ensuite dans Yazio. `idDe(payload)` : identifiant Yazio de l'aliment visé. */
export function marquer(actions, e, idDe) {
  if (e.op !== 'envoyer') return actions;
  return actions.map(a => (a.type === 'meal_item' && a.etat === 'a_envoyer' && !a.depot && a.payload.op !== 'delete' && idDe(a.payload) === e.id ? { ...a, payload: { ...a.payload, yz: { genre: e.genre, el: e.el } } } : a));
}

// ---------- base de produits Yazio (D88) ----------
const NUT100 = [['kcal', 'energy.energy'], ['protein_g', 'nutrient.protein'], ['carb_g', 'nutrient.carb'], ['fat_g', 'nutrient.fat'], ['fiber_g', 'nutrient.dietaryfiber']];
const nb = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const MAX_KCAL_PAR_G = 9.5;  // au-delà, valeur déjà donnée pour 100 (garde-fou repris de yazio_parse.py)
function pour100(nut) {
  const n = nut && typeof nut === 'object' ? nut : {}, e = nb(n['energy.energy']), k = e != null && e > MAX_KCAL_PAR_G ? 1 : 100;
  return Object.fromEntries(NUT100.map(([c, y]) => { const v = nb(n[y]); return [c, v == null ? null : Math.round(v * k * 100) / 100]; }));
}
// mêmes bornes que le PC (alimentation_mobile._yazio_food) : un produit qu'il refuserait n'est pas proposé
const recevable = (nom, v) => !!String(nom || '').trim() && v.kcal != null && Object.values(v).every(x => x == null || (x >= 0 && x <= 1000));
const texte = (s, n) => String(s).trim().slice(0, n);
/** Résultats d'une recherche Yazio → lignes affichables (valeurs pour 100 g ou 100 ml) ; produits sans énergie écartés. */
export function resultats(brut) {
  return (Array.isArray(brut) ? brut : []).filter(x => x && UUID.test(x.product_id || '') && recevable(x.name, pour100(x.nutrients))).map(x => ({
    yz: x.product_id, name: texte(x.name, 300), producer: x.producer ? texte(x.producer, 200) : null, unit: x.base_unit === 'ml' ? 'ml' : 'g', kcal: pour100(x.nutrients).kcal,
  })).slice(0, 30);
}
/** Fiche produit Yazio → aliment de l'appli (même forme que le catalogue de l'instantané), id « yz:<produit> ». */
export function alimentDeProduit(brut, pid) {
  if (!brut || typeof brut !== 'object' || !UUID.test(pid || '')) return null;
  const v = pour100(brut.nutrients);
  if (!recevable(brut.name, v)) return null;
  const servings = (Array.isArray(brut.servings) ? brut.servings : []).filter(s => s && s.serving && nb(s.amount) > 0 && nb(s.amount) <= 10000)
    .slice(0, 30).map(s => ({ name: String(s.serving).slice(0, 80), amount: s.amount }));
  return { id: 'yz:' + pid, yz: pid, name: texte(brut.name, 300), producer: brut.producer && String(brut.producer).trim() ? texte(brut.producer, 200) : null, unit: brut.base_unit === 'ml' ? 'ml' : 'g', ...v, servings, uses: 0, last: null };
}

// ---------- client ----------
/** http : coachNatif.http ; coffre : coachNatif.coffre ; maintenant : horloge (ms). */
export function creer({ http, coffre, maintenant = () => Date.now() }) {
  let jetons;  // undefined = pas encore lu
  const lire = async () => { if (jetons === undefined) { try { jetons = JSON.parse(await coffre.lire('yazio') || 'null'); } catch (e) { jetons = null; } } return jetons; };
  const garder = async j => { jetons = j; if (j) await coffre.ecrire('yazio', JSON.stringify(j)); else await coffre.effacer('yazio'); };

  async function appel(o) {
    try { return await http({ responseType: 'json', ...o }); }
    catch (e) { throw new ErreurYazio('reseau', 'Yazio injoignable : nouvel essai à la prochaine connexion'); }
  }
  const jeton = (app, corps) => appel({ url: BASE + '/oauth/token', method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, data: JSON.stringify({ client_id: app.client_id, client_secret: app.client_secret, ...corps }) });
  const recu = (r, app, email) => ({ access: r.data.access_token, refresh: r.data.refresh_token || null, expire: maintenant() + (r.data.expires_in || 3600) * 1000, app, email });
  const valide = r => r.status >= 200 && r.status < 300 && r.data && r.data.access_token;

  let renouvelle = null;  // un seul renouvellement à la fois : le jeton de renouvellement ne sert qu'une fois
  function renouveler() {
    return renouvelle || (renouvelle = (async () => {
      const j = await lire();
      const r = await appel2(j);
      if (valide(r)) { await garder({ ...recu(r, j.app, j.email), refresh: r.data.refresh_token || j.refresh }); return; }
      if (r.status >= 500 || r.status === 429) throw new ErreurYazio('reseau', `Yazio indisponible (${r.status}) : nouvel essai plus tard`);
      await garder({ ...j, perdu: true });
      throw new ErreurYazio('session', 'Yazio demande de se reconnecter');
    })().finally(() => { renouvelle = null; }));
  }
  const appel2 = j => jeton(j.app, { grant_type: 'refresh_token', refresh_token: j.refresh });

  async function brut(method, chemin, corps, encore = true) {
    let j = await lire();
    if (!j || j.perdu) throw new ErreurYazio('session', 'Yazio demande de se reconnecter');
    if (maintenant() > j.expire - 300e3) { await renouveler(); j = await lire(); }
    const r = await appel({ url: BASE + chemin, method, headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + j.access }, ...(corps === undefined ? {} : { data: JSON.stringify(corps) }) });
    if (r.status === 401 && encore) { await renouveler(); return brut(method, chemin, corps, false); }
    if (r.status >= 500 || r.status === 429) throw new ErreurYazio('reseau', `Yazio indisponible (${r.status}) : nouvel essai plus tard`);
    return r;
  }
  const requete = async (method, corps) => (await brut(method, '/user/consumed-items', corps)).status;
  /** Lecture (GET) : données de la réponse, ou ErreurYazio. */
  async function lireApi(chemin) {
    const r = await brut('GET', chemin);
    if (r.status < 200 || r.status >= 300) throw new ErreurYazio('refus', `Yazio a refusé la recherche (code ${r.status})`);
    return r.data;
  }
  let sexe = null;  // demandé par la recherche Yazio : celui du compte, lu une fois
  async function sexeDuCompte() {
    if (!sexe) { const u = await lireApi('/user'); sexe = u && (u.sex === 'female' || u.sex === 'male') ? u.sex : 'male'; }
    return sexe;
  }
  const refuse = s => new ErreurYazio('refus', `Yazio a refusé l’envoi (code ${s})`);
  const retirer = async id => { const s = await requete('DELETE', [id]); if (s >= 300 && s !== 404) throw refuse(s); };
  async function envoyer(e) {
    const corps = { products: [], recipe_portions: [], simple_products: [], [e.genre]: [e.el] };
    let s = await requete('POST', corps);
    if (s === 409) { await retirer(e.id); s = await requete('POST', corps); }
    if (s >= 300) throw refuse(s);
  }

  return {
    async etat() { const j = await lire(); return { connecte: !!j && !j.perdu, perdu: !!(j && j.perdu), email: j ? j.email : '' }; },
    async connecter(email, motDePasse, app) {
      const a = app || ((await lire()) || {}).app;
      if (!a) throw new ErreurYazio('app', 'Connexion possible après la prochaine mise à jour des données par le PC : allume-le, synchronise, puis réessaie.');
      const r = await jeton(a, { grant_type: 'password', username: email, password: motDePasse });
      if (!valide(r)) {
        if (r.status >= 500 || r.status === 429) throw new ErreurYazio('reseau', `Yazio indisponible (${r.status}) : réessaie plus tard`);
        throw new ErreurYazio('session', 'E-mail ou mot de passe refusé par Yazio. Un compte ouvert avec Google doit d’abord avoir un mot de passe Yazio.');
      }
      await garder(recu(r, a, email));
    },
    async deconnecter() { sexe = null; await garder(null); },
    /** Recherche dans toute la base Yazio (D88) : [{yz, name, producer, unit, kcal}] (pour 100 g ou 100 ml). */
    async chercher(q) {
      const t = String(q || '').trim().slice(0, 100);
      if (t.length < 2) return [];
      const s = await sexeDuCompte();
      return resultats(await lireApi(`/products/search?query=${encodeURIComponent(t)}&sex=${s}&countries=FR&locales=fr_FR`));
    },
    /** Fiche complète d'un produit (portions comprises) → aliment de l'appli, ou ErreurYazio. */
    async produit(pid) {
      if (!UUID.test(pid || '')) throw new ErreurYazio('refus', 'Produit Yazio inconnu');
      const a = alimentDeProduit(await lireApi('/products/' + pid), pid);
      if (!a) throw new ErreurYazio('refus', 'Yazio ne donne pas les calories de ce produit : choisis-en un autre.');
      return a;
    },
    /** Envoie la file. `lireFile()` / `retirerDe(entrée)` : la file vit dans l'appli et peut grandir pendant l'envoi.
     * Rend { envoyes, erreur } ; un refus n'empêche pas les suivants, une coupure ou une session perdue arrête tout. */
    async vider(lireFile, retirerDe) {
      let envoyes = 0, erreur = null;
      for (const e of [...lireFile()]) {
        if (!lireFile().some(x => x.id === e.id && x.v === e.v)) continue;  // remplacée entre-temps
        try {
          if (e.op === 'retirer') await retirer(e.id); else await envoyer(e);
          await retirerDe(e); envoyes++;
        } catch (err) {
          if (!(err instanceof ErreurYazio)) throw err;
          erreur = err;
          if (err.code !== 'refus') break;
        }
      }
      return { envoyes, erreur };
    },
  };
}
