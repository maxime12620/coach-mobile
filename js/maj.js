// Mises à jour de l'appli Android « Coach » depuis l'appli (sans rescanner le QR code). Sans effet dans la PWA :
// window.coachNatif.maj n'existe que dans l'appli (couche native android-app/web-compat/coach-natif.js, module MajPlugin).
// 1. Contenu (écrans, textes, calculs) : quand version.json annonce un contenu plus récent construit pour le même code
//    natif, il est téléchargé en arrière-plan (empreinte SHA-256 vérifiée par le module natif), puis « Mettre à jour »
//    recharge l'appli. Au lancement suivant, un contenu prêt s'applique seul s'il n'y a rien en cours de saisie. S'il
//    ne démarre pas, le module natif revient à la version précédente.
// 2. Appli complète (APK, quand le code natif change) : bandeau « Nouvelle version de l'appli · Mettre à jour » :
//    téléchargement, puis installeur Android ; l'utilisateur confirme, et la première fois autorise Coach à installer.
// Jamais pendant une saisie non envoyée : on propose d'abord d'envoyer.
// Recherche au lancement et à la reprise (au plus une fois par heure), après chaque synchro (bouton Synchroniser et
// synchro automatique, au plus une fois par minute), ou à la demande dans Réglages. Une mise à jour trouvée s'affiche
// d'elle-même dans un bandeau à un seul bouton « Mettre à jour » (contenu comme appli complète).
// Fonctions pures et contrôleur `creer(natif, ctx)` sans DOM : testés par tests/maj.test.mjs.
import { brouillonNonEnvoye } from './etat.js';

export const INTERVALLE_MS = 3600e3;
/** Écart minimal entre deux recherches déclenchées par une synchro (la synchro peut repartir toutes les minutes). */
export const ECART_SYNCHRO_MS = 60e3;
const CLE_DERNIERE = 'coach-maj-derniere';
const HEX64 = /^[0-9a-f]{64}$/, NATIF = /^[0-9a-f]{16}$/;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pl = (n, s, p) => `${n} ${n > 1 ? p : s}`;

/** Compare deux versions faites de segments numériques (« 1.0.245 », « 20261212143005 ») : -1, 0 ou 1. */
export function comparerVersions(a, b) {
  const x = String(a ?? '').split(/[.-]/), y = String(b ?? '').split(/[.-]/);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = (x[i] ?? '0').replace(/^0+(?=.)/, ''), q = (y[i] ?? '0').replace(/^0+(?=.)/, '');
    const n = /^\d+$/.test(p) && /^\d+$/.test(q);
    const c = n ? (p.length - q.length || (p < q ? -1 : p > q ? 1 : 0)) : p.localeCompare(q);
    if (c) return c < 0 ? -1 : 1;
  }
  return 0;
}

/** Contrôle version.json et résout ses adresses (https, même hôte que le manifeste). Lève une erreur sinon. */
export function lireManifeste(m, base) {
  const ko = q => { throw new Error(`Fichier de version invalide (${q})`); };
  if (!m || typeof m !== 'object' || m.format !== 1) ko('format');
  const b = new URL(base);
  const adresse = u => {
    let x; try { x = new URL(String(u || ''), b); } catch (e) { ko('adresse'); }
    if (x.protocol !== 'https:' || x.host !== b.host) ko('adresse');
    return x.href;
  };
  const r = {};
  if (m.apk) {
    const a = m.apk;
    if (!Number.isInteger(a.versionCode) || !NATIF.test(a.natif) || !HEX64.test(a.sha256)) ko('appli');
    r.apk = { versionCode: a.versionCode, versionName: String(a.versionName || a.versionCode), natif: a.natif, url: adresse(a.url), sha256: a.sha256, taille: +a.taille || 0 };
  }
  if (m.web) {
    const w = m.web;
    if (!/^\d{1,20}$/.test(String(w.version)) || !NATIF.test(w.natif) || !HEX64.test(w.sha256)) ko('contenu');
    r.web = { version: String(w.version), natif: w.natif, url: adresse(w.url), sha256: w.sha256, taille: +w.taille || 0 };
  }
  return r;
}

/** Que proposer ? `local` : infos du module natif (versionCode, natif, web, refusees).
 * APK si son code natif diffère du nôtre et qu'il est plus récent ; sinon contenu web s'il est plus récent, construit
 * pour notre code natif, et pas déjà refusé (il n'avait pas démarré ici) ; sinon rien. */
export function decider(m, local) {
  if (!m || !local) return null;
  const { apk, web } = m;
  if (apk && apk.versionCode > local.versionCode && apk.natif !== local.natif) return { type: 'apk', ...apk };
  if (web && web.natif === local.natif && comparerVersions(web.version, local.web) > 0 && !(local.refusees || []).includes(web.version)) return { type: 'web', ...web };
  return null;
}

export const aVerifier = (derniere, maintenant, force, ecart = INTERVALLE_MS) => !!force || !derniere || maintenant - derniere >= ecart;

/** Peut-on mettre à jour sans demander ? Non si une fenêtre de saisie est ouverte, si des saisies ne sont pas parties
 * ou si un retour tapé n'est pas envoyé. Ce qui est gardé sur le téléphone (dictée de repas, brouillons) passe la mise à
 * jour : la dictée ne bloque pas. Dans tous les cas, « Mettre à jour quand même » reste possible. */
export function garde({ actions = [], brouillons = [], formulaire = false, retour = false } = {}) {
  const aEnvoyer = actions.filter(a => a.etat === 'a_envoyer').length;
  const nb = brouillons.filter(b => brouillonNonEnvoye(b)).length;
  return { libre: !formulaire && !aEnvoyer && !nb && !retour, formulaire: !!formulaire, aEnvoyer, brouillons: nb, retour: !!retour };
}

/** Message d'erreur en clair, avec quoi faire. */
export function messageErreur(e) {
  switch (e && e.code) {
    case 'RESEAU': return 'Pas de réponse du serveur des mises à jour. Vérifie le réseau, puis réessaie.';
    case 'EMPREINTE': return 'Le fichier reçu ne correspond pas à la version publiée (téléchargement abîmé ou publication en cours). Rien n’a été changé : réessaie dans quelques minutes.';
    case 'SIGNATURE': return 'La nouvelle version n’est pas signée par la même clé : elle ne peut pas remplacer l’appli. Rien n’a été changé.';
    case 'PAQUET': case 'REFUSEE': return (e.message || 'Fichier invalide') + '. Rien n’a été changé.';
    default: return (e && e.message) || 'Erreur inconnue.';
  }
}

const mo = n => (n / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo';
/** « 20261212143005 » -> « 12/12/2026 à 14:30 » */
export const dateVersion = v => /^\d{12}/.test(v || '') ? `${v.slice(6, 8)}/${v.slice(4, 6)}/${v.slice(0, 4)} à ${v.slice(8, 10)}:${v.slice(10, 12)}` : '';
const heure = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

// ---------- vues (HTML, fonctions pures de l'état) ----------
const x = '<button type="button" class="x" data-act="maj-fermer" aria-label="Fermer le message">×</button>';
const bouton = (act, lib) => `<button type="button" class="btn btn-discret maj-act" data-act="${act}">${esc(lib)}</button>`;

/** Bandeau sous l'en-tête : { html, ton } ou null. Il ne disparaît jamais seul (seulement par la croix ou l'action). */
export function vueBandeau(S) {
  if (S.phase === 'application') return { ton: 'info', html: '<span><b>Mise à jour en cours</b> · l’appli redémarre…</span>' };
  if (S.phase === 'apk-telechargement') {
    const p = S.progression || {}, tot = p.total > 0 ? p.total : (S.offre && S.offre.taille) || 0;
    const pc = tot ? ` · ${Math.min(99, Math.floor(100 * (p.recu || 0) / tot))} % de ${mo(tot)}` : '';
    return { ton: 'info', html: `<span><b>Téléchargement de la nouvelle version</b>${pc}, garde l’appli ouverte</span>` };
  }
  if (S.erreur && S.erreur.banniere && !S.erreur.ferme) return { ton: 'erreur', html: `<span><b>Mise à jour impossible</b> · ${esc(S.erreur.texte)}</span>${bouton(S.erreur.action || 'maj-verifier', 'Réessayer')}${x}` };
  if (S.retour) return { ton: 'erreur', html: '<span><b>La nouvelle version n’a pas démarré</b> · l’appli est revenue à la précédente, rien n’est perdu</span>' + x };
  if (S.ferme || !S.offre) return null;
  if (S.phase === 'pret') return { ton: 'info', html: `<span><b>Nouvelle version prête</b> · quelques secondes</span>${bouton('maj-appliquer', 'Mettre à jour')}${x}` };
  if (S.phase === 'apk') return { ton: 'info', html: `<span><b>Nouvelle version de l’appli</b>${S.offre.taille ? ' · ' + mo(S.offre.taille) : ''}</span>${bouton('maj-appliquer', 'Mettre à jour')}${x}` };
  return null;
}

/** Bloc « Appli » de Réglages : version installée, état, « Rechercher une mise à jour ». */
export function vueReglages(S) {
  const i = S.infos || {};
  const contenu = dateVersion(i.web);
  let etat = '', cls = '';
  if (S.verif) etat = 'Recherche en cours, quelques secondes…';
  else if (S.phase === 'telechargement') etat = 'Téléchargement de la nouvelle version…';
  else if (S.phase === 'apk-telechargement') etat = 'Téléchargement de la nouvelle version de l’appli…';
  else if (S.erreur) { etat = S.erreur.texte; cls = ' res-ko'; }
  else if (S.phase === 'pret') etat = 'Nouvelle version prête.';
  else if (S.phase === 'apk') etat = `Nouvelle version de l’appli disponible${S.offre && S.offre.taille ? ' (' + mo(S.offre.taille) + ')' : ''}.`;
  else if (S.aJour && S.verifieA) { etat = 'À jour · vérifié à ' + heure(S.verifieA); cls = ' res-ok'; }
  const occupe = S.verif || ['telechargement', 'apk-telechargement', 'application'].includes(S.phase);
  const action = S.phase === 'pret' || S.phase === 'apk' ? 'Mettre à jour' : '';
  return '<section class="reglages-bloc" id="maj-reglages"><h2 class="titre-section">Appli</h2>' +
    `<p class="texte-doux">Version ${esc(i.versionName || '?')}${contenu ? ' · contenu du ' + contenu : ''}</p>` +
    `<p class="res${cls}" role="status">${esc(etat)}</p>` +
    (action ? `<button class="btn btn-principal btn-large" type="button" data-act="maj-appliquer"${occupe ? ' disabled' : ''}>${action}</button>` : '') +
    `<button class="btn btn-secondaire btn-large" type="button" data-act="maj-verifier"${occupe ? ' disabled' : ''}>${S.verif ? 'Recherche…' : 'Rechercher une mise à jour'}</button>` +
    '</section>';
}

// ---------- contrôleur (sans DOM) ----------
// natif : coachNatif.maj (ou un faux dans les tests). ctx :
//   etatSaisie() -> { actions, brouillons, formulaire }   envoyer() -> Promise (synchro)   voirEnvois()
//   feuille(titre, html), fermerFeuille()                  rendu() : l'état a changé (bandeau, Réglages)
//   stockage { lire(cle), ecrire(cle, valeur) }            maintenant() -> ms
export function creer(natif, ctx) {
  const S = { infos: null, phase: null, offre: null, erreur: null, retour: '', ferme: false, verif: false, aJour: false, verifieA: null, progression: null, attenteAutorisation: false, apkPret: false, quitte: false, feuille: false };
  const maintenant = () => (ctx.maintenant ? ctx.maintenant() : Date.now());
  const rendu = () => { try { ctx.rendu && ctx.rendu(S); } catch (e) { console.error('maj : affichage', e); } };
  const occupe = () => S.verif || S.quitte || ['telechargement', 'apk-telechargement', 'application'].includes(S.phase);
  const lireDerniere = () => { try { return +ctx.stockage.lire(CLE_DERNIERE) || null; } catch (e) { return null; } };
  const ecrireDerniere = t => { try { ctx.stockage.ecrire(CLE_DERNIERE, String(t)); } catch (e) { console.warn('maj : date de recherche non gardée', e); } };
  const erreur = (e, banniere, action) => { console.error('maj', e); S.erreur = { texte: messageErreur(e), banniere, action }; };
  const feuille = (titre, html) => { S.feuille = true; ctx.feuille(titre, html); };
  const fermerFeuille = () => { if (S.feuille) { S.feuille = false; ctx.fermerFeuille(); } };

  if (natif.surProgression) {
    natif.surProgression(p => { if (p && p.type === 'apk' && S.phase === 'apk-telechargement') { S.progression = p; rendu(); } });
  }

  async function demarrer() {
    const r = await natif.confirmer();  // l'appli a démarré : un contenu en essai est gardé
    S.infos = r; S.retour = r.retour || '';
    rendu();
    // contenu prêt depuis la dernière fois : appliqué tout de suite au lancement, si rien n'est en cours de saisie
    if (r.webPret && comparerVersions(r.webPret, r.web) > 0) {
      S.offre = { type: 'web', version: r.webPret }; S.phase = 'pret';
      if (garde(ctx.etatSaisie()).libre) return appliquerWeb();
      rendu();
    }
    return verifier(false);
  }

  // origine : 'synchro' (après une synchro : écart d'une minute au lieu d'une heure), sinon lancement, reprise ou
  // Réglages. Une recherche automatique n'affiche une erreur réseau que dans Réglages.
  async function verifier(force, origine) {
    if (occupe()) return;
    const t = maintenant();
    if (!aVerifier(lireDerniere(), t, force, origine === 'synchro' ? ECART_SYNCHRO_MS : INTERVALLE_MS)) return;
    S.verif = true; if (force) { S.erreur = null; S.aJour = false; }
    rendu();
    try {
      const m = lireManifeste(await natif.lireManifeste(), natif.manifeste);
      S.infos = await natif.infos();
      ecrireDerniere(t); S.verifieA = t;
      const o = decider(m, S.infos);
      const meme = S.offre && o && S.offre.type === o.type && String(S.offre.version ?? S.offre.versionCode) === String(o.version ?? o.versionCode);
      if (!meme) { S.ferme = false; S.apkPret = false; }
      S.erreur = null;
      if (!o) { S.offre = null; S.phase = null; S.aJour = true; return; }
      S.aJour = false; S.offre = o;
      if (o.type === 'apk') { S.phase = 'apk'; return; }
      if (S.infos.webPret === o.version) { S.phase = 'pret'; return; }
      S.phase = 'telechargement'; S.verif = false; rendu();
      try {
        S.infos = await natif.telechargerWeb({ url: o.url, sha256: o.sha256, version: o.version });
        S.phase = 'pret';
      } catch (e) {
        S.phase = null; S.offre = null;
        // un fichier altéré se signale toujours ; une coupure réseau en tâche de fond, seulement dans Réglages
        erreur(e, force || (e && e.code !== 'RESEAU'), 'maj-verifier');
      }
    } catch (e) {
      erreur(e, !!force, 'maj-verifier');
    } finally { S.verif = false; rendu(); }
  }

  function demanderEnvoi(g, note) {
    if (g.formulaire) {
      return feuille('Saisie en cours', '<p>Une fenêtre de saisie est ouverte. Termine-la et envoie-la, ou ferme-la, puis relance la mise à jour.</p>' +
        '<p class="texte-doux">Si tu mets à jour quand même, ce qui est tapé dans cette fenêtre et pas encore enregistré est perdu.</p>' +
        '<div class="actions-col"><button type="button" class="btn btn-secondaire btn-large" data-act="maj-quand-meme">Mettre à jour quand même</button>' +
        '<button type="button" class="btn btn-discret btn-large" data-act="maj-plus-tard">Plus tard</button></div>');
    }
    const l = [];
    if (g.retour) l.push('<li>un retour sur l’appli tapé mais pas envoyé (Réglages)</li>');
    if (g.aEnvoyer) l.push(`<li>${pl(g.aEnvoyer, 'saisie pas encore envoyée', 'saisies pas encore envoyées')}</li>`);
    if (g.brouillons) l.push(`<li>${pl(g.brouillons, 'séance de muscu pas envoyée', 'séances de muscu pas envoyées')} : ouvre-la et touche « Envoyer »</li>`);
    feuille('Envoyer d’abord ?', (note ? `<p class="res res-ko" role="status">${esc(note)}</p>` : '') +
      `<p>Avant la mise à jour :</p><ul>${l.join('')}</ul>` +
      (g.retour ? '<p class="texte-doux">Si tu mets à jour quand même, le retour tapé est perdu ; le reste est gardé sur ce téléphone et partira ensuite.</p>'
        : '<p class="texte-doux">Si tu mets à jour quand même, rien n’est perdu : tout reste gardé sur ce téléphone et partira ensuite.</p>') +
      '<div class="actions-col">' +
      (g.aEnvoyer ? '<button type="button" class="btn btn-principal btn-large" data-act="maj-envoyer">Envoyer maintenant</button>' : '') +
      (g.brouillons ? '<button type="button" class="btn btn-principal btn-large" data-act="maj-envois">Voir les envois</button>' : '') +
      (g.retour ? '<button type="button" class="btn btn-principal btn-large" data-act="maj-retour">Voir le retour</button>' : '') +
      '<button type="button" class="btn btn-secondaire btn-large" data-act="maj-quand-meme">Mettre à jour quand même</button>' +
      '<button type="button" class="btn btn-discret btn-large" data-act="maj-plus-tard">Plus tard</button></div>');
  }

  async function envoyerPuisAppliquer(bt) {
    if (bt) { bt.disabled = true; bt.textContent = 'Envoi en cours…'; }
    try { await ctx.envoyer(); } catch (e) { console.error('maj : envoi', e); }
    const g = garde(ctx.etatSaisie());
    if (g.libre) return appliquer(false);
    demanderEnvoi(g, 'Pas encore parti : le réseau manque peut-être. Réessaie, ou mets à jour quand même.');
  }

  async function appliquer(quandMeme) {
    if (!S.offre || occupe()) return;
    fermerFeuille();  // notre propre feuille (« Envoyer d'abord ? ») n'est pas une saisie
    const g = garde(ctx.etatSaisie());
    if (!g.libre && !quandMeme) return demanderEnvoi(g);
    S.erreur = null;
    return S.offre.type === 'web' ? appliquerWeb() : installerApk();
  }

  async function appliquerWeb() {
    S.phase = 'application'; S.quitte = true; rendu();
    try { await natif.activerWeb(); } catch (e) {  // succès : l'appli se recharge sur le nouveau contenu
      S.quitte = false; S.phase = null; S.offre = null;
      erreur(e, true, 'maj-verifier'); rendu();
    }
  }

  function demanderAutorisation() {
    feuille('Autoriser les mises à jour', '<p>Android demande une autorisation, <b>une seule fois</b>, pour que Coach installe ses nouvelles versions.</p>' +
      '<ol><li>Touche « Ouvrir le réglage ».</li><li>Active « Autoriser depuis cette source » (le libellé varie selon le téléphone).</li><li>Reviens dans Coach avec le bouton retour : l’installation continue.</li></ol>' +
      '<div class="actions-col"><button type="button" class="btn btn-principal btn-large" data-act="maj-autoriser">Ouvrir le réglage</button>' +
      '<button type="button" class="btn btn-discret btn-large" data-act="maj-plus-tard">Plus tard</button></div>');
  }

  async function installerApk() {
    const o = S.offre;
    try { S.infos = await natif.infos(); } catch (e) { erreur(e, true, 'maj-appliquer'); return rendu(); }
    if (!S.infos.installAutorise) return demanderAutorisation();
    if (!S.apkPret) {
      S.phase = 'apk-telechargement'; S.progression = { recu: 0, total: o.taille }; rendu();
      try { await natif.telechargerApk({ url: o.url, sha256: o.sha256 }); S.apkPret = true; } catch (e) {
        S.phase = 'apk'; erreur(e, true, 'maj-appliquer'); return rendu();
      }
      S.phase = 'apk'; rendu();
    }
    try { await natif.installerApk(); } catch (e) {
      if (e && e.code === 'AUTORISATION') return demanderAutorisation();
      erreur(e, true, 'maj-appliquer'); rendu();
    }
  }

  /** Après une synchro de l'appli. `manuel` (bouton Synchroniser) : un bandeau refermé pour la même version revient. */
  async function apresSynchro(manuel) {
    if (manuel && S.ferme) { S.ferme = false; rendu(); }
    return verifier(false, 'synchro');
  }

  async function reprise() {
    if (S.quitte) return;
    if (S.attenteAutorisation) {
      S.attenteAutorisation = false;
      try { S.infos = await natif.infos(); } catch (e) { erreur(e, true, 'maj-appliquer'); return rendu(); }
      if (S.infos.installAutorise && S.offre && S.offre.type === 'apk') return installerApk();
      return rendu();
    }
    return verifier(false);
  }

  async function agir(a, t) {
    switch (a) {
      case 'maj-verifier': S.erreur = null; return verifier(true);
      case 'maj-appliquer': return appliquer(false);
      case 'maj-quand-meme': return appliquer(true);
      case 'maj-envoyer': return envoyerPuisAppliquer(t);
      case 'maj-envois': fermerFeuille(); return ctx.voirEnvois();
      case 'maj-retour': fermerFeuille(); return ctx.voirReglages && ctx.voirReglages();
      case 'maj-plus-tard': return fermerFeuille();
      case 'maj-autoriser':
        fermerFeuille(); S.attenteAutorisation = true;
        try { await natif.ouvrirAutorisation(); } catch (e) { S.attenteAutorisation = false; erreur(e, true, 'maj-appliquer'); rendu(); }
        return;
      case 'maj-fermer':
        if (S.erreur && S.erreur.banniere && !S.erreur.ferme) S.erreur.ferme = true;
        else if (S.retour) S.retour = '';
        else S.ferme = true;
        return rendu();
    }
  }

  return { demarrer, verifier, apresSynchro, appliquer, reprise, agir, etat: () => S };
}

// ---------- branchement dans l'appli (js/app.js) ----------
let C = null;

/** Lance les mises à jour (appli Android seulement). ctx : voir creer(), sans rendu ni stockage (fournis ici) ;
 * `rafraichirReglages()` re-rend l'écran Réglages s'il est affiché. */
export function demarrer(ctx) {
  const natif = globalThis.coachNatif && globalThis.coachNatif.maj;
  if (!natif || C) return C;
  const el = document.createElement('div');
  el.id = 'maj'; el.className = 'maj'; el.hidden = true;
  el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
  const haut = document.getElementById('haut');
  if (haut) haut.after(el); else document.body.prepend(el);
  const peindre = S => {
    const v = vueBandeau(S);
    el.hidden = !v;
    el.className = 'maj' + (v && v.ton === 'erreur' ? ' maj-erreur' : '');
    if (v && el.innerHTML !== v.html) el.innerHTML = v.html;
  };
  C = creer(natif, {
    ...ctx,
    stockage: { lire: k => localStorage.getItem(k), ecrire: (k, v) => localStorage.setItem(k, v) },
    rendu: S => { peindre(S); ctx.rafraichirReglages && ctx.rafraichirReglages(); },
  });
  C.demarrer().catch(e => console.error('maj : démarrage', e));
  // retour au premier plan (événement relayé par la couche native) : nouvelle recherche si la dernière date d'une heure
  addEventListener('coach-reprise', () => C.reprise().catch(e => console.error('maj : reprise', e)));
  return C;
}

/** À appeler à la fin de chaque synchro (bouton et automatique) ; sans effet dans la PWA. */
export const apresSynchro = manuel => (C ? C.apresSynchro(!!manuel).catch(e => console.error('maj : après synchro', e)) : undefined);
/** Bloc « Appli » de Réglages (vide dans la PWA). */
export const sectionReglages = () => (C ? vueReglages(C.etat()) : '');
/** Clics data-act="maj-…". */
export const agir = (a, t) => (C ? C.agir(a, t) : undefined);
