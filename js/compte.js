// Connexion par profil et mot de passe, compte du téléphone, administration des profils (D96). Vues sans DOM, testées
// sous Node (tests/compte.test.mjs). Le serveur est intégré à l'appli (serveur.ADRESSE_SERVEUR) : rien à saisir
// d'autre que son prénom (choisi dans la liste) et son mot de passe. La connexion délivre une clé d'appareil (D95),
// rangée dans le coffre du téléphone ; le mot de passe n'est jamais gardé.

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const LONGUEUR_MIN = 8;

/** État initial de la connexion (E.ac). */
export const etatInitial = () => ({
  profils: null, charge: false, erreur: '', choix: '', etape: 'connexion', occupe: false, res: '', ok: false,
  ouvert: false,                                                 // formulaire de connexion déplié (téléphone déjà relié)
  admin: null, adminLu: false, adminRes: '', adminOk: false,     // administration (profil administrateur)
  adminOuvert: false,                                            // bloc d'administration déplié (gardé au rendu)
});

/** Nom donné à la clé de cet appareil (liste des appareils de l'administrateur) : type d'appareil et date. */
export function nomAppareil(g = globalThis, maintenant = new Date()) {
  const ua = (g.navigator && g.navigator.userAgent) || '';
  const type = g.coachNatif ? 'appli Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : 'navigateur';
  const d = `${String(maintenant.getDate()).padStart(2, '0')}/${String(maintenant.getMonth() + 1).padStart(2, '0')}`;
  return `${type}, ${d}`;
}

/** Identifiant proposé pour un prénom : minuscules sans accent, tirets (« Léa-Rose » → « lea-rose »). */
export function identifiantDe(prenom) {
  return String(prenom || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+/, '').replace(/-+$/, '').slice(0, 32);
}

/** Contrôle avant envoi d'un mot de passe choisi : message, ou '' s'il est acceptable. */
export function controleNouveau(m1, m2) {
  if (!m1 || m1.length < LONGUEUR_MIN) return `Mot de passe trop court : ${LONGUEUR_MIN} caractères au moins.`;
  if (m1 !== m2) return 'Les deux mots de passe ne sont pas identiques.';
  return '';
}

const res = (id, texte, ok) => `<p class="res${texte ? (ok ? ' res-ok' : ' res-ko') : ''}" id="${id}" role="status">${esc(texte || '')}</p>`;
const champMdp = (id, lib, aide, auto = 'current-password') => `<div class="champ"><label for="${id}">${lib}</label><div class="mdp-zone"><input type="password" id="${id}" autocomplete="${auto}" autocapitalize="off" spellcheck="false"><button type="button" class="mdp-voir" data-act="mdp-voir" data-for="${id}" aria-pressed="false" aria-label="Afficher le mot de passe">Afficher</button></div>${aide ? `<small>${aide}</small>` : ''}</div>`;
const caseRester = '<label class="cb-ligne"><input type="checkbox" id="ac-rester" checked> Rester connecté sur ce téléphone</label>';

/**
 * Formulaire de connexion : prénom choisi dans la liste des profils du serveur, puis mot de passe.
 * profilFixe : téléphone déjà relié à un profil (transition) : seul ce profil est proposé.
 */
export function formConnexion(ac, { profilFixe = '' } = {}) {
  let h = '<form id="f-ac" class="reglages-form" autocomplete="on">';
  const profils = (ac.profils || []).filter(p => !profilFixe || p.id === profilFixe);
  if (profilFixe) {
    h += `<p class="texte-doux">Profil : <b>${esc((profils[0] && profils[0].prenom) || profilFixe)}</b></p>`;
  } else if (ac.charge && !ac.profils) {
    h += '<p class="texte-doux" role="status">Chargement des profils…</p>';
  } else if (ac.erreur) {
    h += `<p class="alerte" role="status">${esc(ac.erreur)}</p><button type="button" class="btn btn-secondaire btn-large" data-act="ac-profils">Réessayer</button>`;
  } else if (ac.profils && !profils.length) {
    h += '<p class="texte-doux">Aucun profil sur le serveur pour l’instant : demande à Maxime de créer le tien.</p>';
  } else if (ac.profils) {
    h += '<fieldset class="champ"><legend>Qui es-tu ?</legend><div class="seg mots" role="group" aria-label="Profil">' +
      profils.map(p => `<button type="button" data-act="ac-profil" data-p="${esc(p.id)}" aria-pressed="${p.id === ac.choix}"${p.id === ac.choix ? ' class="on"' : ''}>${esc(p.prenom || p.id)}</button>`).join('') +
      '</div></fieldset>';
  }
  const choisi = profilFixe || ac.choix;
  if (ac.etape === 'premier') {
    h += '<p class="texte-doux">Pas encore de mot de passe pour ce profil : choisis-le maintenant. Il servira à connecter tes autres appareils.</p>' +
      champMdp('ac-mdp1', 'Nouveau mot de passe', `${LONGUEUR_MIN} caractères au moins`, 'new-password') +
      champMdp('ac-mdp2', 'Confirme-le', '', 'new-password') + caseRester +
      `<button type="submit" class="btn btn-principal btn-large"${ac.occupe ? ' disabled' : ''}>${ac.occupe ? 'Enregistrement…' : 'Enregistrer et me connecter'}</button>` +
      '<button type="button" class="btn btn-discret" data-act="ac-retour">Retour</button>';
  } else if (choisi || profilFixe) {
    h += champMdp('ac-mdp', 'Mot de passe', '') + caseRester +
      `<button type="submit" class="btn btn-principal btn-large"${ac.occupe ? ' disabled' : ''}>${ac.occupe ? 'Connexion…' : 'Se connecter'}</button>`;
  }
  return h + res('ac-res', ac.res, ac.ok) + '</form>';
}

/** Écran d'accueil d'un téléphone neuf : la connexion, et l'ancien mode GitHub replié (iPhone de Maylis). */
export function ecranAccueil(ac, formGithub) {
  return '<div class="reglages"><p class="intro">Bienvenue. Connecte-toi pour retrouver tes entraînements.</p>' +
    `<section class="carte reglages-bloc"><h2 class="titre-section">Connexion</h2>${formConnexion(ac)}</section>` +
    `<details class="carte reglages-bloc"><summary><b>Autre mode</b><small>données par GitHub</small></summary>${formGithub}</details>` +
    '</div>';
}

/**
 * Section « Compte » d'un téléphone relié au serveur.
 * cfg : réglages ; prenom : prénom du profil ; cle : le téléphone a une clé d'appareil (connexion par mot de passe).
 */
export function sectionCompte(ac, cfg, { prenom = '', cle = false } = {}) {
  const qui = esc(prenom || cfg.identifiant || '');
  let h = `<section class="reglages-bloc"><h2 class="titre-section">Compte</h2><p class="texte-doux">Connecté : <b>${qui}</b></p>`;
  if (!cle) {
    h += '<p class="texte-doux">Ce téléphone est relié sans mot de passe. Connecte-le avec ton mot de passe : il restera relié quand le serveur l’exigera.</p>';
    h += ac.ouvert ? formConnexion(ac, { profilFixe: cfg.identifiant })
      : '<button type="button" class="btn btn-principal btn-large" data-act="ac-ouvrir">Me connecter avec mon mot de passe</button>';
  } else {
    h += '<button type="button" class="btn btn-secondaire btn-large" data-act="ac-deconnecter">Se déconnecter</button>';
  }
  if (cfg.owner) h += '<button type="button" class="btn btn-discret" data-act="sv-oublier">Revenir à GitHub</button>';
  return h + '</section>';
}

/** Section d'administration (profil administrateur seulement) : profils, mots de passe, appareils connectés. */
export function sectionAdmin(ac) {
  const a = ac.admin;
  if (!a) return '';
  const profils = (a.profils || []).map(p => `<li class="ligne ligne-statique"><span class="ligne-t"><b>${esc(p.prenom)}</b><small>${esc(p.id)} · ${p.mot_de_passe ? 'mot de passe posé' : 'pas encore de mot de passe'}</small></span>` +
    `<button type="button" class="btn btn-secondaire" data-act="adm-mdp" data-p="${esc(p.id)}">${p.mot_de_passe ? 'Changer' : 'Poser'}</button></li>`).join('');
  const app = a.appareils || [];
  const appareils = app.length ? app.map(x => `<li class="ligne ligne-statique"><span class="ligne-t"><b>${esc(x.appareil)}</b><small>${esc(x.profil === '*' ? 'tous les profils' : x.profil)} · depuis le ${esc(String(x.creee_le || '').slice(0, 10))}${x.actuel ? ' · ce téléphone' : ''}</small></span>` +
    `<button type="button" class="btn btn-discret" data-act="adm-revoquer" data-id="${esc(x.id)}">Révoquer</button></li>`).join('')
    : '<li class="ligne ligne-statique"><span class="ligne-t"><small>Aucun appareil connecté par mot de passe ou par clé.</small></span></li>';
  return `<details class="carte reglages-bloc" id="d-admin"${ac.adminOuvert ? ' open' : ''}><summary><b>Profils et appareils</b><small>administration</small></summary>` +
    `<h3 class="titre-section">Profils</h3><ul class="liste">${profils}</ul>` +
    '<button type="button" class="btn btn-secondaire btn-large" data-act="adm-creer">Créer un profil</button>' +
    `<h3 class="titre-section">Appareils connectés</h3><ul class="liste">${appareils}</ul>` +
    res('adm-res', ac.adminRes, ac.adminOk) + '</details>';
}

/** Contenu de la feuille « mot de passe d'un profil ». */
export function feuilleMotDePasse(p) {
  return `<form id="f-adm" class="reglages-form" data-quoi="mdp" data-p="${esc(p.id)}">` +
    `<p class="texte-doux">Nouveau mot de passe de <b>${esc(p.prenom)}</b>. Les appareils déjà connectés le restent ; révoque-les plus bas si besoin.</p>` +
    champMdp('adm-mdp1', 'Mot de passe', `${LONGUEUR_MIN} caractères au moins`, 'new-password') + champMdp('adm-mdp2', 'Confirme-le', '', 'new-password') +
    '<div class="actions-col"><button type="submit" class="btn btn-principal btn-large">Enregistrer le mot de passe</button><button type="button" class="btn btn-secondaire btn-large" data-act="feuille-fermer">Annuler</button></div>' +
    res('adm-feuille-res', '', false) + '</form>';
}

/** Contenu de la feuille « créer un profil ». */
export function feuilleCreer() {
  return '<form id="f-adm" class="reglages-form" data-quoi="creer">' +
    '<label class="champ" for="adm-prenom"><span>Prénom</span><input type="text" id="adm-prenom" autocomplete="off" maxlength="40"></label>' +
    champMdp('adm-mdp1', 'Mot de passe de départ', `${LONGUEUR_MIN} caractères au moins ; à lui transmettre de vive voix`, 'new-password') + champMdp('adm-mdp2', 'Confirme-le', '', 'new-password') +
    '<div class="actions-col"><button type="submit" class="btn btn-principal btn-large">Créer le profil</button><button type="button" class="btn btn-secondaire btn-large" data-act="feuille-fermer">Annuler</button></div>' +
    res('adm-feuille-res', '', false) + '</form>';
}

/** Contenu de la feuille « révoquer un appareil ». */
export function feuilleRevoquer(x) {
  return `<p>L’appareil « ${esc(x.appareil)} » ne pourra plus rien lire ni envoyer. Il faudra s’y reconnecter avec le mot de passe.${x.actuel ? ' <b>C’est ce téléphone.</b>' : ''}</p>` +
    `<div class="actions-col"><button type="button" class="btn btn-danger btn-large" data-act="adm-revoquer-ok" data-id="${esc(x.id)}">Révoquer</button><button type="button" class="btn btn-secondaire btn-large" data-act="feuille-fermer">Annuler</button></div>` +
    res('adm-feuille-res', '', false);
}

/** Écran plein à l'ouverture quand le serveur refuse la clé du téléphone (absente, révoquée) : connexion directe. */
export function ecranReconnexion(ac, prenom, form) {
  return `<div class="reglages"><p class="intro">Bonjour ${esc(prenom || '')}. Connecte-toi pour retrouver tes entraînements.</p>` +
    `<section class="carte reglages-bloc"><h2 class="titre-section">Connexion</h2>${form}</section></div>`;
}
