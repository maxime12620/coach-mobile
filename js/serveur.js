// Transport « serveur direct » (D92) : le téléphone parle au serveur du coach (réseau privé Tailscale, HTTPS) au lieu
// du dépôt GitHub. Mêmes opérations que github.js pour app.js : lire l'instantané (ETag, 304), déposer une action
// (accusé immédiat), plus demander la synchro Garmin et lire son état. Ni chiffrement ni dépôt : HTTPS + Tailscale,
// et un jeton d'appareil facultatif. Contrat côté serveur : backend/src/coach/api/mobile_direct.py, docs/serveur.md.

export const MSG_TAILSCALE = 'Serveur injoignable : active Tailscale sur le téléphone';
export const SUIVI_MS = 3000;          // état de la synchro serveur relu toutes les 3 s
export const SUIVI_MAX = 200;          // au plus 10 min de suivi
export const CLE_JETON = 'serveur-jeton';
// D96 : adresse du serveur intégrée à l'appli, jamais saisie (la même une fois ouvert sur Internet par Funnel).
export const ADRESSE_SERVEUR = 'https://coach-serveur.tail421ad9.ts.net';
// Refus de connexion et d'administration (D96) : phrase déjà rédigée par le serveur, affichée telle quelle.
const RE_ACCES = /^(mot_de_passe_|mots_de_passe_|premier_refuse$|connexion_requise$|admin_requis$|profil_|cle_inconnue$|invalid_body$|erreur_serveur$)/;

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
  if (d && typeof d.error === 'string' && /^(groq_|foods_|garmin_|coach_)/.test(d.error)) return new ErreurServeur(typeof d.detail === 'string' ? d.detail : `${quoi} impossible`, r.status, d.error);
  if (d && RE_ACCES.test(d.error || '') && typeof d.detail === 'string') {
    const e = new ErreurServeur(d.detail, r.status, d.error);
    e.peutDefinir = d.peut_definir === true;  // premier mot de passe de l'administrateur (transition)
    return e;
  }
  // D95 : refus de la clé d'accès, phrase déjà rédigée par le serveur (absente, révoquée, autre profil, trop d'essais)
  if (d && /^(device_key_|wrong_profile$|too_many_attempts$)/.test(d.error || '') && typeof d.detail === 'string') return new ErreurServeur(d.detail, r.status, d.error);
  if (r.status === 401) return new ErreurServeur('Connexion refusée par le serveur : reconnecte-toi', 401);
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
    // D97 : coach IA (Groq par le serveur). État : messages, propositions, mémoire, quota, disponibilité.
    async coachEtat() {
      const r = await appel('/api/mobile/coach', { headers: entetes() });
      if (!r.ok) throw await erreur(r, 'Coach');
      return r.json();
    },
    // Un message → {messages: [le sien, la réponse], propositions, quota}. 10 à 30 s (Groq, nouvel essai si plafond).
    async coachMessage(texte, oral) {
      const r = await appel('/api/mobile/coach/message', { method: 'POST', headers: entetes({ 'Content-Type': 'application/json' }), body: JSON.stringify({ texte, oral: !!oral }) }, Math.max(delaiMs, 90000));
      if (!r.ok) throw await erreur(r, 'Message au coach');
      return r.json();
    },
    async coachDecider(id, decision) {
      const r = await appel('/api/mobile/coach/propositions/' + encodeURIComponent(id), { method: 'POST', headers: entetes({ 'Content-Type': 'application/json' }), body: JSON.stringify({ decision }) }, Math.max(delaiMs, 30000));
      if (!r.ok) throw await erreur(r, 'Décision');
      return r.json();
    },
    // Mémoire : ajout (id absent), correction (texte), effacement (texte null)
    async coachMemoire(id, texte, kind) {
      const chemin = '/api/mobile/coach/memoire' + (id != null ? '/' + encodeURIComponent(id) : '');
      const methode = id == null ? 'POST' : texte == null ? 'DELETE' : 'PUT';
      const r = await appel(chemin, { method: methode, headers: entetes({ 'Content-Type': 'application/json' }), ...(methode === 'DELETE' ? {} : { body: JSON.stringify({ text: texte, kind }) }) });
      if (!r.ok) throw await erreur(r, 'Mémoire du coach');
      return r.json();
    },
    async coachSupprimerSeance(id) {
      const r = await appel('/api/mobile/coach/seances/' + encodeURIComponent(id), { method: 'DELETE', headers: entetes() });
      if (!r.ok) throw await erreur(r, 'Suppression');
      return r.json();
    },
    async coachEffacer() {
      const r = await appel('/api/mobile/coach/effacer', { method: 'POST', headers: entetes({ 'Content-Type': 'application/json' }), body: '{}' });
      if (!r.ok) throw await erreur(r, 'Effacement');
      return r.json();
    },
    // D95 : compte Garmin du profil relié au serveur ? → {connecte}
    async garminEtat() {
      const r = await appel('/api/garmin/connexion', { headers: entetes() });
      if (!r.ok) throw await erreur(r, 'État Garmin');
      return r.json();
    },
    // Ticket de la page de connexion Garmin → le serveur l'échange contre ses jetons. Le ticket n'est gardé nulle part.
    async garminConnecter(ticket, service) {
      const r = await appel('/api/garmin/connexion', { method: 'POST', headers: entetes({ 'Content-Type': 'application/json' }), body: JSON.stringify({ ticket, service }) }, Math.max(delaiMs, 60000));
      if (!r.ok) throw await erreur(r, 'Connexion Garmin');
      return r.json();
    },
    async garminDeconnecter() {
      const r = await appel('/api/garmin/connexion', { method: 'DELETE', headers: entetes() });
      if (!r.ok) throw await erreur(r, 'Déconnexion Garmin');
      return r.json();
    },
    // D96 : connexion par profil et mot de passe, administration des profils (backend/src/coach/api/connexion.py)
    async profils() {
      const r = await appel('/api/acces/profils', { headers: { Accept: 'application/json' } });
      if (!r.ok) throw await erreur(r, 'Liste des profils');
      const d = await r.json();
      return Array.isArray(d && d.items) ? d.items.filter(p => p && typeof p.id === 'string') : [];
    },
    // → {cle, cle_id, profil, prenom}. Le mot de passe ne part que dans ce corps, jamais ailleurs.
    async connecter(profil, motDePasse, appareil, premier = false) {
      const r = await appel(premier ? '/api/acces/premier-mot-de-passe' : '/api/acces/connexion', {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ profil, mot_de_passe: motDePasse, appareil }),
      });
      if (!r.ok) throw await erreur(r, 'Connexion');
      return r.json();
    },
    async deconnecter() {
      const r = await appel('/api/acces/deconnexion', { method: 'POST', headers: entetes({ 'Content-Type': 'application/json' }), body: '{}' });
      if (!r.ok) throw await erreur(r, 'Déconnexion');
      return r.json();
    },
    async adminEtat() {
      const r = await appel('/api/acces/admin', { headers: entetes() });
      if (!r.ok) throw await erreur(r, 'Administration');
      return r.json();
    },
    async admin(quoi, corps) {
      const r = await appel('/api/acces/admin/' + quoi, { method: 'POST', headers: entetes({ 'Content-Type': 'application/json' }), body: JSON.stringify(corps) });
      if (!r.ok) throw await erreur(r, 'Administration');
      return r.json();
    },
  };
}

export const CLE_RE = /^coach1_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/;

/** Lien de configuration (QR code de mise en service, D95 ; `coach acces creer --qr`) :
 * coachperso://config?v=1&serveur=…&profil=…&cle=… → {serveur, profil, cle}, ou null s'il est invalide.
 * Préparé, pas encore branché : l'APK ne déclare pas encore ce lien (docs/serveur.md § 4). Ne fait que préremplir les
 * réglages ; rien n'est enregistré sans « Tester et utiliser le serveur ». */
export function lireLienConfig(lien) {
  let u;
  try { u = new URL(String(lien || '')); } catch (e) { return null; }
  if (u.protocol !== 'coachperso:' || (u.hostname || u.pathname.replace(/^\/+/, '')) !== 'config') return null;
  const p = u.searchParams;
  if (p.get('v') !== '1') return null;
  const serveur = normaliserAdresse(p.get('serveur')), profil = p.get('profil') || '', cle = p.get('cle') || '';
  if (!serveur || !/^[a-z][a-z0-9-]{0,31}$/.test(profil) || !CLE_RE.test(cle)) return null;
  return { serveur, profil, cle };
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
