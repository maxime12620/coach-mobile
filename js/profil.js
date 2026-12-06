// Profil du téléphone (D79) : UN seul profil par téléphone, celui du dépôt et de la phrase saisis dans les réglages.
// Le prénom vient de l'instantané chiffré (athlete.prenom, écrit par le PC) : rien à saisir en plus. Pas de sélecteur.
// Fonctions sans DOM, testées sous Node (tests/profil.test.mjs).

/** Prénom de l'athlète de l'instantané, ou '' (instantané d'avant les profils, installation mono-utilisateur). */
export function prenomDe(snap) {
  const p = snap && snap.athlete && snap.athlete.prenom;
  return typeof p === 'string' ? p.trim().slice(0, 40) : '';
}

/** Titre de l'onglet et de l'appli installée : « Coach · Prénom ». */
export function titre(snap) {
  const p = prenomDe(snap);
  return p ? 'Coach · ' + p : 'Coach';
}

/**
 * Demande au navigateur de ne pas effacer les données locales (saisies en attente, instantané) quand l'espace manque.
 * Safari/iPhone : l'API manque sur les anciennes versions (rien à faire) ; une appli ajoutée à l'écran d'accueil est
 * de toute façon exemptée de l'effacement après 7 jours sans visite. Ne lève jamais d'erreur.
 * Renvoie 'persistant', 'refuse' ou 'indisponible'.
 */
export async function demanderPersistance(nav = globalThis.navigator) {
  const st = nav && nav.storage;
  if (!st || typeof st.persist !== 'function') return 'indisponible';
  try {
    if (typeof st.persisted === 'function' && await st.persisted()) return 'persistant';
    return (await st.persist()) ? 'persistant' : 'refuse';
  } catch (e) {
    return 'indisponible';
  }
}

/** Fonctions nécessaires au téléphone (contrôle au démarrage) : liste de ce qui manque, vide si tout est là. */
export function manques(g = globalThis) {
  const m = [];
  if (!g.crypto || !g.crypto.subtle) m.push('chiffrement (WebCrypto : ouvrir la page en https)');
  if (!g.indexedDB) m.push('stockage local (IndexedDB : navigation privée ?)');
  if (typeof g.fetch !== 'function') m.push('réseau (fetch)');
  if (typeof g.TextEncoder !== 'function') m.push('encodage de texte (TextEncoder)');
  return m;
}

// Dossier du profil dans le dépôt de données (décision du 06/12/2026) : un seul dépôt coach-donnees pour tous les
// profils, un dossier par identifiant (ex. « maxime/instantane.json », « maxime/actions/… »). Sans identifiant :
// racine du dépôt, ancien emplacement (téléphone configuré avant les dossiers), gardé par le PC en compatibilité.
const ID_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** Identifiant saisi, normalisé (minuscules, sans espaces ni barres) ; '' si vide. */
export function normaliserIdentifiant(v) {
  return String(v == null ? '' : v).trim().toLowerCase().replace(/^\/+|\/+$/g, '');
}

/** Vrai si l'identifiant est vide (racine) ou valide (minuscules, chiffres, tirets, commence par une lettre). */
export function identifiantValide(v) {
  return v === '' || ID_RE.test(v);
}

/** Chemin d'un fichier du profil dans le dépôt : « <identifiant>/<chemin> », ou « <chemin> » sans identifiant. */
export function cheminProfil(identifiant, chemin) {
  const d = normaliserIdentifiant(identifiant);
  if (d && !ID_RE.test(d)) throw new Error('Identifiant invalide');
  return (d ? d + '/' : '') + chemin;
}
