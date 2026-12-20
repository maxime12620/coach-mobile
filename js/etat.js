// États d'envoi (pastille EtatEnvoi de la charte) et indicateur de synchro de l'en-tête. Fonctions pures, sans DOM :
// testées par tests/etat.test.mjs. Une modification passe par local → attente → envoye (→ retard) → applique | refuse.
//   local    : sur ce téléphone, pas encore partie (hors ligne, échec, brouillon muscu pas envoyé)
//   attente  : envoi en cours
//   envoye   : partie, pas encore prise en compte
//   retard   : partie depuis plus de RETARD_MS, toujours pas prise en compte
//   applique : prise en compte (affichée quelques secondes)
//   refuse   : refusée, avec la raison ; reste jusqu'à « Refaire » ou « Ignorer »

// 20 min tant que le PC traite les envois toutes les 15 min ; à ramener à 5 min après la bascule vers la synchro
// GitHub base unique (D80), où un envoi est traité en 1 à 2 min (décision de Maxime, 12/12/2026).
export const RETARD_MS = 20 * 60e3;
export const APPLIQUE_MS = 8e3;
// Relecture automatique de l'instantané tant qu'un accusé est attendu (D90) : toutes les 20 s, appli au premier plan et
// en ligne seulement ; abandon après 30 min sans aucun changement (PC éteint).
export const RELECTURE_MS = 20e3;
export const RELECTURE_ABANDON_MS = 30 * 60e3;

export const LIB = {
  local: 'Pas encore envoyé',
  attente: 'Envoi en cours',
  envoye: 'Envoyé',
  retard: 'Envoyé, pas encore pris en compte',
  applique: 'Pris en compte',
  refuse: 'Refusé',
};

const ms = iso => { const t = Date.parse(iso || ''); return isNaN(t) ? null : t; };

/** Actions que l'utilisateur a faites (la demande de synchro Garmin est un détail interne, jamais comptée). */
export const visibles = actions => (actions || []).filter(a => a.type !== 'sync_request');

/** État d'une action encore dans la file. `enCours` : une synchro tourne (l'action non retenue part maintenant). */
export function etatAction(a, { maintenant = Date.now(), enCours = false } = {}) {
  if (!a) return null;
  if (a.etat === 'a_envoyer') return enCours && !a.retenu ? 'attente' : 'local';
  const t = ms(a.envoye_at) ?? ms(a.created_at);
  return t != null && maintenant - t > RETARD_MS ? 'retard' : 'envoye';
}

/** État d'une entrée de l'historique (action accusée). `applique` disparaît des éléments après APPLIQUE_MS
 * (`recent: true` pour le savoir) ; un refus reste jusqu'à ce qu'il soit ignoré ou refait. */
export function etatHistorique(h, { maintenant = Date.now() } = {}) {
  if (!h) return null;
  if (h.resultat === 'refuse') return h.ignore ? null : 'refuse';
  const t = ms(h.at);
  return t != null && maintenant - t <= APPLIQUE_MS ? 'applique' : null;
}

/** Brouillon muscu pas envoyé : gardé sur ce téléphone, à signaler partout (accueil, en-tête, liste). Une séance du
 * PC simplement ouverte, sans changement, n'en est pas un. */
export const brouillonNonEnvoye = b => !!b && b.etat !== 'envoye' && !b.erreur && !(b.session_id != null && !b.touche);

/** État d'un brouillon muscu : refuse (refusé, raison dans b.erreur), local (pas envoyé), sinon celui de son action. */
export function etatBrouillon(b, actions, opts = {}) {
  if (!b) return null;
  if (b.erreur) return 'refuse';
  if (b.etat !== 'envoye') return brouillonNonEnvoye(b) ? 'local' : null;
  const a = (actions || []).find(x => x.id === b.action_id);
  return a ? etatAction(a, opts) : 'envoye';
}

const pl = (n, s, p) => `${n} ${n > 1 ? p : s}`;
const hh = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

/** Indicateur unique de l'en-tête (une ligne). Ne dit jamais « À jour » s'il reste une saisie sur le téléphone, un
 * envoi pas pris en compte ou un refus. `icone` (D90) : flèches qui tournent pendant une synchro et tant qu'un envoi
 * attend son accusé, coche verte quelques secondes une fois tout accusé (`coche` : texte de la coche), point sinon.
 * @returns {{ texte: string, ton: 'ok'|'local'|'attente'|'envoye'|'retard'|'refuse', icone: 'tourne'|'coche'|'point', nLocal: number, nEnvoye: number, nRefus: number }} */
export function resumeSynchro(o = {}) {
  const r = resumeBrut(o);
  const icone = r.ton === 'attente' || r.ton === 'envoye' || r.ton === 'retard' ? 'tourne' : r.ton === 'ok' && o.coche ? 'coche' : 'point';
  return icone === 'coche' ? { ...r, texte: o.coche, icone } : { ...r, icone };
}
function resumeBrut({ actions = [], brouillons = [], historique = [], occupe = false, horsLigne = false, erreur = '', derniere = null, maintenant = Date.now() } = {}) {
  const A = visibles(actions);
  const nLocal = A.filter(a => a.etat === 'a_envoyer').length + brouillons.filter(brouillonNonEnvoye).length;
  const env = A.filter(a => a.etat !== 'a_envoyer');
  const nEnvoye = env.length;
  const nRetard = env.filter(a => etatAction(a, { maintenant }) === 'retard').length;
  // un refus de muscu est à la fois dans l'historique et sur le brouillon : compté une fois
  const refus = historique.filter(h => h.resultat === 'refuse' && !h.ignore);
  const nRefus = refus.length + brouillons.filter(b => b.erreur && !refus.some(h => h.id === b.action_id)).length;
  const base = { nLocal, nEnvoye, nRefus };
  if (nRefus) return { ...base, texte: pl(nRefus, 'refus', 'refus'), ton: 'refuse' };
  if (occupe && (nLocal || nEnvoye)) return { ...base, texte: 'Envoi en cours', ton: 'attente' };
  if (occupe) return { ...base, texte: 'Mise à jour…', ton: 'attente' };
  if (horsLigne && nLocal) return { ...base, texte: `Hors ligne · ${nLocal} à envoyer`, ton: 'local' };
  if (erreur && nLocal) return { ...base, texte: `Échec d’envoi · ${nLocal}`, ton: 'refuse' };
  if (nLocal) return { ...base, texte: `${nLocal} à envoyer`, ton: 'local' };
  if (nEnvoye) return { ...base, texte: pl(nEnvoye, 'envoi en attente', 'envois en attente'), ton: nRetard ? 'retard' : 'envoye' };
  if (horsLigne) return { ...base, texte: 'Hors ligne', ton: 'local' };
  if (erreur) return { ...base, texte: 'Échec de mise à jour', ton: 'refuse' };
  const d = ms(derniere);
  return { ...base, texte: d != null ? 'À jour · ' + hh(d) : 'À jour', ton: 'ok' };
}

/** Coche de fin de synchro (D90) : quand l'indicateur cesse de tourner et que tout est à jour (rien sur le téléphone,
 * aucun refus). « Pris en compte » si des envois viennent d'être accusés, « À jour » sinon ; null : pas de coche. */
export function cocheApres(iconeAvant, r, acquitte) {
  if (iconeAvant !== 'tourne' || !r || r.icone === 'tourne' || r.ton !== 'ok') return null;
  return acquitte ? 'Pris en compte' : 'À jour';
}

/** Actions dont le téléphone attend l'accusé dans l'instantané : envoyées, ou demande de synchro Garmin en file. */
export const attendAccuse = actions => (actions || []).some(a => a.etat === 'envoyee' || a.type === 'sync_request');

/** Relire l'instantané maintenant (D90) ? Seulement si un accusé est attendu, appli visible, en ligne, pas de synchro
 * en cours, et un changement (instantané ou file d'actions) depuis moins de 30 min. */
export function relireMaintenant({ actions = [], visible = true, enLigne = true, occupe = false, depuisChangement = 0, maintenant = Date.now() } = {}) {
  return visible && enLigne && !occupe && attendAccuse(actions) && maintenant - depuisChangement < RELECTURE_ABANDON_MS;
}

/** Historique des envois (écran « Envois ») : une entrée par action accusée, la plus récente d'abord, 60 au plus. */
export function ajouterHistorique(hist, entree, max = 60) {
  return [entree, ...(hist || []).filter(h => h.id !== entree.id)].slice(0, max);
}

/** Relance d'une synchro demandée pendant qu'une autre tourne (MOB-04) : au lieu d'être ignorée, la demande est
 * notée et exécutée dès la fin de la synchro en cours. `executer` est la synchro elle-même (async). */
/** Dépose une action désignée par son id. Figée pendant le dépôt (`depot`) : une correction faite entre-temps ne peut pas
 * se glisser sous un identifiant déjà parti. `lire()` rend la liste actuelle (elle peut être remplacée entre-temps). */
export async function deposer(lire, id, envoyer) {
  const trouver = () => lire().find(x => x.id === id), a = trouver();
  if (!a || a.etat !== 'a_envoyer') return false;
  a.depot = true;
  try {
    await envoyer(a);
    const b = trouver(); if (b) { b.etat = 'envoyee'; b.envoye_at = new Date().toISOString(); }
    return true;
  } finally { const b = trouver(); if (b) delete b.depot; }
}

export function planificateur(executer) {
  let enCours = null, relance = false;
  function lancer(arg) {
    if (enCours) { relance = true; return enCours; }
    enCours = (async () => {
      let a = arg, err = null;
      try {
        // une erreur n'empêche pas la relance demandée entre-temps ; la dernière est renvoyée à l'appelant
        do { relance = false; try { await executer(a); err = null; } catch (e) { err = e; } a = undefined; } while (relance);
      } finally { enCours = null; }
      if (err) throw err;
    })();
    return enCours;
  }
  return { lancer, get occupe() { return !!enCours; } };
}
