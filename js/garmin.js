// Connexion Garmin depuis le téléphone (D95, android-app/GARMIN.md, plan A). Affichage seul ; le déroulé est dans
// app.js : page de connexion Garmin ouverte par l'appli Android (window.coachNatif.garmin), ticket envoyé au serveur
// qui l'échange contre ses jetons. Le mot de passe reste chez Garmin ; les jetons restent sur le serveur.
import { esc } from './plan.js';

/** g : {etat: 'inconnu'|'connecte'|'absent', occupe, etape, res, ok, essais, variante}
 * natif : l'appli Android avec le module Garmin ; serveur : transport serveur (sinon pas de section). */
export function sectionGarmin(g, { natif = false, serveur = false } = {}) {
  if (!serveur) return '';
  let h = '<section class="reglages-bloc"><h2 class="titre-section">Garmin</h2>';
  if (!natif) {
    return h + '<p class="texte-doux">Relier ton compte Garmin depuis le téléphone demande l’appli Android. Sur iPhone, ton compte se relie une fois depuis l’ordinateur de Maxime ; ensuite tout se met à jour seul.</p></section>';
  }
  const occ = !!g.occupe;
  if (g.etat === 'indispo') {
    return h + '<p class="texte-doux">Le serveur n’est pas encore à jour pour relier Garmin depuis le téléphone. Réessaie après sa prochaine mise à jour.</p></section>';
  }
  if (g.etat === 'connecte') {
    h += '<p class="texte-doux">Ton compte Garmin est relié : le serveur récupère tes activités, ton sommeil et ta récupération.</p>' +
      `<button type="button" class="btn btn-secondaire btn-large" data-act="gm-connecter"${occ ? ' disabled' : ''}>${occ ? esc(g.etape || 'Connexion…') : 'Reconnecter Garmin'}</button>` +
      `<button type="button" class="btn btn-discret" data-act="gm-deconnecter"${occ ? ' disabled' : ''}>Déconnecter Garmin</button>`;
  } else {
    h += `<p class="texte-doux">${g.etat === 'inconnu' ? '' : 'Relie ton compte Garmin une seule fois. '}La page de connexion de Garmin s’ouvre : tu y tapes ton e-mail, ton mot de passe et le code éventuel. Ton mot de passe reste chez Garmin, l’appli ne le voit pas.</p>` +
      `<button type="button" class="btn btn-principal btn-large" data-act="gm-connecter"${occ ? ' disabled' : ''}>${occ ? esc(g.etape || 'Connexion…') : 'Connecter Garmin'}</button>`;
  }
  // repli pour le premier essai : l'autre page de connexion de Garmin (portail web), proposé après un échec
  if (g.essais > 0 && !occ) {
    h += `<button type="button" class="btn btn-discret" data-act="gm-variante">${g.variante === 'portail' ? 'Revenir à la page de connexion mobile' : 'Essayer l’autre page de connexion Garmin'}</button>`;
  }
  return h + `<p class="res${g.res ? (g.ok ? ' res-ok' : ' res-ko') : ''}" id="gm-res" role="status">${esc(g.res || '')}</p></section>`;
}

/** Message d'un échec du module natif (page Garmin) : {annule, message}. */
export function messageNatif(e) {
  const code = e && e.code;
  if (code === 'annule') return { annule: true, message: 'Connexion annulée.' };
  if (code === 'sans_ticket') return { annule: false, message: 'Garmin n’a pas renvoyé l’autorisation attendue. Essaie l’autre page de connexion ci-dessous.' };
  if (code === 'reseau') return { annule: false, message: 'Page Garmin injoignable : vérifie le réseau du téléphone.' };
  return { annule: false, message: (e && e.message) || 'Connexion Garmin impossible.' };
}
