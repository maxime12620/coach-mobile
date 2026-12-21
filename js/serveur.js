// Transport « serveur direct » (D92) : le téléphone parle au serveur du coach (réseau privé Tailscale, HTTPS) au lieu
// du dépôt GitHub. Mêmes opérations que github.js pour app.js : lire l'instantané (ETag, 304), déposer une action
// (accusé immédiat), plus demander la synchro Garmin et lire son état. Ni chiffrement ni dépôt : HTTPS + Tailscale,
// et un jeton d'appareil facultatif. Contrat côté serveur : backend/src/coach/api/mobile_direct.py, docs/serveur.md.

export const MSG_TAILSCALE = 'Serveur injoignable : active Tailscale sur le téléphone';
export const SUIVI_MS = 3000;          // état de la synchro serveur relu toutes les 3 s
export const SUIVI_MAX = 200;          // au plus 10 min de suivi
export const CLE_JETON = 'serveur-jeton';

export class ErreurServeur extends Error {
  /** code : statut HTTP (0 : injoignable) ; erreur : code d'erreur du serveur (« groq_quota »…), s'il y en a un */
  constructor(message, code, erreur = '') { super(message); this.code = code; this.erreur = erreur; }
}

/** Adresse du serveur normalisée (sans « / » final), ou '' si invalide. HTTPS seulement, sauf la machine locale
 * (essais) ; pas de chemin, de paramètre ni d'identifiants dans l'adresse. */
export function normaliserAdresse(v) {
  const t = String(v || '').trim().replace(/\/+$/, '');
  if (!t) return '';
  let u;
  try { u = new URL(t); } catch (e) { return ''; }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return '';
  if (u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== '/')) return '';
  return u.origin;
}

const horsReseau = () => typeof navigator !== 'undefined' && navigator.onLine === false;

async function erreur(r, quoi) {
  let d = null;
  try { d = await r.json(); } catch (e) { /* corps vide ou non JSON */ }
  if (d && typeof d.error === 'string' && /^(groq_|foods_)/.test(d.error)) return new ErreurServeur(typeof d.detail === 'string' ? d.detail : `${quoi} impossible`, r.status, d.error);
  if (r.status === 401) return new ErreurServeur('Jeton d’appareil absent ou refusé : vérifie-le dans les réglages', 401);
  if (r.status === 403) return new ErreurServeur('Serveur : accès refusé (' + ((d && d.detail) || 'origine non admise') + ')', 403);
  if (r.status === 400 && d && d.error === 'unknown_user') return new ErreurServeur('Profil inconnu du serveur : vérifie ton prénom (ex. maxime)', 400);
  if (r.status === 400 && d && d.error === 'user_required') return new ErreurServeur('Renseigne ton profil (ex. maxime)', 400);
  if (r.status >= 400 && r.status < 500) return new ErreurServeur((d && typeof d.detail === 'string' && d.detail) || `${quoi} refusé (${r.status})`, r.status);
  return new ErreurServeur(`Le serveur a répondu ${r.status} (${quoi})`, r.status);
}

/** Client du serveur. `fetch` et `delaiMs` injectables (tests). */
export function serveur({ url, jeton, identifiant, fetch: f = (...a) => globalThis.fetch(...a), delaiMs = 15000 }) {
  const base = normaliserAdresse(url);
  const entetes = extra => ({
    Accept: 'application/json',
    ...(identifiant ? { 'X-Coach-User': identifiant } : {}),
    ...(jeton ? { Authorization: 'Bearer ' + jeton } : {}),
    ...(extra || {}),
  });
  async function appel(chemin, init, delai = delaiMs) {
    if (!base) throw new ErreurServeur('Adresse du serveur invalide', 'adresse');
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tm = ctl ? setTimeout(() => ctl.abort(), delai) : null;
    try {
      return await f(base + chemin, { cache: 'no-store', ...init, ...(ctl ? { signal: ctl.signal } : {}) });
    } catch (e) {
      // le téléphone a du réseau mais le serveur ne répond pas : presque toujours Tailscale coupé sur le téléphone
      throw new ErreurServeur(horsReseau() ? 'Pas de réseau' : MSG_TAILSCALE, 0);
    } finally { if (tm) clearTimeout(tm); }
  }
  return {
    demo: false,
    serveur: true,
    adresse: base,
    // Instantané en clair. etag : requête conditionnelle (304 : rien de neuf).
    async lireInstantane(etag) {
      const r = await appel('/api/mobile/instantane', { headers: entetes(etag ? { 'If-None-Match': etag } : null) });
      if (r.status === 304) return { inchange: true, etag };
      if (!r.ok) throw await erreur(r, 'Instantané');
      let snap;
      try { snap = await r.json(); } catch (e) { throw new ErreurServeur('Données reçues illisibles', 'json'); }
      return { snap, etag: r.headers.get('etag') };
    },
    // Action en clair {id, created_at, type, payload} : appliquée tout de suite, l'accusé revient dans la réponse.
    async deposerAction(action) {
      const r = await appel('/api/mobile/actions', {
        method: 'POST', headers: entetes({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id: action.id, created_at: action.created_at, type: action.type, payload: action.payload }),
      });
      if (!r.ok) throw await erreur(r, 'Envoi');
      const ack = await r.json();
      return { ok: true, ack };
    },
    // Synchro Garmin/Yazio du serveur, en tâche de fond. force : passe outre le délai de 5 min du serveur.
    async demanderSynchro(force) {
      const r = await appel('/api/mobile/synchro', {
        method: 'POST', headers: entetes({ 'Content-Type': 'application/json' }), body: JSON.stringify({ force: !!force }),
      });
      if (!r.ok) throw await erreur(r, 'Synchro');
      return r.json();
    },
    async etatSynchro() {
      const r = await appel('/api/mobile/synchro', { headers: entetes() });
      if (!r.ok) throw await erreur(r, 'État de la synchro');
      return r.json();
    },
    // D94 : base d'aliments complète du serveur (Open Food Facts France + Ciqual) → [aliment], valeurs pour 100.
    async chercherAliments(q) {
      const r = await appel('/api/mobile/aliments?q=' + encodeURIComponent(q), { headers: entetes() });
      if (!r.ok) throw await erreur(r, 'Recherche d’aliments');
      const d = await r.json();
      return Array.isArray(d && d.items) ? d.items : [];
    },
    // D94 : dictée IA par le serveur (clé Groq du serveur). Son → texte.
    async iaTranscrire(blob, nom, indice) {
      const q = new URLSearchParams({ nom: nom || 'repas.webm', ...(indice ? { indice } : {}) });
      const r = await appel('/api/mobile/ia/transcrire?' + q, {
        method: 'POST', headers: entetes({ 'Content-Type': (blob && blob.type) || 'application/octet-stream' }), body: blob,
      }, Math.max(delaiMs, 70000));
      if (!r.ok) throw await erreur(r, 'Transcription');
      const d = await r.json();
      return d && d.text;
    },
    // Texte et aliments connus → sortie de l'IA ({aliments: […]}, même JSON qu'en direct).
    async iaExtraire(corps) {
      const r = await appel('/api/mobile/ia/extraire', { method: 'POST', headers: entetes({ 'Content-Type': 'application/json' }), body: JSON.stringify(corps) }, Math.max(delaiMs, 70000));
      if (!r.ok) throw await erreur(r, 'Analyse du repas');
      return r.json();
    },
  };
}

/** Suit la synchro du serveur jusqu'à sa fin : relit l'état toutes les `pas` ms (au plus `max` fois). Rend le dernier
 * état lu ({running: false, last_error…}) ; une erreur réseau pendant le suivi arrête le suivi et rend {erreur}. */
export async function suivreSynchro(transport, { pas = SUIVI_MS, max = SUIVI_MAX, attendre = ms => new Promise(ok => setTimeout(ok, ms)), surEtat } = {}) {
  let st = null;
  for (let k = 0; k < max; k++) {
    await attendre(pas);
    try { st = await transport.etatSynchro(); } catch (e) { return { running: false, erreur: e.message }; }
    if (surEtat) surEtat(st);
    if (!st.running) return st;
  }
  return { ...(st || {}), running: false, erreur: 'Synchro toujours en cours sur le serveur' };
}

/** Accusé local d'une action que le serveur refuse d'office (corps invalide) : elle quitte la file comme un refus. */
export const refusLocal = (id, message) => ({ id, result: 'conflict', message, at: new Date().toISOString() });

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Section « Serveur » des réglages. cfg : réglages du téléphone ; jeton : jeton d'appareil connu (affiché masqué). */
export function sectionReglages(cfg, { jeton = '', identifiant = '' } = {}) {
  const c = cfg || {};
  const actif = !!c.serveur;
  return `<details class="carte reglages-bloc"><summary><b>Serveur</b><small>${actif ? esc(c.serveur.replace(/^https:\/\//, '')) : 'non utilisé (données par GitHub)'}</small></summary>` +
    '<form id="f-sv" autocomplete="off" class="reglages-form">' +
    '<p class="texte-doux">Avec le serveur, chaque saisie est enregistrée en une seconde, sans le PC. Tailscale doit être actif sur ce téléphone.</p>' +
    `<label class="champ" for="sv-url"><span>Adresse du serveur</span><input type="url" id="sv-url" value="${esc(c.serveur || '')}" placeholder="https://coach-serveur.tail421ad9.ts.net" autocapitalize="off" autocomplete="off" spellcheck="false"></label>` +
    `<label class="champ" for="sv-id"><span>Profil</span><input type="text" id="sv-id" value="${esc(c.identifiant || identifiant || '')}" placeholder="maxime" required autocapitalize="off" autocomplete="off" spellcheck="false"><small>Ton prénom en minuscules, sans accent (ex. maxime)</small></label>` +
    `<label class="champ" for="sv-jeton"><span>Jeton d’appareil (facultatif)</span><input type="password" id="sv-jeton" value="${esc(jeton)}" autocapitalize="off" autocomplete="off" spellcheck="false"><small>Seulement si le serveur en exige un</small></label>` +
    '<button class="btn btn-principal btn-large" type="button" data-act="sv-test">Tester et utiliser le serveur</button>' +
    (actif ? '<button class="btn btn-secondaire btn-large" type="button" data-act="sv-oublier">Revenir à GitHub</button>' : '') +
    '<p class="res" id="sv-res" role="status"></p></form></details>';
}
