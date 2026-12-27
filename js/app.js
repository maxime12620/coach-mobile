// Application : état, synchronisation avec le dépôt de données, fenêtres, actions, glisser-déposer.
import * as C from './crypto.js';
import * as ST from './store.js';
import * as GH from './github.js';
import * as SV from './serveur.js';
import { construire, semaineCourante, esc, fk, jl, jlong, addD, deplacable, opDeplacement, opInterversion, opDepot, opInverse, nouvellesAlertes, muKind, remplacerOuAjouter } from './plan.js';
import * as MU from './muscu.js';
import { agirAnalyse, lire as lireCourbe } from './analyse.js';
import * as AL from './alim.js';
import * as DT from './dictee-vue.js';
import { repasDeLHeure, heureDe } from './dictee.js';
import * as VX from './voix.js';
import * as IA from './ia.js';
import * as YZ from './yazio.js';
import * as PF from './profil.js';
import * as ET from './etat.js';
import * as MAJ from './maj.js';
import { pastille, ICONES } from './ui.js';
import * as RC from './recherche.js';
import * as BA from './base-aliments.js';
import * as PR from './propositions.js';
import * as GM from './garmin.js';
import * as AC from './compte.js';
import * as CO from './coach.js';
import { vPlanning, vAujourdhui, detail, detailHors, nomSeance, formRessenti, ressentiSeance, carteRessenti, niv3, dlgEdition, dlgLien, TYPES_MUSCU } from './vues.js';

const Q = new URLSearchParams(location.search);
const DEMO = Q.get('demo') === '1';
// Aperçu local sur une copie des données (développement : mobile/outils/apercu_local.py) : mode démo, autre fichier,
// autre base locale ; rien ne part sur GitHub.
const APERCU = DEMO && Q.get('apercu') === '1';
const $ = id => document.getElementById(id);
const store = APERCU ? ST.apercu : DEMO ? ST.demo : ST.persistant;

const E = {
  cfg: null, gh: null, snap: null, etag: null, M: null,
  actions: [],      // actions locales non accusées : {id, created_at, type, payload, etat: 'a_envoyer' | 'envoyee'}
  historique: [],   // actions accusées, plus récentes d'abord (écran « Envois ») : {id, type, lib, payload, created_at, envoye_at, resultat: 'applique'|'refuse', message, at, ignore}
  debriefs: [],     // séances dont le débrief a été accepté par le PC
  ressentis: {},    // ressentis accusés par le PC : {'s<id>' | 'j<date>': {rpe, legs, breath, comment}}
  edition: false, editionJour: false,
  vue: 'jour', onglet: null, cur: -1, saisie: {}, saisieJour: null,
  occupe: false, msg: '', msgErr: false, horsLigne: false, horsLigneForce: false, derniere: null,
  // indicateur (D90) : coche de fin {texte, fin}, envois accusés depuis la dernière coche, relecture automatique
  coche: null, acquitte: false, relecture: { cle: '', depuis: 0 },
  synchroServeur: false, // D92 : synchro Garmin en cours sur le serveur (indicateur qui tourne)
  ecranPlein: null, // 'reglages' | 'envois' : écrans ouverts depuis l'en-tête, refermés par « ‹ » ou le bouton retour
  // saisie muscu (D68) : brouillons gardés sur le téléphone jusqu'à l'accusé du PC, exercices ajoutés à la main
  mu: { brouillons: [], perso: {}, cur: null, choix: false, menu: null, filtre: { typ: '', q: '', n: 0 } },
  retours: [],      // retours sur l'appli envoyés depuis ce téléphone (D75) : {id, date, screen, text}
  retourSaisie: { text: '', screen: '' },
  // alimentation (D78) : jour affiché, onglet, « Pourquoi » déplié, fenêtre des tendances, fenêtre de saisie
  al: { date: null, onglet: 'jour', pourquoi: false, fen: '7', dlg: null, annuler: {}, dict: null },
  // Yazio (D87) : session du téléphone et aliments pas encore envoyés
  yz: { natif: false, connecte: false, perdu: false, email: '', file: [], erreur: '', occupe: false },
  yzAl: [],  // aliments choisis hors catalogue (Yazio D88, base ouverte D94), en attendant le catalogue de l'instantané
  // dictée avec IA (D91) : une clé Groq est enregistrée ici ; serveur (D94) : false si le serveur n'a pas de clé
  ia: { cle: false, res: '', ok: false, occupe: false, serveur: null },
  // D95 : compte Garmin relié au serveur, connexion par la page Garmin (appli Android)
  gm: { etat: 'inconnu', occupe: false, etape: '', res: '', ok: false, essais: 0, variante: 'mobile', lu: false },
  // D96 : connexion par profil et mot de passe, compte du téléphone, administration (profil administrateur)
  ac: AC.etatInitial(),
  // D97 : coach IA (Groq par le serveur) : discussion, propositions, mémoire
  co: CO.etatInitial(),
};

// ---------- persistance ----------
const sauverActions = () => store.ecrire('actions', E.actions);
const sauverHistorique = () => store.ecrire('historique', E.historique);
const sauverMuscu = () => store.ecrire('muscu', { brouillons: E.mu.brouillons, perso: E.mu.perso });

// Transport (D92) : le serveur si une adresse est réglée, sinon le dépôt GitHub comme avant (Maylis reste sur GitHub).
let jetonServeur = '';  // jeton d'appareil facultatif : coffre natif si présent, sinon IndexedDB
function client(cfg) {
  if (DEMO) return GH.demo({ chiffrerJSON: C.chiffrerJSON, dechiffrerJSON: C.dechiffrerJSON, phrase: cfg.phrase, horsLigne: () => E.horsLigneForce || !navigator.onLine, fichier: APERCU ? 'apercu/instantane.json' : 'demo/instantane.json' });
  if (cfg.serveur) return SV.serveur({ url: cfg.serveur, jeton: jetonServeur, identifiant: cfg.identifiant });
  return GH.reel(cfg);
}
const parServeur = () => !!(E.gh && E.gh.serveur);
const coffre = () => (!DEMO && window.coachNatif && window.coachNatif.coffre) || null;
async function lireJeton() { const c = coffre(); return (c ? await c.lire(SV.CLE_JETON) : await store.lire('serveur_jeton')) || ''; }
async function garderJeton(j) {
  const c = coffre();
  if (!c) return store.ecrire('serveur_jeton', j || null);
  return j ? c.ecrire(SV.CLE_JETON, j) : c.effacer(SV.CLE_JETON);
}

function modele() {
  if (!E.snap) { E.M = null; return; }
  const pend = E.actions.filter(a => ['move_session', 'swap_sessions', 'strength_session', 'delete_session', 'edit_session', 'delete_strength_session'].includes(a.type));
  E.M = construire(E.snap, pend, DEMO && E.snap.today ? { T: E.snap.today.date } : {});
}

// ---------- libellés ----------
function libAction(a) {
  const S = E.M ? E.M.S : [], t = id => { const s = S.find(x => x.id === id); return s ? (s.sp === 'r' ? s.t : s.lab || s.t) : 'séance ' + id; };
  const p = a.payload || {};
  switch (a.type) {
    case 'move_session': return `${t(p.session_id)} déplacée au ${jl(p.to_date)}`;
    case 'swap_sessions': return `${t(p.a_id)} et ${t(p.b_id)} interverties`;
    case 'feeling': return 'Ressenti' + (p.session_id ? ' · ' + t(p.session_id) : ' du jour');
    case 'pain': return 'Douleur' + (p.zone ? ' · ' + p.zone : '');
    case 'debrief_todo': return 'Débrief · ' + t(p.session_id);
    case 'sync_request': return 'Demande de mise à jour';
    case 'strength_session': return 'Muscu · ' + (MU.libTyp(E.snap, p.title) || 'séance') + ' · ' + jl(p.date);
    case 'delete_session': return 'Suppression · ' + t(p.session_id);
    case 'edit_session': return 'Intitulé et type · ' + (p.title || t(p.session_id));
    case 'delete_strength_session': return 'Suppression d’une séance de muscu';
    case 'link_activity': return 'Rattachement d’une activité';
    case 'proposal_decision': return PR.libelleDecision(p);
    case 'app_feedback': return 'Retour sur l’appli';
    case 'meal_item': return `Alimentation · ${p.op === 'add' ? 'ajout' : p.op === 'update' ? 'modification' : 'retrait'}${p.label ? ' · ' + p.label : ''}${p.date ? ' · ' + jl(p.date) : ''}`;
    case 'water': return `Eau · ${AL.litres(p.ml)} · ${jl(p.date)}`;
    default: return 'Autre modification';
  }
}

// ---------- synchronisation ----------
function message(t, err) { E.msg = t; E.msgErr = !!err; entete(); }

// Dépose une demande de synchro Garmin pour le PC (`coach mobile tick`) : une seule en attente, et au plus une
// toutes les 10 min à l'ouverture ou au retour sur l'appli (le bouton passe outre ce délai).
async function demanderSynchro(manuel) {
  if (!E.cfg || parServeur()) return;  // serveur : synchroServeur, sans action en file
  if (E.actions.some(a => a.type === 'sync_request')) return;
  const der = await store.lire('demande');
  if (!manuel && der && Date.now() - new Date(der) < 10 * 60e3) return;
  await store.ecrire('demande', new Date().toISOString());
  E.actions.push({ id: C.uuid(), created_at: isoLocal(new Date()), type: 'sync_request', payload: {}, etat: 'a_envoyer' });
  await sauverActions();
}

// Sel PBKDF2 propre à ce téléphone (D90) : tiré une fois, gardé, réutilisé pour chaque action. Il voyage dans
// l'enveloppe (le PC le relit) ; la clé dérivée reste en cache (crypto.js) : plus de dérivation d'une seconde par
// envoi. L'IV reste neuf à chaque message.
let selAppareil = null;
async function sel() {
  if (selAppareil) return selAppareil;
  const s = await store.lire('sel');
  try { if (s) { const u = C.unb64(s); if (u.length === 16) return (selAppareil = u); } } catch (e) { /* illisible : on en tire un autre */ }
  const u = C.nouveauSel();
  await store.ecrire('sel', C.b64(u));
  return (selAppareil = u);
}

// MOB-04 : une synchro demandée pendant qu'une autre tourne n'est plus ignorée ; elle repart dès la fin de celle-ci
// (une saisie faite pendant la synchro d'ouverture part donc tout de suite, sans attendre la minuterie).
const SYNC = ET.planificateur(syncUneFois);
// D96 : changée par la connexion et l'effacement. Une synchro partie avant n'écrit plus rien après ses attentes
// (sinon l'instantané d'un profil déconnecté réapparaîtrait pour le profil suivant).
let generation = 0;
function synchroniser(manuel) {
  if (!E.cfg) return Promise.resolve();
  return SYNC.lancer(manuel).catch(e => console.error('synchro', e));
}
// `manuel` : true (bouton), false/undefined (automatique), 'relecture' (D90 : relecture discrète de l'instantané en
// attendant un accusé ; ni demande de synchro Garmin, ni indicateur « Mise à jour… », ni re-rendu si rien n'a changé).
async function syncUneFois(manuel) {
  if (!E.cfg) return;
  const gen = generation, perimee = () => gen !== generation;
  const discret = manuel === 'relecture';
  let change = !discret;
  if (!discret) {
    await demanderSynchro(manuel);
    E.occupe = true; entete(); if (E.ecranPlein === 'envois') rendre();
  }
  try {
    // 1. envoi des actions en file. Serveur (D92) : en clair, accusé dans la réponse, traité tout de suite (coche).
    const recus = [];
    try {
      for (const { id } of E.actions.filter(x => x.etat === 'a_envoyer' && !(x.retenu > Date.now()))) {
        try {
          await ET.deposer(() => E.actions, id, async a => {
            if (parServeur()) { recus.push((await E.gh.deposerAction(a)).ack); return; }
            const env = await C.chiffrerJSON({ id: a.id, created_at: a.created_at, type: a.type, payload: a.payload }, E.cfg.phrase, await sel());
            await E.gh.deposerAction(a.id, JSON.stringify(env));
          });
        } catch (e) {
          // action refusée d'office par le serveur (corps invalide) : refus, elle ne bloque pas la file
          if (!(parServeur() && e.code === 400)) throw e;
          recus.push(SV.refusLocal(id, e.message));
        }
        await sauverActions();
        change = true;
        entete();
      }
    } finally { if (recus.length) traiterAcks(recus); }
    // 2. instantané (requête conditionnelle)
    const r = await E.gh.lireInstantane(E.etag);
    if (perimee()) return;
    if (!r.inchange) {
      change = true;
      let snap = r.snap;
      if (snap === undefined) {
        let env;
        try { env = JSON.parse(r.texte); } catch (e) { throw new Error('Données reçues illisibles'); }
        snap = await C.dechiffrerJSON(env, E.cfg.phrase);
        if (perimee()) return;
      }
      E.snap = snap; E.etag = r.etag;
      traiterAcks();
      if (snap.nutrition && snap.nutrition.yazio_app) await store.ecrire('yz_app', snap.nutrition.yazio_app);
      await store.ecrire('snap', snap);
      await store.ecrire('etag', r.etag);
      await realignerYazio();
      await elaguerYzAl();
    }
    E.derniere = new Date().toISOString(); E.horsLigne = false;
    await store.ecrire('derniere', E.derniere);
    const reste = r.quota && r.quota.reste;
    message(reste != null && reste < 500 ? `Limite d’échanges presque atteinte : ${reste} restants pour l’heure` : '');
  } catch (e) {
    if (perimee()) return;
    change = true;
    E.horsLigne = e.code === 0;
    // Clé absente, refusée ou révoquée (exigence active) : l'écran de connexion s'ouvre tout seul, pas de détour par Réglages
    if (parServeur() && e.code === 401 && !DEMO) {
      if (!E.reconnexion) { E.reconnexion = true; E.ecranPlein = null; Object.assign(E.ac, { etape: 'connexion', res: '', ok: false, occupe: false }); message(''); rendre(); }
      return;
    }
    if (E.horsLigne) message(parServeur() && e.message === SV.MSG_TAILSCALE ? e.message : '');
    else if (e.code === 404 && !E.snap) message('Aucune donnée publiée pour ce profil pour l’instant.', true);
    else message(e.message || 'La mise à jour a échoué.', true);
  } finally {
    E.occupe = false;
    if (!change || perimee()) { entete(); return; }
    modele(); rendre();
    if (!discret) {
      // appli Android : chaque synchro (bouton ou automatique) cherche aussi une mise à jour (au plus une fois par minute)
      if (!E.horsLigne) MAJ.apresSynchro(manuel);
      if (!E.horsLigne && parServeur()) synchroServeur(manuel).catch(e => console.error('synchro serveur', e));
      envoyerYazio();  // aliments restés en attente (hors ligne au moment de la saisie)
    }
    // fenêtre de détail ouverte : la rafraîchir, sauf pendant une saisie
    const saisie = c.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName);
    if (ouverte && E.ecran === 'detail' && !saisie) {
      const sc = c.parentNode.scrollTop; montrer(E.cur); c.parentNode.scrollTop = sc;
    }
  }
}

// Accusés de l'instantané : chaque action accusée quitte la file et entre dans l'historique (écran « Envois »), avec
// son résultat et son heure ; un refus y reste jusqu'à « Refaire » ou « Ignorer ».
// `extra` : accusés reçus directement du serveur (D92), avant la relecture de l'instantané.
function traiterAcks(extra) {
  const acks = new Map([...((E.snap && E.snap.acks) || []), ...(extra || [])].map(a => [a.id, a]));
  const restent = [];
  modele();
  for (const a of E.actions) {
    const k = acks.get(a.id);
    if (!k) { restent.push(a); continue; }
    if (a.type === 'strength_session') {
      // accusé : le brouillon envoyé (et non retouché depuis) laisse place à la séance du PC ; refus : il reste
      const b = E.mu.brouillons.find(x => x.action_id === a.id);
      if (b && k.result === 'conflict') { b.etat = 'local'; b.erreur = k.message || 'refusée'; }
      else if (b && b.etat === 'envoye') E.mu.brouillons = E.mu.brouillons.filter(x => x !== b);
    }
    if (a.type !== 'sync_request') {
      if (k.result !== 'conflict') E.acquitte = true;
      E.historique = ET.ajouterHistorique(E.historique, {
        id: a.id, type: a.type, lib: libAction(a), payload: a.payload, created_at: a.created_at, envoye_at: a.envoye_at || null,
        resultat: k.result === 'conflict' ? 'refuse' : 'applique', message: k.message || '', at: k.at || new Date().toISOString(),
      });
    }
    if (k.result === 'conflict') continue;
    if (a.type === 'debrief_todo' && !E.debriefs.includes(a.payload.session_id)) E.debriefs.push(a.payload.session_id);
    else if (a.type === 'feeling') {
      const p = a.payload;
      E.ressentis[p.session_id != null ? 's' + p.session_id : 'j' + p.date] = { rpe: p.rpe, legs: p.legs, breath: p.breath, comment: p.comment };
    }
  }
  E.actions = restent;
  sauverActions(); sauverHistorique(); sauverMuscu(); store.ecrire('debriefs', E.debriefs); store.ecrire('ressentis', E.ressentis);
  // le vert « Pris en compte » s'efface tout seul : rafraîchir une fois passé son délai
  setTimeout(() => { if (!ouverte) rendre(); }, ET.APPLIQUE_MS + 100);
}

// Synchro Garmin/Yazio sur le serveur (D92) : à l'ouverture et au retour sur l'appli au plus une fois toutes les
// 10 min, et à chaque appui sur « Mettre à jour » (force). L'indicateur tourne tant que le serveur synchronise (état
// relu toutes les 3 s), puis l'instantané est relu et la coche s'affiche. Jamais attendue par la synchro elle-même.
let suiviServeur = false;
async function synchroServeur(manuel) {
  if (suiviServeur || !parServeur()) return;
  const force = manuel === true;
  const der = await store.lire('demande');
  if (!force && der && Date.now() - new Date(der) < 10 * 60e3) return;
  await store.ecrire('demande', new Date().toISOString());
  const sv = E.gh;
  let st;
  try { st = await sv.demanderSynchro(force); } catch (e) { console.warn('synchro serveur non demandée', e); return; }
  if (!st.started && !st.running) return;  // faite il y a moins de 5 min : rien à attendre
  suiviServeur = true; E.synchroServeur = true; entete();
  let fin;
  try { fin = await SV.suivreSynchro(sv); } finally { suiviServeur = false; E.synchroServeur = false; }
  if (E.gh !== sv) return;  // transport changé entre-temps
  await synchroniser('relecture');
  const err = fin && (fin.erreur || fin.last_error);
  if (err) message('Synchro du serveur : ' + err, true); else entete();
}

// Une correction d'une saisie encore en file (même séance, même brouillon) remplace l'action au lieu de s'ajouter.
async function ajouterAction(type, payload) {
  const r = remplacerOuAjouter(E.actions, { id: C.uuid(), created_at: isoLocal(new Date()), type, payload, etat: 'a_envoyer' });
  E.actions = r.actions;
  const a = r.action;
  await sauverActions();
  modele(); rendre();
  synchroniser();
  return a;
}

const heure = d => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
// Saisies d'alimentation : millisecondes dans l'heure de création, pour que le PC les applique dans l'ordre (ajout
// puis correction dans la même seconde).
const isoMs = d => isoLocal(d).replace(/([+-]\d\d:\d\d)$/, '.' + String(d.getMilliseconds()).padStart(3, '0') + '$1');
function isoLocal(d) {
  const o = -d.getTimezoneOffset(), s = o >= 0 ? '+' : '-', a = Math.abs(o);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${s}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}

// ---------- en-tête : retour, titre de l'écran, profil, indicateur unique d'envoi, réglages ----------
const quand = d => {
  const auj = new Date(), hier = new Date(auj); hier.setDate(auj.getDate() - 1);
  const meme = (a, b) => a.toDateString() === b.toDateString();
  return meme(d, auj) ? 'à ' + heure(d) : meme(d, hier) ? 'hier à ' + heure(d) : `le ${d.getDate()}/${String(d.getMonth() + 1).padStart(2, '0')} à ${heure(d)}`;
};
const VUES = [['jour', 'Aujourd’hui'], ['plan', 'Planning'], ['muscu', 'Muscu'], ['alim', 'Alimentation'], ['coach', 'Coach']];
// D97 : l'onglet Coach n'existe qu'avec le serveur (le coach IA passe par lui ; Maylis sur GitHub ne l'a pas)
const vuesVisibles = () => VUES.filter(v => v[0] !== 'coach' || parServeur());
const ANCIENNES = { fil: 'plan', agenda: 'plan', focus: 'plan' };
const editeurMuscu = () => E.vue === 'muscu' && !E.ecranPlein && (!!brouillon() || E.mu.choix);
function titreEcran() {
  if (!E.cfg) return 'Premier lancement';
  if (E.ecranPlein === 'reglages') return 'Réglages';
  if (E.ecranPlein === 'envois') return 'Envois';
  if (E.vue === 'muscu' && E.mu.choix) return 'Nouvelle séance';
  if (E.vue === 'muscu' && brouillon()) { const b = brouillon(); return MU.libTyp(E.snap, b.typ) || 'Muscu'; }
  return (vuesVisibles().find(v => v[0] === E.vue) || VUES[0])[1];
}
const cocheActive = () => (E.coche && E.coche.fin > Date.now() ? E.coche.texte : null);
const resume = () => ET.resumeSynchro({ actions: E.actions, brouillons: E.mu.brouillons, historique: E.historique, occupe: E.occupe || E.synchroServeur, horsLigne: E.horsLigne || E.horsLigneForce, erreur: E.msgErr ? E.msg : '', derniere: E.derniere, coche: cocheActive() });
// Icônes de l'indicateur (D90) : flèches qui tournent (synchro, accusé attendu), coche verte, point.
const ICO_SYNC = {
  tourne: '<svg class="ico-tourne" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 0 1-13.7 5.6"/><path d="M4 12a8 8 0 0 1 13.7-5.6"/><path d="M18 3v4h-4"/><path d="M6 21v-4h4"/></svg>',
  coche: '<svg class="ico-coche" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  point: '<svg class="ico-point" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/></svg>',
};
let iconeAvant = null, cocheTm = null;
function poserCoche() {
  const r = resume(), t = ET.cocheApres(iconeAvant, r, E.acquitte);
  if (r.icone !== 'tourne') E.acquitte = false;
  iconeAvant = r.icone;
  if (!t) return r;
  E.coche = { texte: t, fin: Date.now() + ET.APPLIQUE_MS };
  clearTimeout(cocheTm);
  cocheTm = setTimeout(() => { E.coche = null; entete(); if (E.ecranPlein === 'envois' && !ouverte) rendre(); }, ET.APPLIQUE_MS + 50);
  return resume();
}
function entete() {
  $('titre').textContent = titreEcran();
  $('retour').hidden = !(E.cfg && (E.ecranPlein || editeurMuscu()));
  // D79 : un seul profil par téléphone ; son prénom vient de l'instantané (rien d'affiché pour un ancien instantané)
  const pr = E.cfg ? PF.prenomDe(E.snap) : '';
  $('profil').textContent = pr; $('profil').hidden = !pr || !!E.ecranPlein || editeurMuscu();
  if (!DEMO) document.title = E.cfg ? PF.titre(E.snap) : 'Coach';
  const r = poserCoche(), ind = $('indic');
  ind.hidden = !E.cfg;
  ind.className = 'indic indic-' + (r.icone === 'coche' ? 'coche' : r.ton);
  const ico = ind.querySelector('i');
  if (ico.dataset.icone !== r.icone) { ico.dataset.icone = r.icone; ico.innerHTML = ICO_SYNC[r.icone]; }
  ind.setAttribute('aria-pressed', String(E.ecranPlein === 'envois'));
  ind.setAttribute('aria-label', r.texte + ' : voir les envois');
  if ($('indic-txt').textContent !== r.texte) $('indic-txt').textContent = r.texte;
  $('reglages').setAttribute('aria-pressed', String(E.ecranPlein === 'reglages'));
  $('reglages').hidden = !E.cfg;
}

// ---------- vues ----------
// Barre d'onglets en bas : Aujourd'hui, Planning, Muscu, Alimentation ; pastille sur Muscu = séances pas envoyées.
function barreOnglets() {
  const sel = $('sel');
  sel.hidden = !E.cfg;
  if (!E.cfg) { sel.innerHTML = ''; return; }
  const nMu = E.mu.brouillons.filter(b => ET.brouillonNonEnvoye(b) || b.erreur).length;
  const V = vuesVisibles();
  sel.style.gridTemplateColumns = `repeat(${V.length}, minmax(0, 1fr))`;
  sel.classList.toggle('n5', V.length >= 5);  // cinq onglets : libellés un peu plus serrés (360 px sans troncature)
  sel.innerHTML = V.map(([k, n]) => {
    const on = k === E.vue && !E.ecranPlein;
    const badge = k === 'muscu' && nMu ? `<span class="onglet-pastille" aria-label="${nMu} pas envoyée${nMu > 1 ? 's' : ''}">${nMu}</span>` : '';
    return `<button type="button" data-v="${k}"${on ? ' aria-current="page"' : ''}>${ICONES[k]}<span>${n}</span>${badge}</button>`;
  }).join('');
}
function allerVue(v) {
  if (E.vue === 'coach' && v !== 'coach') annulerMicroCoach();
  E.ecranPlein = null; E.vue = v; E.planPlace = false;
  if (v === 'coach') chargerCoach();  // relu à chaque ouverture (propositions décidées ailleurs)
  scrollTo({ top: 0 }); rendre(true);
}
// Planning : la semaine en cours en haut de l'écran, le passé au-dessus (en remontant), la suite en dessous.
function versSemaineCourante() {
  if (!E.M || !E.M.W.length) return;
  const el = $('pw-' + semaineCourante(E.M)); if (!el) return;
  const haut = $('haut').offsetHeight + 4;
  scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + scrollY - haut) });
}
const vide = (texte, bouton) => `<div class="vide"><p>${texte}</p>${bouton || ''}</div>`;

function rendre(defiler) {
  // pendant un glisser, la vue n'est pas reconstruite (la séance tenue disparaîtrait) : rendu à la fin du geste
  if (drag && drag.on) { renduDiffere = true; entete(); return; }
  entete(); barreOnglets();
  const vue = $('vue');
  if (!E.cfg || E.ecranPlein === 'reglages') {
    // pas de re-rendu pendant une saisie dans les réglages (retour sur l'appli) : le clavier reste ouvert
    if (vue.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    vue.innerHTML = ecranReglages();
    if (!E.gm.lu && parServeur() && garminNatif()) lireEtatGarmin();
    if (!E.cfg && !DEMO && E.ac.profils === null && !E.ac.charge && !E.ac.erreur) chargerProfils();
    if (parServeur() && SV.CLE_RE.test(jetonServeur) && !E.ac.adminLu) lireAdmin();
    return;
  }
  if (E.reconnexion && parServeur()) {
    if (vue.contains(document.activeElement) && /INPUT/.test(document.activeElement.tagName)) return;
    vue.innerHTML = AC.ecranReconnexion(E.ac, E.cfg.prenom || PF.prenomDe(E.snap) || E.cfg.identifiant, AC.formConnexion(E.ac, { profilFixe: E.cfg.identifiant }));
    return;
  }
  if (E.ecranPlein === 'envois') { vue.innerHTML = ecranEnvois(); return; }
  if (E.vue === 'coach' && !parServeur()) E.vue = 'jour';
  try { localStorage.setItem('coach-vue', E.vue); } catch (e) { /* stockage indisponible : la vue repart sur Aujourd'hui */ }
  if (E.vue === 'coach') return rendreCoach();
  const M = E.M;
  if (E.vue === 'muscu' && E.snap) {
    // pas de re-rendu pendant une saisie (synchro en arrière-plan) : le clavier et la valeur tapée restent
    const f = document.activeElement;
    if (vue.contains(f) && /INPUT|TEXTAREA|SELECT/.test(f.tagName) && !defiler) return;
    vue.innerHTML = vMuscu();
    return;
  }
  if (E.vue === 'alim' && E.snap) { vue.innerHTML = vAlimentation(); return; }
  if (!M) {
    vue.innerHTML = E.occupe ? vide('Chargement des données…') : vide('Pas encore de données sur ce téléphone.', '<button type="button" class="btn btn-principal" data-act="sync">Mettre à jour</button>');
    return;
  }
  if (E.vue === 'plan') {
    if (!M.W.length) { vue.innerHTML = vide('Aucune séance prévue pour l’instant.'); return; }
    vue.innerHTML = vPlanning(M, ctxDetail());
    if (defiler || !E.planPlace) { versSemaineCourante(); E.planPlace = true; }
    return;
  }
  vue.innerHTML = carteAEnvoyer() + PR.encart(propositions()) + vAujourdhui(M, ctxDetail());
}

// Propositions du coach à décider (D83) : celles de l'instantané, moins celles déjà décidées ici (masquées tout de suite).
const propositions = () => PR.visibles(E.snap, E.actions);
function ouvrirPropositions(garder) {
  E.cur = -1;
  ouvrir(PR.fenetre(propositions()), garder);
}
async function decider(id, decision) {
  const p = propositions().find(x => x.id === id); if (!p) return;
  fermerFeuille();
  await ajouterAction('proposal_decision', PR.actionDecision(p, decision));
  if (propositions().length) ouvrirPropositions(true); else fermer();
  bandeau(decision === 'accept' ? 'Acceptée' : 'Refusée', p.title);
}

// Séances muscu gardées sur ce téléphone (pas envoyées ou refusées) : rappelées en tête d'Aujourd'hui jusqu'à leur envoi.
const titreBrouillon = b => (b.title && b.title !== b.typ ? b.title : MU.libTyp(E.snap, b.typ));
function carteAEnvoyer() {
  const L = E.mu.brouillons.filter(b => ET.brouillonNonEnvoye(b) || b.erreur);
  if (!L.length) return '';
  return `<section class="carte carte-alerte" aria-labelledby="a-envoyer"><h2 id="a-envoyer">${L.length > 1 ? L.length + ' séances muscu pas envoyées' : 'Séance muscu pas envoyée'}</h2><ul class="liste">` +
    L.map(b => `<li><button type="button" class="ligne" data-act="mu-ouvrir" data-u="${esc(b.uid)}"><span class="ligne-t"><b>${jl(b.date)} · ${esc(titreBrouillon(b))}</b><small>${b.erreur ? esc(b.erreur) : 'Gardée sur ce téléphone · touche pour l’ouvrir et l’envoyer'}</small></span>${pastille(ET.etatBrouillon(b, E.actions))}</button></li>`).join('') +
    '</ul></section>';
}

// ---------- écran « Envois » : ce qui attend, ce qui est parti, ce qui a été pris en compte ou refusé ----------
const hm = iso => { const d = new Date(iso); return isNaN(d) ? '' : quand(d); };
// Bouton « Mettre à jour » de l'écran Envois (D90) : flèches qui tournent pendant la synchro, puis coche verte.
function boutonSync() {
  const ch = cocheActive();
  if (E.occupe || E.synchroServeur) return `<button type="button" class="btn btn-secondaire btn-sync" data-act="sync" disabled>${ICO_SYNC.tourne}Mise à jour…</button>`;
  if (ch) return `<button type="button" class="btn btn-secondaire btn-sync btn-sync-ok" data-act="sync">${ICO_SYNC.coche}${esc(ch)}</button>`;
  return `<button type="button" class="btn btn-secondaire btn-sync" data-act="sync">${ICO_SYNC.tourne.replace('ico-tourne', 'ico-repos')}Mettre à jour</button>`;
}
function ecranEnvois() {
  const opts = { enCours: E.occupe };
  const g = E.snap && E.snap.generated_at ? new Date(E.snap.generated_at) : null;
  const gs = E.snap && E.snap.sources && E.snap.sources.garmin_synced_at ? new Date(E.snap.sources.garmin_synced_at) : null;
  const r = resume();
  let h = '<div class="envois">';
  if (E.msgErr && E.msg) h += `<div class="alerte" role="alert"><p><b>${esc(E.msg)}</b></p><p>Vérifie le réseau, puis réessaie. Si le message revient, ouvre les réglages.</p><button type="button" class="btn btn-secondaire" data-act="sync"${E.occupe ? ' disabled' : ''}>Réessayer</button></div>`;
  else if (E.horsLigne || E.horsLigneForce) h += '<div class="alerte alerte-info" role="status"><p><b>Pas de réseau.</b> Tes saisies sont gardées sur ce téléphone et partiront au retour du réseau.</p></div>';
  else if (E.msg) h += `<p class="texte-doux">${esc(E.msg)}</p>`;
  h += `<div class="carte envois-tete"><div><b>${esc(r.texte)}</b><small>${g && !isNaN(g) ? 'Données ' + quand(g) : 'Pas encore de données'}${gs && !isNaN(gs) ? ' · montre lue ' + quand(gs) : ''}</small></div>` +
    boutonSync() + '</div>';
  const enFile = ET.visibles(E.actions).slice().reverse();
  const brouillons = E.mu.brouillons.filter(b => ET.brouillonNonEnvoye(b));
  h += '<h2 class="titre-section">En cours</h2>';
  if (!enFile.length && !brouillons.length) h += vide('Rien en attente. Chaque saisie part dès qu’elle est faite.');
  else {
    h += '<ul class="liste">' +
      brouillons.map(b => `<li><button type="button" class="ligne" data-act="mu-ouvrir" data-u="${esc(b.uid)}"><span class="ligne-t"><b>Muscu · ${esc(titreBrouillon(b))} · ${jl(b.date)}</b><small>Gardée sur ce téléphone : ouvre-la et touche « Envoyer »</small></span>${pastille('local')}</button></li>`).join('') +
      enFile.map(a => { const e = ET.etatAction(a, opts); return `<li class="ligne ligne-statique"><span class="ligne-t"><b>${esc(libAction(a))}</b><small>Faite ${hm(a.created_at)}${a.envoye_at ? ' · envoyée ' + hm(a.envoye_at) : ''}</small></span>${pastille(e, { heure: a.envoye_at || a.created_at })}</li>`; }).join('') +
      '</ul>';
  }
  const H = E.historique.filter(x => !x.ignore || x.resultat !== 'refuse');
  h += '<h2 class="titre-section">Derniers envois</h2>';
  if (!H.length) h += vide('Aucun envoi récent.');
  else {
    h += '<ul class="liste">' + H.map(x => {
      if (x.resultat === 'refuse') {
        const mu = x.type === 'strength_session';
        return `<li class="ligne ligne-statique ligne-refus"><span class="ligne-t"><b>${esc(x.lib)}</b><small>Refusé ${hm(x.at)} : ${esc(x.message || 'raison non précisée')}. ${mu ? 'La séance reste sur ce téléphone.' : 'L’appli est revenue à l’état d’avant.'}</small>` +
          `<span class="ligne-actions"><button type="button" class="btn btn-secondaire" data-act="env-refaire" data-id="${esc(x.id)}">${mu ? 'Ouvrir la séance' : 'Refaire'}</button><button type="button" class="btn btn-discret" data-act="env-ignorer" data-id="${esc(x.id)}">Ignorer</button></span></span>${pastille('refuse')}</li>`;
      }
      return `<li class="ligne ligne-statique"><span class="ligne-t"><b>${esc(x.lib)}</b><small>Pris en compte ${hm(x.at)}</small></span>${pastille('applique')}</li>`;
    }).join('') + '</ul>';
  }
  return h + '</div>';
}
async function refaireEnvoi(id) {
  const x = E.historique.find(h => h.id === id); if (!x) return;
  if (x.type === 'strength_session') {
    const b = E.mu.brouillons.find(y => y.action_id === id || (x.payload && y.uid === x.payload.uid));
    x.ignore = true; await sauverHistorique();
    if (b) { E.ecranPlein = null; E.vue = 'muscu'; return ouvrirBrouillon(b); }
    return rendre();
  }
  x.ignore = true; await sauverHistorique();
  await ajouterAction(x.type, x.payload);
}
async function ignorerEnvoi(id) {
  const x = E.historique.find(h => h.id === id); if (!x) return;
  x.ignore = true;
  const b = x.type === 'strength_session' && E.mu.brouillons.find(y => y.action_id === id);
  if (b) { b.erreur = null; await sauverMuscu(); }  // la séance reste sur le téléphone, « pas envoyée »
  await sauverHistorique(); rendre();
}
function ouvrirEcranPlein(nom) {
  fermer(); fermerFeuille();
  if (E.ecranPlein !== nom) E.defilAvant = scrollY;
  E.ecranPlein = E.ecranPlein === nom ? null : nom;  // même déclencheur : referme
  rendre(); scrollTo({ top: E.ecranPlein ? 0 : E.defilAvant || 0 });
}
function fermerEcranPlein() { if (!E.ecranPlein) return; E.ecranPlein = null; rendre(); scrollTo({ top: E.defilAvant || 0 }); }

// ---------- fenêtres ----------
const fond = $('fond'), c = $('c');
let ouverte = false;
// garder : même fenêtre re-rendue (choix dans un formulaire, envoi) -> la position de défilement est conservée.
// Barre collante en haut de la fenêtre : le titre de la fenêtre (h3#fen-titre), « ‹ Retour » quand la fenêtre est un
// sous-écran d'une séance (Déplacer, Intervertir, Aperçu) et la croix, toujours visibles même sur une longue Analyse.
function barre() {
  const h = c.querySelector('#fen-titre'), t = $('fen-t');
  t.replaceChildren(...(h ? [h] : []));
  $('fen-retour').hidden = !(E.cur >= 0 && c.querySelector('[data-act="retour"],[data-act="annuler"]'));
}
function ouvrir(html, garder) {
  E.ecran = 'autre';
  const sc = c.parentNode.scrollTop;
  c.innerHTML = html;
  barre();
  if (garder && ouverte) { c.parentNode.scrollTop = sc; return; }
  if (!ouverte) { ouverte = true; fond.classList.add('on'); history.pushState({ fen: 1 }, ''); document.body.style.overflow = 'hidden'; }
  c.parentNode.scrollTop = 0;
}
function fermer(parHistorique) {
  if (!ouverte) return;
  couperMicro();
  ouverte = false; fond.classList.remove('on'); document.body.style.overflow = '';
  E.cur = -1; E.pend = null;
  if (!parHistorique && history.state && history.state.fen) history.back();
}
$('x').addEventListener('click', () => fermer());
$('fen-retour').addEventListener('click', () => { E.pend = null; if (seanceCourante()) montrer(E.cur); else fermer(); });
// Clic extérieur : seulement un geste qui commence et finit sur le fond, même pointeur, sans glissement (< 5 px).
function fermetureExterieure(fondEl, fermerFn) {
  let bas = null;
  fondEl.addEventListener('pointerdown', e => { bas = e.target === fondEl ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null; });
  fondEl.addEventListener('pointercancel', () => { bas = null; });
  fondEl.addEventListener('pointerup', e => {
    if (bas && e.pointerId === bas.id && e.target === fondEl && Math.hypot(e.clientX - bas.x, e.clientY - bas.y) < 5) fermerFn();
    bas = null;
  });
}
fermetureExterieure(fond, () => fermer());
addEventListener('popstate', () => { if (ouverte) fermer(true); });

// ---------- D97 : coach IA (Groq par le serveur) ----------
const microCoachPossible = () => VX.enregistrementPossible();
let recCoach = null;
// Construit l'écran la première fois ; ensuite seul le fil et la zone de saisie changent (le clavier reste ouvert).
function rendreCoach() {
  const vue = $('vue');
  if (!vue.querySelector('.co')) {
    vue.innerHTML = CO.vue(E.co, { micro: microCoachPossible() });
    E.co.nVus = -1;
    if (!E.co.etat && !E.co.charge) chargerCoach();
    return majCoach();
  }
  majCoach();
}
function majCoach() {
  const f = $('co-fil'); if (!f) return;
  const n = ((E.co.etat && E.co.etat.messages) || []).length + (E.co.attente ? 1 : 0);
  f.innerHTML = CO.fil(E.co);
  const s = $('co-saisie'), txt = $('co-txt'), avait = !!txt && document.activeElement === txt;
  if (s) s.outerHTML = CO.saisie(E.co, { micro: microCoachPossible() });
  const t2 = $('co-txt');
  if (t2) { ajusterChamp(t2); if (avait && !t2.disabled) { t2.focus(); t2.setSelectionRange(t2.value.length, t2.value.length); } }
  // en bas seulement quand un message s'ajoute (la lecture d'un ancien message n'est pas interrompue)
  if (n !== E.co.nVus) { E.co.nVus = n; requestAnimationFrame(() => scrollTo({ top: document.body.scrollHeight })); }
}
const ajusterChamp = t => { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 160) + 'px'; };
async function chargerCoach() {
  if (!parServeur() || E.co.charge) return;
  const sv = E.gh;
  E.co.charge = true; E.co.erreurEtat = ''; if (E.vue === 'coach') majCoach();
  try { const e = await sv.coachEtat(); if (E.gh === sv) E.co.etat = e; }
  catch (e) { if (E.gh === sv) E.co.erreurEtat = CO.messageErreur(e); }
  finally { E.co.charge = false; if (E.vue === 'coach' && !E.ecranPlein) rendreCoach(); }
}
async function envoyerCoach(texte, oral) {
  texte = String(texte || '').trim();
  if (!texte || E.co.envoi || !parServeur()) return;
  const sv = E.gh, tmp = { id: 'tmp', role: 'user', content: texte, oral: !!oral, status: 'pending' };
  const base = E.co.etat || { messages: [], propositions: [], memoire: [] };
  Object.assign(E.co, { envoi: true, erreur: '', attente: 'Le coach réfléchit… (quelques secondes)', texte: '' });
  E.co.etat = { ...base, messages: [...(base.messages || []), tmp] };
  majCoach();
  const sansTmp = () => ({ ...E.co.etat, messages: (E.co.etat.messages || []).filter(m => m !== tmp) });
  try {
    const r = await sv.coachMessage(texte, oral);
    if (E.gh !== sv) return;
    E.co.etat = CO.fusionner(sansTmp(), r);
  } catch (e) {
    if (E.gh !== sv) return;
    E.co.etat = sansTmp();
    E.co.erreur = CO.messageErreur(e);
    // délai dépassé ou réseau coupé : le serveur a peut-être répondu quand même ; on relit avant de proposer un
    // renvoi (sinon les propositions seraient faites deux fois)
    let recu = false;
    if (e.code === 0 || e.code === 'adresse' || e.code >= 500) {
      try {
        const etat = await sv.coachEtat();
        if (E.gh !== sv) return;
        E.co.etat = etat;
        const der = [...(etat.messages || [])].reverse().find(m => m.role === 'user');
        recu = !!der && der.content === texte && der.status === 'complete';
        if (recu) E.co.erreur = '';
      } catch (e2) { /* serveur toujours injoignable : le message revient dans le champ, à renvoyer */ }
    }
    if (!recu) E.co.texte = texte;  // rien n'est perdu : le message revient dans le champ, à renvoyer
  } finally {
    if (E.gh === sv) {
      E.co.envoi = false; E.co.attente = '';
      if (E.vue === 'coach' && !E.ecranPlein) {
        majCoach();
        const x = $('co-txt'); if (x && !oral && x.offsetParent) x.focus();  // le clavier revient pour la suite
      }
    }
  }
}
async function microCoach() {
  if (E.co.ecoute) { const r = recCoach; recCoach = null; if (r) r.arreter(); return; }  // arrêt : le son part
  E.co.erreur = '';
  let rec;
  try {
    rec = await VX.enregistrer({
      temps: ms => { E.co.temps = VX.duree(ms); const p = document.querySelector('.co-ecoute'); if (p) p.lastChild.textContent = 'Je t’écoute… ' + E.co.temps; },
      fin: (blob, type) => audioCoach(blob, type),
    });
  } catch (e) { E.co.erreur = `${e.message} Écris ton message.`; return majCoach(); }
  if (E.vue !== 'coach') { rec.arreter(true); return; }
  recCoach = rec; E.co.ecoute = true; E.co.temps = VX.duree(0);
  majCoach();
}
function annulerMicroCoach() {
  if (!recCoach) return;
  const r = recCoach; recCoach = null; E.co.ecoute = false; E.co.temps = '';
  r.arreter(true);
  if (E.vue === 'coach') majCoach();
}
async function audioCoach(blob, type) {
  E.co.ecoute = false; E.co.temps = ''; recCoach = null;
  if (!blob || blob.size < 500) { E.co.erreur = 'Rien n’a été enregistré.'; return majCoach(); }
  const sv = E.gh;
  E.co.attente = 'Transcription…'; majCoach();
  let texte = '';
  try { texte = await IA.transcrire(null, blob, { nom: `coach.${VX.extension(type)}`, serveur: sv, indice: CO.INDICE_AUDIO }); }
  catch (e) { E.co.attente = ''; E.co.erreur = `${IA.messageIA(e)} Le son n’a pas pu être transcrit : écris ton message.`; return majCoach(); }
  E.co.attente = '';
  if (E.gh !== sv) return;
  if (!texte) { E.co.erreur = 'Rien entendu dans l’enregistrement.'; return majCoach(); }
  return envoyerCoach(texte, true);
}
async function deciderCoach(id, decision) {
  if (E.co.decision[id]) return;
  const sv = E.gh;
  E.co.decision[id] = decision; E.co.erreur = ''; majCoach();
  try {
    const p = await sv.coachDecider(id, decision);
    if (E.gh !== sv) return;
    E.co.etat = CO.remplacerProposition(E.co.etat, p);
    if (decision === 'accept' && p.kind === 'memoire') chargerCoach();  // « Ce que le coach retient » à jour
    else if (decision === 'accept') synchroniser('relecture');  // planning, charge, propositions du plan à jour
  } catch (e) {
    if (E.gh !== sv) return;
    E.co.erreur = CO.messageErreur(e);
    if (e.code === 409) { delete E.co.decision[id]; return chargerCoach(); }  // décidée ailleurs ou plus valable
  } finally { if (E.gh === sv) { delete E.co.decision[id]; if (E.vue === 'coach') majCoach(); } }
}
const feuilleCoach = () => ouvrirFeuille('Ce que le coach retient', CO.feuilleMemoire(E.co));
async function memoireCoach(op, id) {
  const sv = E.gh;
  try {
    if (op === 'ajouter') {
      const txt = ($('co-mem-new') || {}).value || '', kind = ($('co-mem-kind') || {}).value || 'autre';
      if (!txt.trim()) return;
      const m = await sv.coachMemoire(null, txt, kind);
      E.co.etat = { ...E.co.etat, memoire: [...((E.co.etat && E.co.etat.memoire) || []), m] };
      E.co.memAjout = false;
    } else if (op === 'corriger') {
      const txt = ($('co-mem-txt') || {}).value || '';
      if (!txt.trim()) return;
      const m = await sv.coachMemoire(id, txt);
      E.co.etat = { ...E.co.etat, memoire: E.co.etat.memoire.map(x => (x.id === id ? m : x)) };
      E.co.memEdit = null;
    } else if (op === 'effacer') {
      await sv.coachMemoire(id, null);
      E.co.etat = { ...E.co.etat, memoire: E.co.etat.memoire.filter(x => x.id !== id) };
    }
    feuilleCoach(); majCoach();
  } catch (e) {
    $('feuille-c').insertAdjacentHTML('afterbegin', `<p class="texte-danger" role="alert">${esc(CO.messageErreur(e))}</p>`);
  }
}
async function effacerDiscussion() {
  const sv = E.gh;
  try { await sv.coachEffacer(); fermerFeuille(); E.co.etat = null; await chargerCoach(); bandeau('Discussion effacée', ''); }
  catch (e) { $('feuille-c').insertAdjacentHTML('afterbegin', `<p class="texte-danger" role="alert">${esc(CO.messageErreur(e))}</p>`); }
}
async function supprimerDeclaree(id) {
  fermerFeuille(); fermer();
  try { await E.gh.coachSupprimerSeance(id); bandeau('Séance supprimée', ''); await synchroniser('relecture'); }
  catch (e) { message('Suppression impossible : ' + CO.messageErreur(e), true); }
}
function agirCoach(a, t) {
  const id = t.dataset.p ? +t.dataset.p : t.dataset.id ? +t.dataset.id : null;
  switch (a) {
    case 'co-envoyer': return envoyerCoach(($('co-txt') || {}).value || E.co.texte, false);
    case 'co-micro': return microCoach();
    case 'co-micro-annuler': return annulerMicroCoach();
    case 'co-ok': return deciderCoach(id, 'accept');
    case 'co-non': return deciderCoach(id, 'refuse');
    case 'co-relire': return chargerCoach();
    case 'co-exemple': { E.co.texte = t.textContent; majCoach(); const x = $('co-txt'); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } return; }
    case 'co-renvoyer': { const m = ((E.co.etat && E.co.etat.messages) || []).find(x => x.id === +t.dataset.m); if (m) return envoyerCoach(m.content, m.oral); return; }
    case 'co-memoire': E.co.memEdit = null; E.co.memAjout = false; return feuilleCoach();
    case 'co-mem-edit': E.co.memEdit = id; return feuilleCoach();
    case 'co-mem-annuler': E.co.memEdit = null; E.co.memAjout = false; return feuilleCoach();
    case 'co-mem-ok': return memoireCoach('corriger', id);
    case 'co-mem-ajouter': E.co.memAjout = true; feuilleCoach(); { const x = $('co-mem-new'); if (x) x.focus(); } return;
    case 'co-mem-ajouter-ok': return memoireCoach('ajouter');
    case 'co-mem-effacer': {
      const m = ((E.co.etat && E.co.etat.memoire) || []).find(x => x.id === id); if (!m) return;
      $('feuille-c').innerHTML = `<p>Effacer « ${esc(m.text)} » ? Le coach n’en tiendra plus compte.</p><div class="actions-col"><button type="button" class="btn btn-danger btn-large" data-act="co-mem-effacer-ok" data-id="${id}">Effacer</button><button type="button" class="btn btn-secondaire btn-large" data-act="co-memoire">Annuler</button></div>`;
      return;
    }
    case 'co-mem-effacer-ok': return memoireCoach('effacer', id);
    case 'co-effacer':
      $('feuille-c').innerHTML = '<p>Effacer toute la discussion ? Ce que le coach retient et les séances déjà acceptées restent.</p><div class="actions-col"><button type="button" class="btn btn-danger btn-large" data-act="co-effacer-ok">Effacer la discussion</button><button type="button" class="btn btn-secondaire btn-large" data-act="co-memoire">Annuler</button></div>';
      return;
    case 'co-effacer-ok': return effacerDiscussion();
    case 'co-seance-suppr':
      return ouvrirFeuille('Supprimer cette séance ?', `<p>Elle sera retirée de ton historique et de ta charge.</p><div class="actions-col"><button type="button" class="btn btn-danger btn-large" data-act="co-seance-suppr-ok" data-id="${id}">Supprimer</button><button type="button" class="btn btn-secondaire btn-large" data-act="feuille-fermer">Annuler</button></div>`);
    case 'co-seance-suppr-ok': return supprimerDeclaree(id);
  }
}

// ---------- feuille de confirmation (bas d'écran) : croix, Échap, clic extérieur, bouton retour ----------
const ffond = $('feuille-fond');
let feuilleOuverte = false, feuilleFocus = null;
function ouvrirFeuille(titre, html) {
  $('feuille-titre').textContent = titre;
  $('feuille-c').innerHTML = html;
  if (!feuilleOuverte) feuilleFocus = document.activeElement;
  feuilleOuverte = true; ffond.hidden = false;
  $('feuille').focus();
}
function fermerFeuille() {
  if (!feuilleOuverte) return;
  feuilleOuverte = false; ffond.hidden = true; $('feuille-c').innerHTML = '';
  if (feuilleFocus && feuilleFocus.isConnected) feuilleFocus.focus();
}
$('feuille-x').addEventListener('click', fermerFeuille);
fermetureExterieure(ffond, fermerFeuille);

function montrer(i, versRessenti) {
  const M = E.M; if (!M || i < 0 || i >= M.S.length) return;
  const meme = E.cur === i && E.ecran === 'detail';
  if (E.cur !== i) { E.saisie = {}; E.edition = false; E.onglet = null; }
  E.cur = i;
  if (versRessenti) E.onglet = 'real';
  ouvrir(detail(M, M.S[i], ctxDetail()), meme && !versRessenti);
  E.ecran = 'detail';
  // séance sans ressenti : la fiche s'ouvre défilée sur le formulaire
  if (versRessenti) {
    const f = $('ressenti'), fen = c.parentNode;
    if (f) fen.scrollTop += f.getBoundingClientRect().top - fen.getBoundingClientRect().top - $('fen-barre').offsetHeight - 8;
  }
}
const ctxDetail = () => ({ saisie: E.saisie, envoyes: E.actions, debriefs: E.debriefs, ressentis: E.ressentis, edition: E.edition, onglet: E.onglet });
const seanceCourante = () => (E.M && E.cur >= 0 ? E.M.S[E.cur] : null);

// ---------- déplacer / intervertir ----------
function apercu(op) {
  const M0 = E.M;
  const pend = E.actions.filter(a => a.type === 'move_session' || a.type === 'swap_sessions').concat([{ id: 'apercu', ...op }]);
  const M1 = construire(E.snap, pend, DEMO && E.snap.today ? { T: E.snap.today.date } : {});
  const sem = new Set();
  const ids = op.type === 'move_session' ? [op.payload.session_id] : [op.payload.a_id, op.payload.b_id];
  ids.forEach(id => { const a = M0.S.find(x => x.id === id), b = M1.S.find(x => x.id === id); if (a) sem.add(a.w); if (b) sem.add(b.w); });
  const nouv = nouvellesAlertes(M0, M1);
  E.pend = op;
  const lib = libAction({ ...op });
  ouvrir(`<h3 id="fen-titre">Aperçu</h3><div class="m">${esc(lib)}</div><div class="ap"><table>` +
    [...sem].sort((x, y) => x - y).map(n => `<tr><td><b>${M0.W[n].lab}</b></td><td>${fk(M0.W[n].km)} → <b>${fk(M1.W[n].km)}</b> km</td><td>${M0.W[n].nr} → ${M1.W[n].nr} sorties</td></tr>`).join('') + '</table>' +
    (nouv.length ? nouv.map(x => `<div class="al2">⚠ ${esc(x)}</div>`).join('') : '<div class="ok2">Aucune nouvelle alerte</div>') +
    '</div><div class="m">Appliqué tout de suite ici, puis envoyé.</div>' +
    '<div class="act"><button class="btn btn-principal" data-act="valider">Valider</button><button class="btn btn-secondaire" data-act="annuler">Annuler</button></div>');
}

// Déplacement sans nouvelle alerte : appliqué et envoyé tout de suite, bandeau « Déplacé · Annuler » 5 s (annuler
// retire l'action si elle n'est pas partie, sinon envoie le mouvement inverse) ; avec une alerte : la fenêtre d'aperçu.
const BANDEAU_MS = 5000;
function simuler(op) {
  const pend = E.actions.filter(a => a.type === 'move_session' || a.type === 'swap_sessions').concat([{ id: 'apercu', ...op }]);
  return construire(E.snap, pend, DEMO && E.snap.today ? { T: E.snap.today.date } : {});
}
async function deplacerOuApercu(op) {
  if (nouvellesAlertes(E.M, simuler(op)).length) return apercu(op);
  fermer();
  const a = await ajouterAction(op.type, op.payload);
  bandeau(op.type === 'swap_sessions' ? 'Interverti' : 'Déplacé', libAction(a), { lib: 'Annuler', act: 'dep-annuler', id: a.id });
}
// Bandeau du bas : la dernière action seulement, avec son bouton éventuel (« Annuler », « Envoyer ») et une croix.
let bandeauTm = null;
function bandeau(titre, lib, bouton) {
  const b = $('bandeau');
  b.innerHTML = `<span><b>${esc(titre)}</b>${lib ? ' · ' + esc(lib) : ''}</span>` +
    (bouton ? `<button type="button" class="bandeau-act" data-act="${bouton.act}" data-id="${esc(bouton.id)}">${esc(bouton.lib)}</button>` : '') +
    '<button type="button" class="x" data-act="bandeau-x" aria-label="Fermer le message">×</button>';
  b.hidden = false;
  clearTimeout(bandeauTm); bandeauTm = setTimeout(() => { b.hidden = true; }, BANDEAU_MS);
}
const masquerBandeau = () => { clearTimeout(bandeauTm); $('bandeau').hidden = true; };
async function annulerDeplacement(id) {
  masquerBandeau();
  if (E.al.annuler[id]) { const f = E.al.annuler[id]; delete E.al.annuler[id]; return f(); }
  if (E.mu.annuler && E.mu.annuler.id === id) {
    const { b, r } = E.mu.annuler; E.mu.annuler = null;
    if (!E.mu.brouillons.includes(b)) E.mu.brouillons.unshift(b);
    if (r && MU.remettre(b, r)) retouche(b);
    await sauverMuscu(); return rendre(true);
  }
  const a = E.actions.find(x => x.id === id);
  if (a && a.etat === 'a_envoyer') E.actions = E.actions.filter(x => x !== a);
  else if (a || E.historique.some(h => h.id === id)) {
    const src = a || E.historique.find(h => h.id === id);
    const inv = opInverse(src);
    if (inv) return ajouterAction(inv.type, inv.payload);
  }
  await sauverActions(); modele(); rendre();
}

// Suppressions : actions rares et sans retour possible côté données → confirmation qui nomme l'acte, puis envoi
// immédiat (jamais d'envoi différé avec compte à rebours).
function confirmerSuppression(titre, texte, act) {
  ouvrirFeuille(titre, `<p>${esc(texte)}</p><div class="actions-col"><button type="button" class="btn btn-danger btn-large" data-act="${act}">Supprimer</button><button type="button" class="btn btn-secondaire btn-large" data-act="feuille-fermer">Annuler</button></div>`);
}
async function supprimerSeance(s) {
  fermerFeuille(); fermer();
  await ajouterAction('delete_session', { session_id: s.id, from_date: s.d });
  bandeau('Supprimée', nomSeance(s));
}
async function supprimerMuscu(b) {
  fermerFeuille();
  E.mu.brouillons = E.mu.brouillons.filter(x => x !== b); E.mu.cur = null;
  const envoi = E.actions.find(a => a.id === b.action_id && a.etat === 'a_envoyer');
  if (envoi && b.session_id == null) {
    // jamais parti du téléphone : rien à demander, l'action est simplement retirée
    E.actions = E.actions.filter(a => a !== envoi); await sauverActions(); await sauverMuscu(); modele();
    bandeau('Supprimée', 'Muscu · ' + titreBrouillon(b)); return muRendre(true);
  }
  await sauverMuscu();
  await ajouterAction('delete_strength_session', { session_id: b.session_id, uid: b.uid });
  bandeau('Supprimée', 'Muscu · ' + titreBrouillon(b));
  muRendre(true);
}
function ouvrirEdition(s) { E.cur = s.i; ouvrir(dlgEdition(s)); }
async function validerEdition(s) {
  const ty = c.querySelector('[data-ed="ty"]').value, ti = c.querySelector('[data-ed="ti"]').value.trim();
  const p = { session_id: s.id, title: ti || null };
  if (s.sp === 'r') p.type = ty;
  else { p.kind = ty; if (!ti || ti === s.t) p.title = (TYPES_MUSCU.find(x => x[0] === ty) || [])[2] || s.t; }
  const change = p.title !== s.t || (s.sp === 'r' ? ty !== s.ty : ty !== muKind(s.t, s.ty)[0]);
  if (!change) return montrer(s.i);
  await ajouterAction('edit_session', p);
  montrer(E.M.S.findIndex(x => x.id === s.id));
}
const activite = id => ((E.snap && E.snap.activities) || []).find(a => a.id === id);
function ouvrirLien(aid) {
  const a = activite(aid); if (!a) return;
  ouvrir(dlgLien(E.M, a, E.actions.some(x => x.type === 'link_activity' && x.payload.activity_id === aid)));
}
async function envoyerLien(aid, sid, reset) {
  await ajouterAction('link_activity', reset ? { activity_id: aid, session_id: null, reset: true } : { activity_id: aid, session_id: sid });
  ouvrirLien(aid);
}

function dlgDeplacer(s, n) {
  const M = E.M; n = Math.max(0, Math.min(M.W.length - 1, n)); const w = M.W[n];
  ouvrir(`<h3 id="fen-titre">Déplacer · ${esc(nomSeance(s))}</h3><div class="m">Actuellement ${jl(s.d)}</div>` +
    `<div class="titre-vue" style="margin-top:10px"><span class="fl2"><button data-act="dep-w" data-n="${n - 1}" aria-label="Semaine précédente"${n <= 0 ? ' disabled' : ''}>‹</button><button data-act="dep-w" data-n="${n + 1}" aria-label="Semaine suivante"${n >= M.W.length - 1 ? ' disabled' : ''}>›</button></span><div><b>${w.lab}</b></div></div><div class="lst">` +
    [0, 1, 2, 3, 4, 5, 6].map(j => {
      const d = addD(w.ws, j), o = M.S.filter(x => x.d === d && x.id !== s.id);
      const off = !opDeplacement(M, s, d);
      const libre = !off && !o.length;
      return `<button class="btn btn-secondaire${libre ? ' libre' : ''}" data-act="dep-ok" data-d="${d}"${off ? ' disabled' : ''}>${jl(d)} <small>· ${d === s.d ? 'actuellement' : o.length ? o.map(x => esc(x.sp === 'r' ? x.t : x.lab)).join(', ') : '<b>libre</b>'}</small></button>`;
    }).join('') + '</div><div class="act"><button class="btn btn-secondaire" data-act="retour">Retour</button></div>');
}
function dlgIntervertir(s, n) {
  const M = E.M; n = Math.max(0, Math.min(M.W.length - 1, n)); const w = M.W[n];
  const o = M.S.filter(x => x.w === n && opInterversion(M, s, x));
  ouvrir(`<h3 id="fen-titre">Intervertir · ${esc(nomSeance(s))}</h3>` +
    `<div class="titre-vue" style="margin-top:10px"><span class="fl2"><button data-act="int-w" data-n="${n - 1}" aria-label="Semaine précédente"${n <= 0 ? ' disabled' : ''}>‹</button><button data-act="int-w" data-n="${n + 1}" aria-label="Semaine suivante"${n >= M.W.length - 1 ? ' disabled' : ''}>›</button></span><div><b>${w.lab}</b></div></div><div class="lst">` +
    (o.length ? o.map(x => `<button class="btn btn-secondaire" data-act="int-ok" data-b="${x.id}">${jl(x.d)} · ${esc(nomSeance(x))}</button>`).join('') : '<p class="m">Aucune séance à venir cette semaine.</p>') +
    '</div><div class="act"><button class="btn btn-secondaire" data-act="retour">Retour</button></div>');
}

// ---------- ressenti ----------
async function envoyerRessenti(s) {
  const r = s ? E.saisie : E.saisieJour, date = s ? s.d : E.M.T, sid = s ? s.id : null;
  const com = (r.com || '').trim() || null;
  if (r.rpe || r.legs || r.breath || (com && r.douleur !== 'oui')) {
    await ajouterAction('feeling', { date, rpe: r.rpe ? +r.rpe : null, legs: r.legs ? +r.legs : null, breath: r.breath ? +r.breath : null, comment: com, session_id: sid });
  }
  if (r.douleur === 'oui') await ajouterAction('pain', { date, zone: r.zone || 'autre', intensity: +(r.int ?? 3), comment: com, session_id: sid });
  if (s) { E.saisie = {}; E.edition = false; montrer(E.cur); } else { E.saisieJour = null; E.editionJour = false; dlgJour(true); }
}
function ressentiJour() {
  const env = E.actions.filter(a => a.type === 'feeling' && a.payload && a.payload.session_id == null && a.payload.date === E.M.T).pop();
  if (env) return { ...env.payload, etat: ET.etatAction(env, { enCours: E.occupe }) };
  const loc = E.ressentis['j' + E.M.T];
  return loc ? { ...loc, etat: null } : null;
}
function dlgJour(garder) {
  E.saisieJour = E.saisieJour || {};
  const r = ressentiJour();
  ouvrir(`<h3 id="fen-titre">Ressenti du jour</h3><div class="m">${jl(E.M.T)}</div>` +
    (r && !E.editionJour ? carteRessenti(r, 'res-edit-jour') : formRessenti(E.saisieJour, !!r)), garder);
}
const versSaisie = r => ({ rpe: r.rpe != null ? String(r.rpe) : undefined, legs: r.legs != null ? String(niv3(r.legs)) : undefined, breath: r.breath != null ? String(niv3(r.breath)) : undefined, com: r.comment || '' });

// ---------- muscu ----------
const brouillon = () => E.mu.brouillons.find(b => b.uid === E.mu.cur) || null;
const aujourdhui = () => (E.M && E.M.T) || isoLocal(new Date()).slice(0, 10);
// Séance muscu prévue aujourd'hui, pas encore faite ni saisie : proposée en tête de l'onglet Muscu.
function muscuDuJour() {
  const s = E.M && E.M.S.find(x => x.d === E.M.T && x.sp === 'm' && x.sport === 'strength' && !x.done && !x.saisie);
  return s ? { label: s.lab, i: s.i } : null;
}
function vMuscu() {
  const b = brouillon();
  const ctx = { ...E.mu, actions: E.actions, enCours: E.occupe };
  if (b) return MU.editeur(b, E.snap, ctx);
  const recents = new Set(E.historique.filter(h => h.type === 'strength_session' && ET.etatHistorique(h) === 'applique').map(h => h.payload && h.payload.uid));
  return MU.accueil(E.snap, E.mu.brouillons, { ...ctx, prevu: muscuDuJour(), recents, auj: aujourdhui() });
}
// Typologie d'une séance muscu du plan : même titre, sinon même partie du corps (« Muscu pecs et épaules » → Pecs).
function typologiePour(s) {
  const T = (MU.bloc(E.snap) || {}).typologies || [];
  return T.find(x => x.title === s.t) || T.find(x => muKind(x.title, '')[0] === muKind(s.t, s.ty)[0]) || null;
}
function saisirSeance(s) {
  const typ = s && typologiePour(s); if (!typ) return;
  fermer();
  E.vue = 'muscu';
  ouvrirBrouillon(MU.nouveau(C.uuid(), s.d <= aujourdhui() ? s.d : aujourdhui(), typ, E.snap));
}
function retouche(b) { b.touche = true; b.modifie = Date.now(); if (b.etat === 'envoye') b.etat = 'local'; b.erreur = null; }
function muRendre(haut) { rendre(true); if (haut) scrollTo({ top: 0 }); }
function ouvrirBrouillon(b) {
  if (!E.mu.brouillons.includes(b)) E.mu.brouillons.unshift(b);
  E.vue = 'muscu'; E.ecranPlein = null;
  E.mu.cur = b.uid; E.mu.choix = false; E.mu.menu = null;
  sauverMuscu(); muRendre(true);
}
// « Envoyer » : jamais bloqué par des séries reprises de la dernière fois et pas cochées ; on demande quoi en faire.
function demanderEnvoiMuscu(b) {
  if (!b || MU.sansSaisie(b)) return;
  const nc = MU.nonCochees(b);
  if (!nc) return envoyerMuscu(b);
  const aucune = MU.vide(b);
  ouvrirFeuille(`${nc} série${nc > 1 ? 's' : ''} pas cochée${nc > 1 ? 's' : ''}`,
    `<p>${aucune ? 'Aucune série n’est cochée comme faite.' : 'Les séries cochées partent ; que faire des autres ?'}</p><div class="actions-col">` +
    `<button type="button" class="btn btn-principal btn-large" data-act="mu-env-tout" data-u="${esc(b.uid)}">Les compter comme faites et envoyer</button>` +
    (aucune ? '' : `<button type="button" class="btn btn-secondaire btn-large" data-act="mu-env-cochees" data-u="${esc(b.uid)}">Envoyer seulement les cochées</button>`) +
    '<button type="button" class="btn btn-discret btn-large" data-act="feuille-fermer">Revenir à la séance</button></div>');
}
async function envoyerMuscu(b) {
  fermerFeuille();
  const p = MU.payload(b);
  if (!p.exercises.length) return;
  b.etat = 'envoye'; b.erreur = null; b.touche = false;
  if (E.mu.cur === b.uid) E.mu.cur = null;
  // renvoi d'un brouillon dont l'envoi précédent n'est pas parti : la même action, mise à jour
  const r = remplacerOuAjouter(E.actions, { id: C.uuid(), created_at: isoLocal(new Date()), type: 'strength_session', payload: p, etat: 'a_envoyer' });
  E.actions = r.actions;
  b.action_id = r.action.id;
  await sauverActions(); await sauverMuscu();
  modele(); muRendre(true);
  synchroniser();
}
// Sortie de l'éditeur (« ‹ », onglet, bouton retour) : un brouillon jamais touché est jeté (rien n'a été saisi) ;
// une saisie pas envoyée reste sur le téléphone, et on le dit, avec « Envoyer » à portée de pouce.
function quitterEditeur() {
  const b = brouillon();
  E.mu.cur = null; E.mu.choix = false; E.mu.menu = null;
  if (b && !b.touche && b.etat === 'local' && !b.erreur) E.mu.brouillons = E.mu.brouillons.filter(x => x !== b);
  else if (b && ET.brouillonNonEnvoye(b)) bandeau('Pas envoyée', titreBrouillon(b) + ' · gardée sur ce téléphone', { lib: 'Envoyer', act: 'mu-env-u', id: b.uid });
  sauverMuscu();
}
function ajoutExercice(nom) {
  const b = brouillon(); if (!b || !nom) return;
  MU.ajouterExercice(b, nom, E.snap); retouche(b);
  if (!MU.liste(E.snap, b.typ, E.mu.perso).includes(nom)) (E.mu.perso[b.typ] = E.mu.perso[b.typ] || []).push(nom);
  sauverMuscu(); muRendre();
}
// Bouton « Envoyer » et message d'avant envoi tenus à jour sans re-rendu (le clavier reste ouvert).
function majEnvoi(b) {
  const v = $('vue'), env = v.querySelector('[data-act="mu-env"]'), nc = v.querySelector('.mu-nc');
  if (env) env.disabled = MU.sansSaisie(b);
  if (nc) nc.textContent = MU.avantEnvoi(b);
  const st = v.querySelector('.mu-statut'); if (st) st.innerHTML = pastille(ET.etatBrouillon(b, E.actions));
  entete(); barreOnglets();
}
const parUid = u => E.mu.brouillons.find(x => x.uid === u);
// Retrait d'une série ou d'un exercice : appliqué et gardé sur le téléphone tout de suite, bandeau « … · Annuler » 5 s
// (la dernière action seulement). Rien ne part au PC avant « Envoyer ».
function retraitMuscu(b, r, titre, lib) {
  retouche(b); sauverMuscu(); muRendre();
  E.mu.annuler = { id: C.uuid(), b, r };
  bandeau(titre, lib, { lib: 'Annuler', act: 'dep-annuler', id: E.mu.annuler.id });
}
function agirMuscu(a, t) {
  const b = brouillon(), i = +t.dataset.e, j = +t.dataset.s, B = MU.bloc(E.snap) || {};
  switch (a) {
    case 'mu-nouveau': E.mu.choix = true; return muRendre(true);
    case 'mu-commencer': case 'mu-saisir': return saisirSeance(a === 'mu-saisir' ? seanceCourante() : E.M && E.M.S[+t.dataset.i]);
    case 'mu-typ': {
      const typ = (B.typologies || []).find(x => x.title === t.dataset.t); if (!typ) return;
      return ouvrirBrouillon(MU.nouveau(C.uuid(), aujourdhui(), typ, E.snap));
    }
    case 'mu-ouvrir': { const x = parUid(t.dataset.u); return x && ouvrirBrouillon(x); }
    case 'mu-editer': {
      const s = (B.sessions || []).find(x => x.id === +t.dataset.id); if (!s) return;
      if (ouverte) fermer();  // depuis la fiche d'une séance : « Modifier la saisie »
      return ouvrirBrouillon(MU.depuisSeance(s, C.uuid(), B.typologies));
    }
    case 'mu-fermer': {
      // séance du PC ouverte puis refermée sans changement : rien à garder sur le téléphone
      if (b && b.session_id != null && !b.touche && b.etat === 'local') E.mu.brouillons = E.mu.brouillons.filter(x => x !== b);
      quitterEditeur(); return muRendre(true);
    }
    case 'mu-filtre': E.mu.filtre.typ = t.dataset.f || ''; E.mu.filtre.n = 0; return muRendre();
    case 'mu-voir': {
      const x = MU.seancesPC(E.snap, E.mu.brouillons, E.actions).find(y => y.id === +t.dataset.id); if (!x) return;
      return ouvrirFeuille(`${jl(x.date)} · ${MU.libTyp(E.snap, x.title)}`, MU.detailHistorique(E.snap, x));
    }
    case 'mu-plus': E.mu.filtre.n = (E.mu.filtre.n || MU.SEMAINES) + MU.SEMAINES; return muRendre();
    case 'mu-menu': E.mu.menu = E.mu.menu === i ? null : i; return muRendre();
    case 'mu-det': if (b) { const e = b.ex[i]; e.det = !MU.detailsOuverts(e); sauverMuscu(); muRendre(); } return;
    case 'mu-pm': {
      if (!b) return;
      const x = b.ex[i].sets[j], f = t.dataset.f;
      x[f] = MU.pas(b, i, j, f, +t.dataset.d, E.snap);
      retouche(b); sauverMuscu();
      if (f === 'load_kg') return muRendre(); // libellés « charge suivante / précédente » à jour
      const inp = t.parentNode.querySelector('input'); if (inp) inp.value = x[f];
      return majEnvoi(b);
    }
    case 'mu-ok': {
      if (!b) return;
      const x = b.ex[i].sets[j]; x.ok = !MU.cochee(x);
      // retour immédiat sans re-rendu (le défilement ne bouge pas)
      t.setAttribute('aria-checked', String(x.ok)); t.closest('.serie').classList.toggle('fait', x.ok);
      retouche(b); sauverMuscu(); return majEnvoi(b);
    }
    case 'mu-kind': {
      if (!b) return;
      const typ = (B.typologies || []).find(x => x.title === t.dataset.t);
      if (typ) b.typ = typ.title;
      b.title = t.dataset.t; retouche(b); sauverMuscu(); return muRendre();
    }
    case 'mu-chrono': if (b) { MU.basculerChrono(b, i, E.snap); retouche(b); sauverMuscu(); muRendre(); } return;
    case 'mu-s-add': if (b) { MU.ajouterSerie(b, i); retouche(b); sauverMuscu(); muRendre(); } return;
    case 'mu-s-x': case 'mu-s-moins': {
      if (!b) return;
      const r = MU.retirerSerie(b, i, a === 'mu-s-x' ? j : null); if (!r) return;
      const v = MU.resume([r.x]);
      return retraitMuscu(b, r, 'Série retirée', `${MU.libelle(E.snap, r.e.k)} · série ${r.j + 1}${v ? ' (' + v + ')' : ''}`);
    }
    case 'mu-ex-x': {
      if (!b) return;
      const r = MU.retirerExercice(b, i); if (!r) return;
      E.mu.menu = null;
      return retraitMuscu(b, r, 'Exercice retiré', MU.libelle(E.snap, r.e.k));
    }
    case 'mu-ex-mv': {
      if (!b) return;
      const d = +t.dataset.d, carte = t.closest('.mu-ex'), haut = carte ? carte.getBoundingClientRect().top : null;
      const n = MU.deplacerExercice(b, i, d); if (n == null) return;
      if (E.mu.menu === i) E.mu.menu = n; else if (E.mu.menu === n) E.mu.menu = i;
      retouche(b); sauverMuscu(); muRendre();
      // la carte déplacée reste sous le pouce, et le focus sur la même flèche (ou l'autre, en butée)
      const c2 = $('mu-ex-' + n) && $('mu-ex-' + n).closest('.mu-ex');
      if (c2 && haut != null) scrollBy({ top: c2.getBoundingClientRect().top - haut });
      const f = c2 && (c2.querySelector(`[data-act="mu-ex-mv"][data-d="${d}"]:not(:disabled)`) || c2.querySelector('[data-act="mu-ex-mv"]:not(:disabled)'));
      if (f) f.focus({ preventScroll: true });
      return;
    }
    case 'mu-env': return demanderEnvoiMuscu(b);
    case 'mu-env-u': { masquerBandeau(); return demanderEnvoiMuscu(parUid(t.dataset.id)); }
    case 'mu-env-tout': { const x = parUid(t.dataset.u); if (!x) return fermerFeuille(); MU.cocherTout(x); return envoyerMuscu(x); }
    case 'mu-env-cochees': { const x = parUid(t.dataset.u); return x ? envoyerMuscu(x) : fermerFeuille(); }
    case 'mu-suppr': {
      if (!b) return;
      if (MU.enregistree(b)) return confirmerSuppression('Supprimer cette séance ?', `${titreBrouillon(b)} du ${jl(b.date)} sera retirée de tes données.`, 'mu-suppr-ok');
      // brouillon jamais envoyé : suppression immédiate, « Annuler » le rétablit
      E.mu.brouillons = E.mu.brouillons.filter(x => x !== b); E.mu.cur = null; sauverMuscu();
      E.mu.annuler = { id: C.uuid(), b };
      bandeau('Brouillon supprimé', titreBrouillon(b), { lib: 'Annuler', act: 'dep-annuler', id: E.mu.annuler.id });
      return muRendre(true);
    }
    case 'mu-suppr-ok': return b && supprimerMuscu(b);
  }
}
function saisieMuscu(t, change) {
  const b = brouillon(); if (!b) return;
  const f = t.dataset.mu, i = +t.dataset.e, j = +t.dataset.s;
  if (f === 'haltere') { if (change) { MU.basculerHaltere(b, i); retouche(b); sauverMuscu(); muRendre(); } return; }
  if (f === 'rir') { if (!change) return; b.ex[i].sets[j].rir = MU.lireRir(t.value); retouche(b); sauverMuscu(); return; }
  if (f === 'typ') {
    if (!change) return;
    const old = (MU.bloc(E.snap).typologies || []).find(x => x.title === b.typ);
    if (!b.title || (old && b.title === old.title)) b.title = t.value;
    b.typ = t.value; retouche(b); sauverMuscu(); return muRendre();
  }
  if (f === 'reps' || f === 'load_kg' || f === 'duration_s') b.ex[i].sets[j][f] = MU.lireNombre(t.value);
  else if (f === 'exnote') b.ex[i].note = t.value;
  else if (f === 'title' || f === 'note' || f === 'date') { if (f === 'date' && !t.value) return; b[f] = t.value; }
  retouche(b); sauverMuscu(); majEnvoi(b);
}

// ---------- alimentation (D78) ----------
const alimT = () => (E.M && E.M.T) || aujourdhui();
const alimN = () => AL.modeleAlim(E.snap, E.actions, alimT(), E.yzAl);
// Aliments choisis ici hors catalogue : oubliés dès que l'instantané les connaît (les saisies en attente les y retrouvent).
function elaguerYzAl() {
  const F = (E.snap && E.snap.nutrition && E.snap.nutrition.foods) || [], connus = new Set(F.map(AL.cleAliment).filter(Boolean));
  const garde = E.yzAl.filter(f => !connus.has(AL.cleAliment(f)));
  if (garde.length === E.yzAl.length) return Promise.resolve();
  E.yzAl = garde; return store.ecrire('yz_aliments', garde);
}
const modeYazio = () => (!yazio ? 'absent' : E.yz.connecte ? 'ok' : 'hors');
function vAlimentation() {
  const N = alimN(), T = alimT();
  if (N && N.days && !N.days.some(d => d.date === E.al.date)) E.al.date = N.days.some(d => d.date === T) ? T : (N.days[N.days.length - 1] || {}).date;
  return AL.vueAlim(N, E.al, T, { dicter: DT.boutonDicter(!!E.al.dict), yazio: DT.etatYazio(E.yz) });
}
function itemAlim(N, cible) {
  for (const d of N.days) for (const m of AL.REPAS) {
    const it = (d.meals[m] || []).find(x => (cible.id != null && x.id === cible.id) || (cible.uid && x.uid === cible.uid));
    if (it) return { it, d, m };
  }
  return null;
}
function ouvrirAlim(N, garder) {
  ouvrir(AL.fenSaisie(N, E.al.dlg, alimT(), modeYazio()), garder);
  E.ecran = 'alim';
  if (!garder && !E.al.dlg.cible && !E.al.dlg.food && !E.al.dlg.rapide) { const q = $('cb-al-q'); if (q) q.focus(); }
}
// Saisie d'alimentation : enregistrée tout de suite sur le téléphone, affichée en attendant l'accusé du PC ; une
// correction d'une saisie pas encore partie la remplace (AL.fusionner). `retenu` (ms) : l'envoi attend (eau : on
// touche plusieurs verres d'affilée, une seule action part).
async function ajouterSaisieAlim(type, payload, retenu) {
  const a = { id: C.uuid(), created_at: isoMs(new Date()), type, payload, etat: 'a_envoyer' };
  if (retenu) a.retenu = Date.now() + retenu;
  const avant = YZ.photo(alimN());
  const r = AL.fusionner(E.actions, a);
  E.actions = r.actions;
  const note = noterYazio(avant);
  await sauverActions(); await garderYazio(note); modele(); rendre();
  if (!retenu) partager(note);
  return r;
}

// ---------- Yazio (D87) : chaque saisie part aussi dans Yazio, sans passer par le PC ----------
let yazio = null;
async function preparerYazio() {
  const n = (window.coachNatif && window.coachNatif.http) ? window.coachNatif : null;
  if (DEMO || !n || !n.coffre) return;
  yazio = YZ.creer({ http: n.http, coffre: n.coffre });
  E.yz.natif = true; E.yz.file = await store.lire('yz_file') || [];
  Object.assign(E.yz, await yazio.etat());
}
// À appeler juste après avoir changé E.actions, sans await entre les deux : un instantané reçu entre la photo « avant » et
// celle-ci ferait passer ses différences (jour sorti de la fenêtre…) pour des retraits.
function noterYazio(avant) {
  if (!yazio || !(E.yz.connecte || E.yz.perdu)) return false;  // sans session ici, le PC s'en charge à sa synchro
  const d = YZ.ecarts(avant, YZ.photo(alimN()));
  if (d.length) E.yz.file = YZ.enfiler(E.yz.file, d);
  return d.length > 0;
}
const garderYazio = note => (note ? store.ecrire('yz_file', E.yz.file) : Promise.resolve());
// Yazio d'abord (6 s au plus), pour que l'action emporte ce que Yazio a reçu ; puis le partage avec le PC.
async function partager(note) {
  if (note && E.yz.connecte) await Promise.race([envoyerYazio(), new Promise(r => setTimeout(r, 6000))]);
  synchroniser();
}
const idYazio = p => {
  if (p.uid) return p.uid;
  for (const d of (E.snap && E.snap.nutrition && E.snap.nutrition.days) || []) for (const m of AL.REPAS) { const it = (d.meals[m] || []).find(x => x.id === p.item_id); if (it) return it.uid || it.yz; }
  return null;
};
async function realignerYazio() {
  if (!yazio || !E.yz.file.length) return;
  const T = alimT(), N = E.snap && E.snap.nutrition; if (!N || !N.days) return;
  E.yz.file = YZ.realigner(E.yz.file, YZ.photo(AL.modeleAlim(E.snap, [], T, E.yzAl)), YZ.photo(alimN()), N);
  await store.ecrire('yz_file', E.yz.file);
}
const ENVOI_YZ = ET.planificateur(async () => {
  if (!yazio || !E.yz.connecte || !E.yz.file.length) return;
  E.yz.occupe = true;
  try {
    const r = await yazio.vider(() => E.yz.file, async x => {
      E.actions = YZ.marquer(E.actions, x, idYazio); await sauverActions();
      E.yz.file = E.yz.file.filter(y => y.v !== x.v); await store.ecrire('yz_file', E.yz.file);
    });
    E.yz.erreur = r.erreur ? r.erreur.message : '';
  } catch (e) { console.error('yazio', e); E.yz.erreur = 'envoi interrompu, nouvel essai plus tard'; }
  finally { E.yz.occupe = false; Object.assign(E.yz, await yazio.etat()); if (!ouverte) rendre(); }
});
const envoyerYazio = () => ENVOI_YZ.lancer().catch(e => console.error('yazio', e));
async function entrerYazio() {
  const email = $('yz-mail').value.trim(), mdp = $('yz-mdp').value, res = $('yz-res'), bt = $('vue').querySelector('[data-act="yz-entrer"]');
  const dire = (t, ok) => { res.textContent = t; res.className = 'res ' + (ok ? 'res-ok' : 'res-ko'); };
  if (!email || !mdp) return dire('Remplis l’e-mail et le mot de passe Yazio.');
  bt.disabled = true; dire('Connexion…', true);
  try { await yazio.connecter(email, mdp, await store.lire('yz_app')); }
  catch (e) { bt.disabled = false; return dire(e.message || 'Connexion impossible.'); }
  if (document.activeElement) document.activeElement.blur();
  Object.assign(E.yz, await yazio.etat(), { erreur: '' });
  rendre(); bandeau('Yazio connecté', 'tes repas y partent dès la saisie'); envoyerYazio();
}
async function sortirYazio() {
  await yazio.deconnecter(); E.yz.file = []; await store.ecrire('yz_file', []);
  Object.assign(E.yz, await yazio.etat(), { erreur: '' }); rendre();
}

// ---------- repas dictés (D87, D89) ----------
const sauverDictee = () => {
  const d = E.al.dict;
  return store.ecrire('dictee', d ? { date: d.date, meal: d.meal, texte: d.texte, lignes: d.lignes.map(({ q, yz, ...x }) => x), incompris: d.incompris, session: d.session, n: d.n, ecrit: d.ecrit || '' } : null);
};
let arretMicro = null;
// dictée gardée par une version précédente : remise au format d'une seule liste à la première ouverture
function dictee(N) { if (E.al.dict && !Array.isArray(E.al.dict.incompris)) E.al.dict = DT.migrer(N, E.al.dict, alimT()); return E.al.dict; }
const dicteeAffichee = () => ouverte && E.ecran === 'dictee' && !!E.al.dict;
const selecteurDe = a => {
  if (a.id) return '#' + CSS.escape(a.id);
  const v = k => a.dataset[k] != null ? `[data-${k}="${CSS.escape(a.dataset[k])}"]` : '';
  if (a.dataset.dtq) return v('dtq');
  return a.dataset.act ? `[data-act="${a.dataset.act}"]` + ['k', 'd', 'u', 'm', 'date', 'p', 'i'].map(v).join('') : null;
};
/** Redessine la fenêtre ; le bouton touché (ou le champ de recherche ouvert) garde le focus. */
function ouvrirDictee(garder, focus) {
  const N = alimN(); if (!N || N.erreur || !dictee(N)) return;
  const a = document.activeElement, sel = !focus && garder && a && c.contains(a) ? selecteurDe(a) : null;
  E.al.dlg = null; ouvrir(DT.fenDictee(N, E.al.dict, alimT(), { yazio: modeYazio(), voix: voixDispo() }), garder); E.ecran = 'dictee';
  const cible = focus ? c.querySelector(focus) : sel ? c.querySelector(sel) : null;
  if (cible) cible.focus({ preventScroll: !focus });
  if (focus && cible) cible.scrollIntoView({ block: 'center' });  // au-dessus du pied collant
}
const ouvrirRecherche = () => ouvrirDictee(true, '#cb-dt-q');
// Texte reçu du micro pendant qu'un champ est en cours de frappe (quantité, kcal, recherche) : seuls la ligne d'écoute
// et les totaux changent ; la liste est redessinée quand le champ est quitté (le clavier ne saute pas).
const enFrappe = () => { const a = document.activeElement; return !!(a && c.contains(a) && a.matches('[data-dtq],[data-dtk],#cb-dt-q,#dt-txt')); };
let redessinDu = false;
// totaux et pied réécrits seulement s'ils changent : un appui sur « Enregistrer » n'est jamais perdu
function majTotaux(N, d) { for (const [id, h] of DT.totaux(N, d)) { const z = $(id); if (z && z.dataset.h !== h) { z.innerHTML = h; z.dataset.h = h; } } }
function majDictee() {
  const d = E.al.dict, N = alimN(); if (!d || !N || N.erreur) return;
  if (!enFrappe()) { redessinDu = false; return ouvrirDictee(true); }
  redessinDu = true;
  const p = $('dt-partiel'); if (p) p.textContent = DT.ligneEcoute(d);
  majTotaux(N, d);
}
document.addEventListener('focusout', () => {
  if (!redessinDu) return;
  // un peu plus tard : un appui sur un bouton (Enregistrer…) qui a fait perdre le focus passe d'abord
  setTimeout(() => { if (redessinDu && !enFrappe() && dicteeAffichee()) { redessinDu = false; ouvrirDictee(true); } }, 300);
});
// repas par défaut d'une dictée du jour : celui de l'heure où l'on parle (la fenêtre peut rester ouverte longtemps)
function repasParDefaut(d) { if (d.date === alimT()) d.meal = repasDeLHeure(heureDe(new Date())); }
async function micro(cible, date) {
  const d = E.al.dict, N0 = alimN(); if (!d || !N0 || N0.erreur) return;
  if (arretMicro) { const f = arretMicro; arretMicro = null; return f(); }  // un micro allumé : le toucher l'arrête
  if (d.travail) return;  // enregistrement précédent en cours de transcription
  d.erreur = ''; d.info = ''; d.ouverte = null; d.menu = null;
  // morceau entendu juste avant l'arrêt et pas encore confirmé : gardé dans sa dictée, jamais perdu
  if (d.partiel && d.session) DT.entendu(N0, d, d.session, d.partiel, alimT());
  d.partiel = '';
  if (cible === 'jour') repasParDefaut(d);
  const s = DT.debut(d, cible, date || d.date);
  await sauverDictee();
  if (iaDispo() && !d.sansIA && VX.enregistrementPossible()) return microIA(d, s);
  return ecouterSansIA(d, s);
}
// Dictée du téléphone (D87), continue jusqu'à l'arrêt voulu (D91, voix.js)
async function ecouterSansIA(d, s) {
  let prov = '';  // dernier morceau gardé sans confirmation à l'arrêt : remplacé si sa version définitive arrive
  const vivant = () => E.al.dict === d && d.session === s;
  const maj = () => { if (dicteeAffichee() && E.al.dict === d) majDictee(); };
  const prendre = (t, p) => { const N = alimN(); if (!N || N.erreur) return; DT.entendu(N, d, s, t, alimT(), p); sauverDictee(); };
  const arret = await VX.demarrer({
    final: t => { if (!vivant()) return; prendre(t, prov); prov = ''; d.partiel = ''; maj(); },
    partiel: t => { if (!vivant()) return; d.partiel = t; const p = $('dt-partiel'); if (p && d.ecoute) p.textContent = t || DT.ecouteTxt(d); },
    etat: v => {
      if (E.al.dict !== d || d.session !== s) return;  // arrêt tardif d'une écoute précédente : rien à changer
      d.ecoute = v;
      if (!v) {
        arretMicro = null;
        setTimeout(() => {  // pas de texte définitif après l'arrêt : le dernier texte entendu est gardé
          if (d.ecoute || !d.partiel || !vivant()) return;
          prov = d.partiel; d.partiel = ''; prendre(prov, ''); maj();
        }, 2500);
      }
      maj();
    },
    erreur: m => { if (E.al.dict === d) { d.erreur = m; maj(); } },
    info: m => { if (E.al.dict === d && d.info !== m) { d.info = m; maj(); } },
  });
  // fenêtre fermée pendant la demande d'autorisation : le micro ne reste pas ouvert
  if (!dicteeAffichee() || !vivant()) arret(); else if (d.ecoute) arretMicro = arret;
}
function couperMicro() { if (arretMicro) { const f = arretMicro; arretMicro = null; f(); } }

// ---------- dictée avec IA (D91) : son enregistré ici, transcrit puis découpé en aliments par Groq ----------
let cleGroq = null;  // jamais dans l'instantané, les actions, GitHub ni les journaux
const coffreIA = () => (!DEMO && window.coachNatif && window.coachNatif.coffre) || null;
// D94 : avec le transport serveur, la dictée IA passe par le serveur (sa clé Groq) ; sinon la clé collée ici
const iaServeur = () => parServeur() && E.ia.serveur !== false;
const iaDispo = () => iaServeur() || !!cleGroq;
const voixDispo = () => VX.disponible() || (iaDispo() && VX.enregistrementPossible());
async function chargerCleIA() {
  try { const c = coffreIA(); cleGroq = (c ? await c.lire('groq') : await store.lire('groq_cle')) || null; }
  catch (e) { console.error('clé IA illisible'); cleGroq = null; }
  E.ia.cle = !!cleGroq;
}
async function garderCleIA(cle) {
  const c = coffreIA();
  if (cle) { if (c) await c.ecrire('groq', cle); else await store.ecrire('groq_cle', cle); }
  else if (c) await c.effacer('groq'); else await store.ecrire('groq_cle', null);
  cleGroq = cle || null; E.ia.cle = !!cleGroq;
}
async function testerIA() {
  const champ = $('ia-cle'), nouvelle = champ ? champ.value.trim() : '', cle = nouvelle || cleGroq;
  const dire = (res, ok) => Object.assign(E.ia, { res, ok });
  if (!cle) { dire('Colle d’abord ta clé Groq.', false); return rendre(); }
  if (!/^[\x21-\x7e]{20,200}$/.test(cle)) { dire('Clé invalide : copie-la en entier depuis console.groq.com.', false); return rendre(); }
  E.ia.occupe = true; dire('Test en cours…', true); rendre();
  try {
    await IA.tester(cle);
    if (nouvelle) await garderCleIA(nouvelle);
    dire(nouvelle ? 'Clé valide et enregistrée : la dictée passe par l’IA.' : 'Clé valide.', true);
  } catch (e) { dire(IA.messageIA(e) + (nouvelle ? ' Clé non enregistrée.' : ''), false); }
  finally { E.ia.occupe = false; rendre(); }
}
async function retirerIA() { await garderCleIA(null); Object.assign(E.ia, { res: 'Clé retirée de ce téléphone.', ok: true }); rendre(); }

async function microIA(d, s) {
  const maj = () => { if (dicteeAffichee() && E.al.dict === d) majDictee(); };
  let rec;
  try {
    rec = await VX.enregistrer({
      temps: ms => { if (E.al.dict !== d || !d.ecoute) return; d.temps = VX.duree(ms); const p = $('dt-partiel'); if (p) p.textContent = DT.ligneEcoute(d); },
      fin: (blob, type) => traiterAudio(d, s, blob, type),
    });
  } catch (e) {
    // micro refusé, ou appli Android sans l'autorisation d'enregistrer le son (APK antérieur à D91) : dictée du téléphone
    d.sansIA = true;
    if (VX.disponible()) { d.info = `${e.message} Dictée sans IA à la place.`; maj(); return ecouterSansIA(d, s); }
    d.erreur = `${e.message} Écris ton repas.`; maj(); return;
  }
  if (!dicteeAffichee() || E.al.dict !== d || d.session !== s) { rec.arreter(true); return; }  // fenêtre fermée pendant l'autorisation
  d.ecoute = true; d.temps = VX.duree(0);
  arretMicro = () => rec.arreter();
  maj();
}
async function traiterAudio(d, s, blob, type) {
  const vivant = () => E.al.dict === d, maj = () => { if (dicteeAffichee() && vivant()) majDictee(); };
  d.ecoute = false; d.temps = null; arretMicro = null;
  if (!vivant()) return;
  if (!blob || blob.size < 500) { d.info = 'Rien n’a été enregistré.'; return maj(); }
  d.travail = 'Transcription…'; maj();
  const N = alimN(), foods = (N && !N.erreur && N.foods) || [], T = alimT();
  let texte = '', via = iaServeur() ? { serveur: E.gh } : {};
  const transcrire = () => IA.transcrire(cleGroq, blob, { foods, nom: `repas.${VX.extension(type)}`, ...via });
  try {
    try { texte = await transcrire(); }
    catch (e) {
      if (!(via.serveur && e.code === 'absent')) throw e;
      E.ia.serveur = false; via = {};  // serveur sans clé Groq : la clé de ce téléphone, s'il y en a une
      if (!cleGroq) throw e;
      texte = await transcrire();
    }
  } catch (e) {
    d.travail = ''; d.sansIA = true;
    d.erreur = `${IA.messageIA(e)} Le son n’a pas pu être transcrit : retouche le micro pour dicter sans IA, ou écris ton repas.`;
    return maj();
  }
  if (!vivant()) return;
  if (!texte) { d.travail = ''; d.info = 'Rien entendu dans l’enregistrement.'; return maj(); }
  d.travail = 'Analyse du repas…'; maj();
  const repas = s.cible === 'jour' ? null : s.cible;
  const r = await IA.analyserIA(cleGroq, texte, foods, { date: s.date, meal: repas || d.meal, aujourdhui: T }, addD, via);
  d.travail = '';
  if (r.nouveaux && r.nouveaux.length) await retenirAliments(r.nouveaux);  // fiches de la base proposées par le serveur
  const N2 = alimN(); if (!vivant() || !N2 || N2.erreur) return;
  DT.entenduIA(N2, d, s, texte, r.ia ? r.lignes : null, T);
  if (!r.ia) { d.info = `${r.erreur} Repas analysé sans IA.`; if (r.code === 'cle') d.sansIA = true; }
  await sauverDictee(); maj();
}
async function enregistrerDictee(N) {
  const d = E.al.dict; if (!d || !d.lignes.length || DT.aCompleter(N, d.lignes)) return;
  couperMicro();
  E.al.dict = null;  // tout de suite : un double appui n'enregistre pas deux fois
  const S = DT.saisies(N, d.lignes, C.uuid), avant = YZ.photo(N), t0 = Date.now();
  S.forEach((x, i) => { E.actions = AL.fusionner(E.actions, { id: C.uuid(), created_at: isoMs(new Date(t0 + i)), type: x.type, payload: x.payload, etat: 'a_envoyer' }).actions; });
  const note = noterYazio(avant);
  E.al.date = d.lignes.some(x => x.date === d.date) ? d.date : d.lignes[0].date;
  await sauverActions(); await sauverDictee(); await garderYazio(note);
  fermer();
  modele(); rendre();
  bandeau('Enregistré', `${S.length} aliment${S.length > 1 ? 's' : ''}`);
  partager(note);
}
// Frappe d'une quantité ou des kcal d'une ligne : valeurs et totaux tenus à jour sans re-rendu (le clavier reste ouvert).
function saisieDictee(t) {
  const d = E.al.dict, N = alimN(); if (!d || !N || N.erreur) return;
  const x = DT.ligneDe(d, t.dataset.dtq || t.dataset.dtk); if (!x) return;
  if (t.dataset.dtq) x.qte = t.value; else x.kcal = t.value;
  x.touche = true; sauverDictee();
  const k = $('dk-' + x.k); if (k) { const v = DT.kcalLigne(N, x); k.textContent = v != null ? `${AL.kc(v)} kcal` : ''; }
  const e = $('de-' + x.k); if (e) e.textContent = DT.equivalent(N, x);
  const l = t.closest('.dl'); if (l) l.classList.toggle('dl-ko', !DT.ligneValide(N, x));
  majTotaux(N, d);
}
async function agirDictee(a, t, N) {
  const st = E.al;
  if (a === 'al-dicter') {
    if (!dictee(N)) { const T = alimT(), date = st.date || T; st.dict = DT.nouvelleDictee(date, 'lunch'); repasParDefaut(st.dict); await sauverDictee(); rendre(); }
    return ouvrirDictee();
  }
  const d = dictee(N); if (!d) return;
  const k = t.dataset.k, x = k ? DT.ligneDe(d, k) : null;
  if (k && !x) return ouvrirDictee(true);
  switch (a) {
    case 'al-dt-micro': return micro(t.dataset.m || 'jour', t.dataset.date || d.date);
    case 'al-dt-stop': return couperMicro();
    case 'al-dt-ecrit': {
      const txt = (d.ecrit || '').trim(); if (!txt) return;
      repasParDefaut(d); DT.ecrit(N, d, txt, 'jour', alimT()); d.ecrit = '';
      await sauverDictee(); return ouvrirDictee(true, '#dt-txt');
    }
    case 'al-dt-nom':
      d.menu = null; d.ouverte = d.ouverte === k ? null : k;
      delete x.yz; x.q = x.food != null || x.rapide ? '' : x.texte || '';
      return d.ouverte ? ouvrirRecherche() : ouvrirDictee(true);
    case 'al-dt-menu': d.ouverte = null; d.menu = d.menu === k ? null : k; return ouvrirDictee(true);
    case 'al-dt-pm': x.qte = DT.pas(x, +t.dataset.d); x.touche = true; await sauverDictee(); return ouvrirDictee(true);
    case 'al-dt-un': DT.unite(N, x, t.dataset.u); await sauverDictee(); return ouvrirDictee(true);
    case 'al-dt-dep':
      DT.deplacer(d, k, t.dataset.m); d.menu = null; await sauverDictee(); ouvrirDictee(true, `.dl[data-k="${k}"] .dl-nom`);
      return bandeau('Déplacé', `${AL.REPAS_LIB[t.dataset.m]}`);
    case 'al-dt-x': {
      const nom = (AL.aliment(N, x.food) || {}).name || x.nom || x.texte || 'Aliment';
      const remettre = DT.retirer(d, k); d.menu = null; if (d.ouverte === k) d.ouverte = null;
      await sauverDictee(); ouvrirDictee(true);
      const id = C.uuid();
      E.al.annuler[id] = async () => { if (E.al.dict !== d) return; remettre(); await sauverDictee(); if (dicteeAffichee()) ouvrirDictee(true); };
      return bandeau('Retiré', nom, { lib: 'Annuler', act: 'dep-annuler', id });
    }
    case 'al-dt-aj': { const y = DT.ajouterLigne(d, t.dataset.m, t.dataset.date || d.date); y.q = ''; d.ouverte = y.k; d.menu = null; await sauverDictee(); return ouvrirRecherche(); }
    case 'al-dt-inc': { const y = DT.depuisIncompris(d, +t.dataset.i); if (!y) return; y.q = y.texte; d.ouverte = y.k; d.menu = null; await sauverDictee(); return ouvrirRecherche(); }
    case 'al-dt-yz': return chercherYz(x, vivantDt(d, x), redessinerDt(d, x));
    case 'al-dt-yz-pick': return choisirYz(x, t.dataset.p, vivantDt(d, x), redessinerDt(d, x), f => {
      DT.choisir(alimN(), x, f.id); d.ouverte = null; sauverDictee();
      if (dicteeAffichee()) ouvrirDictee(true, `.dl[data-k="${x.k}"] .dl-nom`);
    });
    case 'al-dt-jeter': {
      couperMicro(); st.dict = null; await sauverDictee(); fermer(); rendre();
      const id = C.uuid();
      E.al.annuler[id] = async () => { if (E.al.dict) return; st.dict = d; d.ecoute = false; d.partiel = ''; await sauverDictee(); rendre(); };
      return bandeau('Dictée effacée', `${d.lignes.length} aliment${d.lignes.length > 1 ? 's' : ''}`, { lib: 'Annuler', act: 'dep-annuler', id });
    }
    case 'al-dt-ok': return enregistrerDictee(N);
  }
}
const vivantDt = (d, x) => () => E.al.dict === d && d.ouverte === x.k && DT.ligneDe(d, x.k) === x;
const redessinerDt = (d, x) => () => { if (dicteeAffichee() && vivantDt(d, x)()) ouvrirDictee(true); };
async function libererEau() {
  let n = 0;
  for (const x of E.actions) if (x.type === 'water' && x.retenu && x.retenu <= Date.now() + 50) { delete x.retenu; n++; }
  if (n) { await sauverActions(); synchroniser(); }
}
async function eauAlim(date, ml) {
  await ajouterSaisieAlim('water', { date, ml }, 1500);
  setTimeout(libererEau, 1600);
}
async function enregistrerAlim(N) {
  const st = E.al.dlg; if (!st) return;
  const p = AL.payloadSaisie(N, st, C.uuid());
  if (!p) return;
  fermer();
  E.al.date = st.date; E.al.dlg = null;
  await ajouterSaisieAlim('meal_item', p);
}
// Retrait : appliqué tout de suite, bandeau « Retiré · Annuler » (remet l'aliment, ou retire la saisie pas encore partie).
async function retirerAlim(N) {
  const st = E.al.dlg; if (!st || !st.cible) return;
  const x = itemAlim(N, st.cible); if (!x) return fermer();
  const p = { op: 'delete', ...(st.cible.id != null ? { item_id: st.cible.id } : {}), ...(st.cible.uid ? { uid: st.cible.uid } : {}), label: x.it.name, date: x.d.date };
  fermer(); E.al.dlg = null;
  const r = await ajouterSaisieAlim('meal_item', p);
  const cle = C.uuid();
  E.al.annuler[cle] = async () => {
    const encore = r.action && E.actions.find(y => y.id === r.action.id && y.etat === 'a_envoyer' && !y.depot);
    const avant = YZ.photo(alimN());
    if (r.efface) E.actions.push(r.efface);  // ajout jamais parti, effacé par le retrait : il revient tel quel
    else if (encore) E.actions = E.actions.filter(y => y !== encore);
    else return ajouterSaisieAlim('meal_item', AL.remise(x.it, x.d.date, x.m, C.uuid(), N));
    const note = noterYazio(avant);
    await sauverActions(); await garderYazio(note); modele(); rendre();
    if (r.efface) partager(note); else if (note) envoyerYazio();
  };
  bandeau('Retiré', x.it.name, { lib: 'Annuler', act: 'dep-annuler', id: cle });
}
function agirAlim(a, t) {
  const N = alimN(); if (!N || N.erreur) return;
  const st = E.al, dl = st.dlg;
  if (a === 'al-dicter' || a.startsWith('al-dt-')) return agirDictee(a, t, N);
  switch (a) {
    case 'al-ong': st.onglet = t.dataset.o; return rendre();
    case 'al-j': if (t.dataset.d) { st.date = t.dataset.d; st.pourquoi = false; rendre(); } return;
    case 'al-why': st.pourquoi = !st.pourquoi; return rendre();
    case 'al-fen': st.fen = t.dataset.f; return rendre();
    case 'al-eau': {
      const d = N.days.find(x => x.date === st.date);
      return eauAlim(st.date, Math.max(0, ((d && d.water_ml) || 0) + (+t.dataset.d) * AL.VERRE));
    }
    case 'al-ajout': st.dlg = { date: st.date, meal: t.dataset.m, q: '' }; return ouvrirAlim(N);
    case 'al-item': {
      const x = itemAlim(N, { id: t.dataset.id ? +t.dataset.id : null, uid: t.dataset.uid || null }); if (!x) return;
      st.dlg = AL.etatEdition(N, x.it, x.d.date, x.m); return ouvrirAlim(N);
    }
    case 'al-choix': if (dl) { st.dlg = AL.choixAliment(N, dl, +t.dataset.f); ouvrirAlim(N, true); } return;
    case 'al-rapide': if (dl) { st.dlg = { ...dl, rapide: true, food: null, nom: dl.nom ?? dl.q ?? '' }; ouvrirAlim(N, true); } return;
    case 'al-liste': if (dl) { st.dlg = { date: dl.date, meal: dl.meal, q: dl.q || '' }; ouvrirAlim(N, true); } return;
    case 'al-unite': {
      if (!dl) return;
      const ap = AL.apercuSaisie(N, dl), u = t.dataset.u;
      st.dlg = { ...dl, unite: u, qte: u ? '1' : String(ap ? ap.amount : 100).replace('.', ',') };
      return ouvrirAlim(N, true);
    }
    case 'al-pm': {
      if (!dl) return;
      dl.qte = AL.pasQte(dl, +t.dataset.d);
      const i = $('al-qte'); if (i) i.value = dl.qte;
      return majSaisieAlim(N);
    }
    case 'al-ok': return enregistrerAlim(N);
    case 'al-suppr': return retirerAlim(N);
    case 'al-yz': return chercherYazio();
    case 'al-yz-pick': return choisirYazio(t.dataset.p);
  }
}
// Recherche dans toute la base Yazio (D88) : la fenêtre reste ouverte, le résultat s'y affiche. `st` : état qui porte
// la requête (q) et le résultat (yz) ; vivant() : cet état est toujours celui affiché ; redessiner() : le remontrer.
const fenAlimOuverte = dl => ouverte && E.ecran === 'alim' && E.al.dlg === dl;
async function chercherYz(st, vivant, redessiner) {
  if (!st || !yazio) return;
  const q = String(st.q || '').trim();
  if (q.length < 2) { st.yz = { q, etat: 'erreur', items: [], erreur: 'Tape d’abord au moins deux lettres du nom dans « Rechercher un aliment ».' }; return redessiner(); }
  st.yz = { q, etat: 'charge', items: [] }; redessiner();
  let y;
  try { y = { q, etat: 'ok', items: await yazio.chercher(q) }; }
  catch (e) {
    if (!(e instanceof YZ.ErreurYazio)) console.error('yazio recherche', e);
    y = { q, etat: 'erreur', items: [], erreur: e instanceof YZ.ErreurYazio ? e.message : 'Recherche Yazio impossible pour l’instant.' };
    if (e.code === 'session') { try { Object.assign(E.yz, await yazio.etat()); } catch (e2) { console.error('yazio état', e2); } }
  }
  if (!vivant()) return;
  st.yz = y; redessiner();
}
async function choisirYz(st, pid, vivant, redessiner, appliquer) {
  if (!st || !st.yz || st.yz.choix || !yazio) return;
  st.yz = { ...st.yz, choix: pid, erreur: '' }; redessiner();
  let f;
  try { f = await yazio.produit(pid); }
  catch (e) {
    if (!(e instanceof YZ.ErreurYazio)) console.error('yazio produit', e);
    if (!vivant()) return;
    st.yz = { ...st.yz, choix: null, erreur: e instanceof YZ.ErreurYazio ? e.message : 'Fiche Yazio illisible : choisis un autre produit.' };
    return redessiner();
  }
  E.yzAl = [f, ...E.yzAl.filter(x => x.yz !== f.yz)].slice(0, 200);
  try { await store.ecrire('yz_aliments', E.yzAl); }
  catch (e) { console.error('yazio produit gardé', e); }  // la saisie porte la fiche : rien ne se perd si ce rangement échoue
  if (vivant()) appliquer(f);
}
function chercherYazio() {
  const dl = E.al.dlg;
  return chercherYz(dl, () => E.al.dlg === dl, () => { if (fenAlimOuverte(dl)) ouvrirAlim(alimN(), true); });
}
function choisirYazio(pid) {
  const dl = E.al.dlg;
  return choisirYz(dl, pid, () => E.al.dlg === dl, () => { if (fenAlimOuverte(dl)) ouvrirAlim(alimN(), true); }, f => {
    const N = alimN(), { yz, ...reste } = dl;
    E.al.dlg = AL.choixAliment(N, reste, AL.aliment(N, f.id).id);
    if (fenAlimOuverte(E.al.dlg)) ouvrirAlim(N, true);
  });
}
// Frappe dans la fenêtre de saisie : aperçu et bouton tenus à jour sans re-rendu (le clavier reste ouvert).
function majSaisieAlim(N) {
  const st = E.al.dlg; if (!st) return;
  const ap = $('al-ap'); if (ap) ap.innerHTML = AL.texteApercu(N, st);
  const ok = c.querySelector('[data-act="al-ok"]');
  if (ok) ok.disabled = st.rapide ? !AL.rapideValide(st) : !AL.apercuSaisie(N, st);
}
function saisieAlim(t) {
  const st = E.al.dlg; if (!st) return;
  st[t.dataset.al] = t.value;
  const N = alimN(); if (!N) return;
  majSaisieAlim(N);
}
// Champs de recherche (composant commun, js/recherche.js) : ajout d'exercice, choix d'un aliment.
const SANS = { items: [], autres: 0, total: 0, exact: true, vide: '' };
// D94 : base d'aliments embarquée, chargée à la première recherche ; base complète du serveur quand il répond.
let baseAl = null, baseEtat = '', dernierQ = '';
const enLigne = new Map();  // requête repliée → { etat, items }
let minuterieEnLigne = null;
const rafraichirAliments = () => { RC.rafraichir('al-q'); RC.rafraichir('dt-q'); };
function chargerBase() {
  if (baseAl || baseEtat === 'charge') return;
  baseEtat = 'charge';
  BA.charger().then(b => { baseAl = b; baseEtat = ''; }, e => { console.error('base d’aliments', e); baseEtat = 'erreur'; })
    .then(rafraichirAliments);
}
function chercherEnLigne(q) {
  const k = RC.plier(q);
  if (!parServeur() || k.replace(/ /g, '').length < 3 || enLigne.has(k)) return;
  clearTimeout(minuterieEnLigne);
  minuterieEnLigne = setTimeout(async () => {
    if (RC.plier(dernierQ) !== k || enLigne.has(k)) return;
    enLigne.set(k, { etat: 'charge', items: [] }); rafraichirAliments();
    try { enLigne.set(k, { etat: 'ok', items: (await E.gh.chercherAliments(q)).map(f => ({ ...f, id: f.ref, src: String(f.ref).split(':')[0], uses: 0, last: null })) }); }
    catch (e) { enLigne.set(k, { etat: 'erreur', items: [] }); }
    if (enLigne.size > 60) enLigne.delete(enLigne.keys().next().value);
    rafraichirAliments();
  }, 350);
}
function sourceAl(q) {
  const N = alimN(); if (!N || N.erreur) return SANS;
  dernierQ = q;
  const vide = !RC.mots(q).length;
  if (!vide) { chargerBase(); chercherEnLigne(q); }
  return AL.sourceAliments(N, q, vide ? {} : { base: baseAl ? BA.chercher(baseAl, q, 30) : null, baseEtat, enLigne: enLigne.get(RC.plier(q)) || null });
}
/** Aliments choisis hors catalogue (base ouverte, serveur) : gardés ici jusqu'à ce que l'instantané les connaisse. */
async function retenirAliments(L) {
  const cles = new Set(L.map(AL.cleAliment));
  E.yzAl = [...L, ...E.yzAl.filter(x => !cles.has(AL.cleAliment(x)))].slice(0, 200);
  try { await store.ecrire('yz_aliments', E.yzAl); }
  catch (e) { console.error('aliment gardé', e); }  // la saisie porte la fiche : rien ne se perd si ce rangement échoue
}
RC.enregistrer('mu-ajout', {
  etiquette: 'Exercices',
  source: q => { const b = brouillon(); return b ? MU.sourceAjout(E.snap, b, E.mu.perso, q) : SANS; },
  choisir: x => ajoutExercice(x.creer != null ? x.creer : x.id),
});
RC.enregistrer('al-q', {
  etiquette: 'Aliments',
  saisie: q => { if (E.al.dlg) E.al.dlg.q = q; },
  source: sourceAl,
  choisir: async x => {
    if (x.f) await retenirAliments([x.f]);
    const N = alimN(), dl = E.al.dlg; if (!N || !dl) return;
    E.al.dlg = x.creer != null ? { ...dl, rapide: true, food: null, nom: x.creer } : AL.choixAliment(N, dl, x.id);
    ouvrirAlim(N, true);
  },
});
RC.enregistrer('dt-q', {
  etiquette: 'Aliments',
  saisie: q => { const d = E.al.dict, x = d && d.ouverte ? DT.ligneDe(d, d.ouverte) : null; if (x) x.q = q; },
  source: sourceAl,
  choisir: async r => {
    if (r.f) await retenirAliments([r.f]);
    const N = alimN(), d = E.al.dict, x = d && d.ouverte ? DT.ligneDe(d, d.ouverte) : null; if (!N || !x) return;
    if (r.creer != null) DT.rapide(x, r.creer); else DT.choisir(N, x, r.id);
    d.ouverte = null; sauverDictee();
    ouvrirDictee(true, x.rapide ? `#dri-${x.k}` : `.dl[data-k="${x.k}"] .dl-nom`);
  },
});
RC.installer(document);

// ---------- retours sur l'appli (D75) ----------
const ECRANS = ['Aujourd\'hui', 'Planning', 'Fiche de séance', 'Muscu', 'Alimentation', 'Réglages', 'Autre'];
function statutRetour(r) {
  const a = E.actions.find(x => x.id === r.id);
  return pastille(a ? ET.etatAction(a, { enCours: E.occupe }) : 'applique', { texte: a ? null : 'Reçu' });
}
function sectionRetours() {
  const r = E.retourSaisie;
  return '<section class="reglages-bloc"><h2 class="titre-section">Retours sur l’appli</h2><p class="texte-doux">Ce qui gêne, ce qui manque, une idée : ajouté à la liste des retours.</p>' +
    `<label class="champ"><span>Ton retour</span><textarea id="rt-txt" rows="3" maxlength="4000" data-rt="text">${esc(r.text)}</textarea></label>` +
    `<label class="champ"><span>Écran concerné (facultatif)</span><select id="rt-scr" data-rt="screen"><option value="">—</option>${ECRANS.map(x => `<option${x === r.screen ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` +
    `<button class="btn btn-principal btn-large" type="button" data-act="rt-env"${r.text.trim() ? '' : ' disabled'}>Envoyer le retour</button>` +
    (E.retours.length ? '<ul class="liste">' + E.retours.slice().reverse().map(x => `<li class="ligne ligne-statique"><span class="ligne-t"><b>${esc(x.text)}</b><small>${jl(x.date)}${x.screen ? ' · ' + esc(x.screen) : ''}</small></span>${statutRetour(x)}</li>`).join('') + '</ul>' : '') +
    '</section>';
}
async function envoyerRetour() {
  const r = E.retourSaisie, text = r.text.trim(); if (!text) return;
  const a = await ajouterAction('app_feedback', { text, screen: r.screen || null, date: aujourdhui() });
  E.retours.push({ id: a.id, date: aujourdhui(), screen: r.screen || null, text });
  E.retourSaisie = { text: '', screen: '' };
  await store.ecrire('retours', E.retours);
  rendre();
}

// ---------- réglages / premier lancement ----------
// Connexion : vocabulaire de l'utilisateur (compte, espace de données, profil, clé d'accès) ; une fois configurée, elle
// est repliée (on y revient rarement).
function ecranReglages() {
  const c0 = E.cfg || (DEMO ? { owner: 'demo', repo: 'coach-donnees', token: 'demo', phrase: 'demo', identifiant: '' } : { owner: Q.get('owner') || '', repo: Q.get('repo') || '', identifiant: Q.get('identifiant') || '' });
  const champ = (id, lib, val, type, aide, extra) => `<label class="champ" for="${id}"><span>${lib}</span><input type="${type}" id="${id}" value="${esc(val || '')}" autocapitalize="off" autocomplete="off" spellcheck="false"${extra || ''}>${aide ? `<small>${aide}</small>` : ''}</label>`;
  const form = '<form id="f-cfg" autocomplete="off" class="reglages-form">' +
    (E.cfg ? '' : '<p class="texte-doux">Ces informations viennent de la page de mise en service. La clé d’accès et la phrase secrète restent sur ce téléphone ; la phrase n’est jamais envoyée.</p>') +
    champ('f-owner', 'Compte', c0.owner, 'text', 'Nom du compte qui héberge tes données') +
    champ('f-repo', 'Espace de données', c0.repo || 'coach-donnees', 'text') +
    champ('f-id', 'Profil', c0.identifiant, 'text', 'Ton prénom en minuscules, sans accent (ex. maxime)') +
    (E.cfg && !E.cfg.identifiant && !DEMO ? '<p class="alerte alerte-info">Ce téléphone lit encore l’ancien emplacement des données. Renseigne ton profil puis « Vérifier et enregistrer ».</p>' : '') +
    champ('f-token', 'Clé d’accès', c0.token, 'password') +
    champ('f-phrase', 'Phrase secrète', c0.phrase, 'password') +
    '<button class="btn btn-principal btn-large" type="button" data-act="cfg-test">Vérifier et enregistrer</button>' +
    '<p class="res" id="cfg-res" role="status"></p></form>';
  if (!E.cfg) return DEMO ? `<div class="reglages"><p class="intro">Bienvenue. Relie ce téléphone à tes données d’entraînement.</p>${form}</div>` : AC.ecranAccueil(E.ac, form);
  // D96 : avec le serveur, ni connexion GitHub, ni adresse, ni clé à saisir (masquées, gardées pour l'iPhone de Maylis)
  const sv = !!E.cfg.serveur && !DEMO;
  const compte = sv ? AC.sectionCompte(E.ac, E.cfg, { prenom: PF.prenomDe(E.snap) || E.cfg.prenom, cle: SV.CLE_RE.test(jetonServeur) }) + AC.sectionAdmin(E.ac)
    : (DEMO ? '' : `<details class="carte reglages-bloc" id="d-serveur"${E.ac.profils || E.ac.charge || E.ac.erreur ? ' open' : ''}><summary><b>Serveur</b><small>non utilisé (données par GitHub)</small></summary><p class="texte-doux">Avec le serveur, chaque saisie est enregistrée en une seconde, sans le PC. Tailscale doit être actif sur ce téléphone.</p>${AC.formConnexion(E.ac)}</details>`);
  return '<div class="reglages">' +
    (sv ? '' : `<details class="carte reglages-bloc"${!E.cfg.identifiant && !DEMO ? ' open' : ''}><summary><b>Connexion</b><small>${esc(E.cfg.identifiant || 'profil à renseigner')}</small></summary>${form}</details>`) +
    compte +
    (DEMO ? '' : GM.sectionGarmin(E.gm, { natif: garminNatif(), serveur: parServeur() })) +
    DT.sectionYazio(E.yz) +
    // clé Groq : commune, sur le serveur ; le champ ne revient que si le serveur n'en a pas (repli D94)
    (iaServeur() ? '' : DT.sectionIA(E.ia, { serveur: parServeur() })) +
    sectionRetours() +
    MAJ.sectionReglages() +
    '<section class="reglages-bloc"><h2 class="titre-section">Ce téléphone</h2><p class="texte-doux">Efface les réglages et les saisies gardées sur ce téléphone. Tes données déjà envoyées ne bougent pas.</p>' +
    '<button class="btn btn-danger btn-large" type="button" data-act="effacer">Tout effacer de ce téléphone</button></section>' +
    '<p class="texte-doux sources-donnees">Données alimentaires : Open Food Facts (ODbL), Ciqual (Anses)</p></div>';
}

async function testerEtEnregistrer() {
  const v = id => $(id).value.trim();
  const cfg = { owner: v('f-owner'), repo: v('f-repo') || 'coach-donnees', identifiant: PF.normaliserIdentifiant($('f-id').value), token: v('f-token'), phrase: $('f-phrase').value };
  const res = $('cfg-res'), bt = $('vue').querySelector('[data-act="cfg-test"]');
  const dire = (t, ok) => { res.textContent = t; res.className = 'res ' + (ok ? 'res-ok' : 'res-ko'); };
  if (!cfg.owner || !cfg.token || !cfg.phrase) return dire('Remplis le compte, la clé d’accès et la phrase secrète.');
  if (!/^[A-Za-z0-9-]+$/.test(cfg.owner) || !/^[A-Za-z0-9._-]+$/.test(cfg.repo)) return dire('Compte ou espace de données invalide : lettres, chiffres et tirets seulement.');
  if (!PF.identifiantValide(cfg.identifiant)) return dire('Profil invalide : minuscules, chiffres et tirets, sans accent (ex. maxime).');
  dire('Vérification en cours, quelques secondes…', true);
  if (bt) { bt.disabled = true; bt.textContent = 'Vérification…'; }
  const gh = client(cfg);
  let snap = null, etag = null;
  try {
    await gh.verifierDepot();
    try {
      const r = await gh.lireInstantane(null);
      snap = await C.dechiffrerJSON(JSON.parse(r.texte), cfg.phrase);
      etag = r.etag;
    } catch (e) {
      if (e.code !== 404) throw e;
    }
  } catch (e) {
    if (bt) { bt.disabled = false; bt.textContent = 'Vérifier et enregistrer'; }
    return dire(e instanceof C.ErreurDechiffrement ? 'Connexion réussie, mais la phrase secrète ne correspond pas.' : e.message);
  }
  const change = !E.cfg || E.cfg.phrase !== cfg.phrase || E.cfg.owner !== cfg.owner || E.cfg.repo !== cfg.repo || (E.cfg.identifiant || '') !== cfg.identifiant;
  if (E.cfg && E.cfg.serveur) cfg.serveur = E.cfg.serveur;  // D92 : le serveur reste le transport s'il est réglé
  E.cfg = cfg; E.gh = cfg.serveur ? client(cfg) : gh;
  await store.ecrire('cfg', cfg);
  PF.demanderPersistance();  // saisies en attente gardées même si l'espace manque (pas d'attente)
  if (cfg.serveur) { E.ecranPlein = null; bandeau('Connexion GitHub enregistrée', 'le serveur reste utilisé'); modele(); rendre(); synchroniser(); return; }
  if (snap || change) { E.snap = snap; E.etag = etag; await store.ecrire('snap', snap); await store.ecrire('etag', etag); }
  if (E.snap) traiterAcks();
  E.ecranPlein = null;
  if (snap) { message(''); bandeau('Connexion réussie', PF.prenomDe(snap) ? 'profil ' + PF.prenomDe(snap) : ''); }
  else message('Connexion réussie, mais aucune donnée n’est encore publiée pour ce profil.', true);
  modele(); rendre();
}

// Section « Serveur » (D92) : test de l'adresse (lecture de l'instantané), puis le serveur devient le transport.
async function testerServeur() {
  const url = SV.normaliserAdresse($('sv-url').value), identifiant = PF.normaliserIdentifiant($('sv-id').value), jeton = $('sv-jeton').value.trim();
  const res = $('sv-res'), bt = $('vue').querySelector('[data-act="sv-test"]');
  const dire = (t, ok) => { res.textContent = t; res.className = 'res ' + (ok ? 'res-ok' : 'res-ko'); };
  if (!url) return dire('Adresse invalide : une adresse https:// est attendue (ex. https://coach-serveur.tail421ad9.ts.net).');
  if (!identifiant) return dire('Renseigne ton profil : ton prénom en minuscules, sans accent (ex. maxime).');
  if (!PF.identifiantValide(identifiant)) return dire('Profil invalide : minuscules, chiffres et tirets, sans accent (ex. maxime).');
  dire('Test en cours…', true);
  if (bt) { bt.disabled = true; bt.textContent = 'Test…'; }
  const sv = SV.serveur({ url, jeton, identifiant });
  let r;
  try { r = await sv.lireInstantane(null); } catch (e) {
    if (bt) { bt.disabled = false; bt.textContent = 'Tester et utiliser le serveur'; }
    return dire(e.message);
  }
  const attente = E.actions.filter(a => a.etat === 'envoyee').length;
  E.cfg = { ...(E.cfg || {}), serveur: url, identifiant };
  Object.assign(E.gm, { etat: 'inconnu', lu: false, res: '' });  // autre serveur ou profil : état Garmin à relire
  jetonServeur = jeton;
  await garderJeton(jeton);
  await store.ecrire('cfg', E.cfg);
  PF.demanderPersistance();
  E.gh = sv; E.snap = r.snap; E.etag = r.etag;
  await store.ecrire('snap', r.snap); await store.ecrire('etag', r.etag);
  traiterAcks();
  E.ecranPlein = null;
  message(attente ? `${attente} envoi${attente > 1 ? 's' : ''} déjà parti${attente > 1 ? 's' : ''} par GitHub attend${attente > 1 ? 'ent' : ''} encore l’accusé du PC.` : '');
  bandeau('Serveur relié', PF.prenomDe(r.snap) ? 'profil ' + PF.prenomDe(r.snap) : '');
  modele(); rendre();
  synchroniser(true);
}
async function oublierServeur() {
  const { serveur, ...reste } = E.cfg || {};
  E.cfg = reste.owner ? reste : null;
  jetonServeur = '';
  await garderJeton('');
  await store.ecrire('cfg', E.cfg);
  E.gh = E.cfg ? client(E.cfg) : null; E.etag = null;
  await store.ecrire('etag', null);
  E.ecranPlein = null;
  bandeau(E.cfg ? 'Retour à GitHub' : 'Serveur retiré', '');
  modele(); rendre();
  if (E.cfg) synchroniser();
}

// ---------- connexion par profil et mot de passe, administration (D96) ----------
// Le serveur est intégré (SV.ADRESSE_SERVEUR). La connexion délivre une clé d'appareil (D95), rangée dans le coffre
// (garderJeton) ; le mot de passe ne quitte le champ que pour la requête de connexion, il n'est gardé nulle part.
const rendreReglages = () => { if (!E.cfg || E.ecranPlein === 'reglages') rendre(); };
// seul le formulaire de connexion est redessiné : le reste des Réglages (volet GitHub ouvert, saisie en cours) ne bouge pas
function rendreConnexion() {
  const f = $('f-ac');
  if (!f) return rendreReglages();
  f.outerHTML = AC.formConnexion(E.ac, { profilFixe: (E.cfg && E.cfg.serveur && E.cfg.identifiant) || '' });
}
const direAc = (id, t, ok) => { const r = $(id); if (r) { r.textContent = t; r.className = 'res ' + (t ? (ok ? 'res-ok' : 'res-ko') : ''); } };
async function chargerProfils() {
  if (E.ac.charge) return;
  E.ac.charge = true; E.ac.erreur = '';
  rendreConnexion();
  try {
    E.ac.profils = await SV.serveur({ url: SV.ADRESSE_SERVEUR }).profils();
    if (E.ac.profils.length === 1 && !E.ac.choix) E.ac.choix = E.ac.profils[0].id;
  } catch (e) {
    console.warn('liste des profils non lue', e && e.code);
    E.ac.erreur = e.code === 404 ? 'Le serveur n’est pas encore à jour pour la connexion par mot de passe.' : e.message;
  } finally { E.ac.charge = false; rendreConnexion(); }
}
function choisirProfil(id) {
  Object.assign(E.ac, { choix: id, etape: 'connexion', res: '', ok: false });
  rendreConnexion();
  const m = $('ac-mdp'); if (m) m.focus();
}
async function connecterCompte() {
  if (E.ac.occupe) return;
  const premier = E.ac.etape === 'premier';
  const profil = (E.cfg && E.cfg.serveur && E.cfg.identifiant) || E.ac.choix;
  const dire = (t, ok) => { E.ac.res = t; E.ac.ok = !!ok; direAc('ac-res', t, ok); };
  if (!profil) return dire('Choisis d’abord ton prénom.');
  if (E.cfg && E.cfg.identifiant && E.cfg.identifiant !== profil) return dire(`Ce téléphone est relié au profil ${E.cfg.identifiant} : efface-le d’abord (en bas des Réglages).`);
  let mdp;
  if (premier) {
    const m1 = ($('ac-mdp1') || {}).value || '', m2 = ($('ac-mdp2') || {}).value || '';
    const k = AC.controleNouveau(m1, m2); if (k) return dire(k);
    mdp = m1;
  } else {
    mdp = ($('ac-mdp') || {}).value || '';
    if (!mdp) return dire('Tape ton mot de passe.');
  }
  const rester = !$('ac-rester') || $('ac-rester').checked;
  const bt = document.querySelector('#f-ac [type="submit"]');
  E.ac.occupe = true; if (bt) { bt.disabled = true; bt.textContent = premier ? 'Enregistrement…' : 'Connexion…'; }
  dire('', false);
  let r;
  try { r = await SV.serveur({ url: SV.ADRESSE_SERVEUR }).connecter(profil, mdp, AC.nomAppareil(), premier); } catch (e) {
    E.ac.occupe = false;
    if (e.peutDefinir) { Object.assign(E.ac, { etape: 'premier', res: '', ok: false }); rendreConnexion(); const m = $('ac-mdp1'); if (m) m.focus(); return; }
    // échec : la saisie reste (pas de nouveau rendu), le bouton revient
    if (bt) { bt.disabled = false; bt.textContent = premier ? 'Enregistrer et me connecter' : 'Se connecter'; }
    return dire(e.message || 'Connexion impossible.');
  }
  mdp = '';
  const attente = E.actions.filter(a => a.etat === 'envoyee').length, githubAvant = !!(E.cfg && !E.cfg.serveur);
  const autreProfil = !E.cfg || E.cfg.identifiant !== r.profil;
  generation++;
  jetonServeur = r.cle;
  // « Rester connecté » décoché : la clé ne vit qu'en mémoire, et le prochain démarrage repasse par la connexion
  await garderJeton(rester ? r.cle : null);
  E.cfg = { ...(E.cfg || {}), serveur: SV.ADRESSE_SERVEUR, identifiant: r.profil, prenom: r.prenom || '', session: !rester };
  await store.ecrire('cfg', E.cfg);
  PF.demanderPersistance();
  E.gh = client(E.cfg);
  if (githubAvant || autreProfil) { E.etag = null; await store.ecrire('etag', null); }
  if (autreProfil) { E.snap = null; await store.ecrire('snap', null); annulerMicroCoach(); E.co = CO.etatInitial(); }
  Object.assign(E.gm, { etat: 'inconnu', lu: false, res: '' });
  E.ac = { ...AC.etatInitial(), profils: E.ac.profils };
  E.ecranPlein = null; E.reconnexion = false;
  if (document.activeElement) document.activeElement.blur();
  message(githubAvant && attente ? `${attente} envoi${attente > 1 ? 's' : ''} déjà parti${attente > 1 ? 's' : ''} par GitHub attend${attente > 1 ? 'ent' : ''} encore l’accusé du PC.` : '');
  bandeau('Connecté', r.prenom || r.profil);
  modele(); rendre();
  synchroniser(true);
}
function demanderDeconnexion() {
  const n = E.actions.length + E.mu.brouillons.length;
  ouvrirFeuille('Se déconnecter ?', `<p>Ce téléphone oubliera ton profil et ${n ? '<b>les saisies pas encore envoyées</b>' : 'les données gardées ici'}. Ce qui a déjà été envoyé reste sur le serveur. Pour revenir : ton prénom et ton mot de passe.</p>` +
    '<div class="actions-col"><button type="button" class="btn btn-danger btn-large" data-act="ac-deconnecter-ok">Se déconnecter</button><button type="button" class="btn btn-secondaire btn-large" data-act="feuille-fermer">Annuler</button></div>');
}
async function deconnecterCompte() {
  fermerFeuille();
  let revoquee = true;
  try { await E.gh.deconnecter(); } catch (e) { revoquee = false; console.warn('clé non révoquée sur le serveur', e && (e.erreur || e.code)); }
  await effacer();
  bandeau('Déconnecté', revoquee ? '' : 'serveur injoignable : l’administrateur pourra retirer cet appareil');
}
async function lireAdmin() {
  E.ac.adminLu = true;
  try { E.ac.admin = await E.gh.adminEtat(); rendreReglages(); } catch (e) {
    // 403 : pas administrateur (cas normal, rien à montrer) ; 404 : serveur pas encore à jour
    if (e.code === 403 || e.code === 404) return;
    console.warn('administration non lue', e && (e.erreur || e.code));
    // réseau ou refus passager : nouvel essai à un prochain affichage des Réglages, une minute plus tard au plus tôt
    setTimeout(() => { E.ac.adminLu = false; }, 60e3);
    if (E.ac.admin) { Object.assign(E.ac, { adminRes: 'Liste des profils non relue : ' + e.message, adminOk: false }); rendreReglages(); }
  }
}
const profilAdmin = id => ((E.ac.admin && E.ac.admin.profils) || []).find(x => x.id === id);
const appareilAdmin = id => ((E.ac.admin && E.ac.admin.appareils) || []).find(x => x.id === id);
async function validerAdmin(form) {
  const quoi = form.dataset.quoi, bt = form.querySelector('[type="submit"]');
  const dire = (t, ok) => direAc('adm-feuille-res', t, ok);
  const m1 = ($('adm-mdp1') || {}).value || '', m2 = ($('adm-mdp2') || {}).value || '';
  let corps, chemin, fait;
  if (quoi === 'creer') {
    const prenom = (($('adm-prenom') || {}).value || '').trim(), id = AC.identifiantDe(prenom);
    if (!prenom) return dire('Donne le prénom.');
    if (!PF.identifiantValide(id)) return dire('Prénom inutilisable : il doit commencer par une lettre.');
    corps = { id, prenom, mot_de_passe: m1 }; chemin = 'profils'; fait = `Profil ${prenom} créé.`;
  } else {
    const p = profilAdmin(form.dataset.p); if (!p) return dire('Profil introuvable : rouvre les Réglages.');
    corps = { profil: p.id, mot_de_passe: m1 }; chemin = 'mot-de-passe'; fait = `Mot de passe de ${p.prenom} enregistré.`;
  }
  const k = AC.controleNouveau(m1, m2); if (k) return dire(k);
  if (bt) bt.disabled = true;
  dire('Enregistrement…', true);
  try { E.ac.admin = await E.gh.admin(chemin, corps); } catch (e) { if (bt) bt.disabled = false; return dire(e.message); }
  fermerFeuille();
  Object.assign(E.ac, { adminRes: fait, adminOk: true });
  rendreReglages();
}
async function revoquerAdmin(id) {
  const x = appareilAdmin(id);
  const bt = document.querySelector('[data-act="adm-revoquer-ok"]'); if (bt) bt.disabled = true;
  try { E.ac.admin = await E.gh.admin('revoquer', { id }); } catch (e) { if (bt) bt.disabled = false; return direAc('adm-feuille-res', e.message, false); }
  fermerFeuille();
  if (x && x.actuel) { await effacer(); return bandeau('Ce téléphone est déconnecté', 'son accès vient d’être révoqué'); }
  Object.assign(E.ac, { adminRes: `Accès de « ${x ? x.appareil : id} » révoqué.`, adminOk: true });
  rendreReglages();
}

// ---------- Garmin depuis le téléphone (D95) ----------
// Page de connexion Garmin dans une fenêtre native à part (le mot de passe reste chez Garmin) → ticket à usage unique →
// serveur, qui l'échange contre ses jetons. Le ticket n'est ni gardé, ni affiché, ni journalisé.
const natifGarmin = () => (!DEMO && window.coachNatif && window.coachNatif.garmin) || null;
const garminNatif = () => !!natifGarmin();
const majGarmin = p => { Object.assign(E.gm, p); if (E.ecranPlein === 'reglages' || !E.cfg) rendre(); };
async function lireEtatGarmin() {
  E.gm.lu = true;
  try { const r = await E.gh.garminEtat(); majGarmin({ etat: r.connecte ? 'connecte' : 'absent' }); } catch (e) {
    console.warn('état Garmin non lu', e);
    // lu reste vrai : pas de nouvel essai à chaque rendu. 404 : serveur pas encore à jour (pas de bouton inutile) ;
    // autre échec : état inconnu (jamais « non relié » à tort), « Connecter Garmin » reste possible
    if (e.code === 404) return majGarmin({ etat: 'indispo', res: '' });
    majGarmin({ etat: 'inconnu', res: 'État Garmin non lu : ' + e.message, ok: false });
  }
}
async function connecterGarmin() {
  if (E.gm.occupe || !parServeur() || !garminNatif()) return;
  majGarmin({ occupe: true, etape: 'Page Garmin ouverte…', res: '' });
  let r;
  try { r = await natifGarmin().connecter(E.gm.variante); } catch (e) {
    const m = GM.messageNatif(e);
    if (!m.annule) console.warn('connexion Garmin (page)', e && e.code);
    return majGarmin({ occupe: false, etape: '', res: m.message, ok: false, essais: E.gm.essais + (m.annule ? 0 : 1) });
  }
  majGarmin({ etape: 'Enregistrement sur le serveur…' });
  try {
    const out = await E.gh.garminConnecter(r.ticket, r.service);
    majGarmin({ occupe: false, etape: '', etat: 'connecte', ok: true, essais: 0,
      res: 'Garmin relié' + (out && out.compte ? ` (${out.compte})` : '') + '. Première mise à jour lancée.' });
    bandeau('Garmin relié', 'mise à jour en cours');
    synchroniser(true);
  } catch (e) {
    console.warn('connexion Garmin (serveur)', e && e.erreur);
    majGarmin({ occupe: false, etape: '', res: e.message, ok: false, essais: E.gm.essais + 1 });
  }
}
function demanderDeconnexionGarmin() {
  ouvrirFeuille('Déconnecter Garmin ?', '<p>Le serveur oubliera l’accès à ton compte Garmin : plus aucune nouvelle activité n’arrivera tant que tu ne le relies pas à nouveau. Tes données déjà récupérées restent.</p>' +
    '<div class="actions-col"><button type="button" class="btn btn-danger btn-large" data-act="gm-deconnecter-ok">Déconnecter Garmin</button><button type="button" class="btn btn-secondaire btn-large" data-act="feuille-fermer">Annuler</button></div>');
}
async function deconnecterGarmin() {
  fermerFeuille();
  majGarmin({ occupe: true, etape: 'Déconnexion…', res: '' });
  try {
    await E.gh.garminDeconnecter();
    try { await natifGarmin().effacerSession(); } catch (e) { console.warn('cookies Garmin non effacés', e); }
    majGarmin({ occupe: false, etape: '', etat: 'absent', res: 'Garmin déconnecté.', ok: true });
  } catch (e) { majGarmin({ occupe: false, etape: '', res: e.message, ok: false }); }
}

function demanderEffacement() {
  ouvrirFeuille('Tout effacer de ce téléphone ?', `<p>Les réglages et ${E.actions.length || E.mu.brouillons.length ? '<b>les saisies pas encore envoyées</b>' : 'les données gardées'} seront effacés de ce téléphone. Ce qui a déjà été envoyé ne bouge pas.</p>` +
    '<div class="actions-col"><button type="button" class="btn btn-danger btn-large" data-act="effacer-ok">Tout effacer</button><button type="button" class="btn btn-secondaire btn-large" data-act="feuille-fermer">Annuler</button></div>');
}
async function effacer() {
  fermerFeuille();
  generation++;
  await store.toutEffacer();
  if (yazio) await yazio.deconnecter();
  try { await garderCleIA(null); } catch (e) { console.error('clé IA non effacée'); }
  E.ia.res = '';
  if (coffre()) await coffre().effacer(SV.CLE_JETON);
  jetonServeur = '';
  if (garminNatif()) { try { await natifGarmin().effacerSession(); } catch (e) { console.warn('cookies Garmin non effacés', e); } }
  Object.assign(E.gm, { etat: 'inconnu', occupe: false, etape: '', res: '', ok: false, essais: 0, variante: 'mobile', lu: false });
  E.ac = AC.etatInitial();
  // D97 (relecture) : la discussion, la mémoire et les propositions d'un profil ne survivent jamais à la déconnexion
  annulerMicroCoach(); E.co = CO.etatInitial(); E.vue = 'jour';
  Object.assign(E.yz, { connecte: false, perdu: false, email: '', file: [], erreur: '' }); E.al.dict = null; E.al.dlg = null; E.yzAl = [];
  C.oublierCles();
  try { localStorage.clear(); } catch (e) { /* stockage indisponible : rien à effacer de plus */ }
  Object.assign(E, { cfg: null, gh: null, snap: null, etag: null, M: null, actions: [], historique: [], debriefs: [], ressentis: {}, mu: { brouillons: [], perso: {}, cur: null, choix: false, menu: null, filtre: { typ: '', q: '', n: 0 } }, ecranPlein: null, msg: '', msgErr: false, derniere: null });
  rendre();
  bandeau('Tout est effacé de ce téléphone', '');
}

// ---------- retour arrière : bouton retour Android, « ‹ » de l'en-tête, retour du navigateur ----------
// Ordre : feuille, fiche, glisser en cours, écran plein (Réglages, Envois), éditeur muscu, onglet → Aujourd'hui.
// Renvoie false quand il n'y a plus rien à refermer (l'appli Android se ferme alors).
function retourArriere() {
  if (feuilleOuverte) { fermerFeuille(); return true; }
  if (ouverte) { fermer(); return true; }
  if (drag) { finir(); return true; }
  if (E.ecranPlein && E.cfg) { fermerEcranPlein(); return true; }
  if (E.vue === 'muscu' && (brouillon() || E.mu.choix)) { quitterEditeur(); muRendre(true); return true; }
  if (E.cfg && E.vue !== 'jour') { allerVue('jour'); return true; }
  return false;
}
globalThis.coachRetour = retourArriere;
$('retour').addEventListener('click', () => retourArriere());
$('indic').addEventListener('click', () => ouvrirEcranPlein('envois'));
$('reglages').addEventListener('click', () => ouvrirEcranPlein('reglages'));

// ---------- clics ----------
let stopClic = false;
async function agir(t) {
  const a = t.dataset.act, s = seanceCourante();
  if (a.startsWith('mu-')) return agirMuscu(a, t);
  if (a.startsWith('an-')) return agirAnalyse(a, t);
  if (a.startsWith('al-')) return agirAlim(a, t);
  if (a.startsWith('maj-')) return MAJ.agir(a, t);
  if (a.startsWith('co-')) return agirCoach(a, t);
  if (a === 'yz-ouvrir') return ouvrirEcranPlein('reglages');
  if (a === 'yz-entrer') return entrerYazio();
  if (a === 'yz-sortir') return sortirYazio();
  if (a === 'ia-tester') return testerIA();
  if (a === 'ia-retirer') return retirerIA();
  if (a === 'yz-envoyer') { E.yz.erreur = ''; const p = envoyerYazio(); rendre(); return p; }
  switch (a) {
    case 'prec': return montrer(E.cur - 1);
    case 'suiv': return montrer(E.cur + 1);
    case 'retour': E.pend = null; return s ? montrer(E.cur) : fermer();
    case 'dep': return s && dlgDeplacer(s, s.w);
    case 'dep-w': return s && dlgDeplacer(s, +t.dataset.n);
    case 'dep-ok': { const op = s && opDeplacement(E.M, s, t.dataset.d); return op && deplacerOuApercu(op); }
    case 'dep-annuler': return annulerDeplacement(t.dataset.id);
    case 'int': return s && dlgIntervertir(s, s.w);
    case 'int-w': return s && dlgIntervertir(s, +t.dataset.n);
    case 'int-ok': { const b = E.M.S.find(x => x.id === +t.dataset.b), op = s && b && opInterversion(E.M, s, b); return op && deplacerOuApercu(op); }
    case 'res-direct': return montrer(+t.dataset.i, true);
    case 'leg-sem': { const tt = t.closest('.ptete'); if (tt) { tt.classList.toggle('leg'); t.setAttribute('aria-expanded', String(tt.classList.contains('leg'))); } return; }
    case 'ong': E.onglet = t.dataset.o; return montrer(E.cur);
    case 'valider': { const op = E.pend; E.pend = null; if (!op) return; fermer(); await ajouterAction(op.type, op.payload); return; }
    case 'annuler': E.pend = null; return s ? montrer(E.cur) : fermer();
    case 'res': {
      const r = s ? E.saisie : E.saisieJour; if (!r) return;
      r[t.dataset.f] = String(r[t.dataset.f]) === t.dataset.val ? undefined : t.dataset.val;
      // mise à jour en place (pas de re-rendu, pas de retour en haut) ; la douleur ajoute des champs : re-rendu gardé
      if (t.dataset.f === 'douleur') { if (r.douleur === 'oui' && r.int == null) r.int = '3'; return s ? montrer(E.cur) : dlgJour(true); }
      t.parentNode.querySelectorAll('button').forEach(b => { const on = String(r[t.dataset.f]) === b.dataset.val; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      const ok = c.querySelector('[data-act="res-ok"]');
      if (ok) ok.disabled = !(r.rpe || r.legs || r.breath || r.douleur === 'oui' || (r.com || '').trim());
      return;
    }
    case 'res-ok': return envoyerRessenti(s);
    case 'res-edit': { if (!s) return; const r = ressentiSeance(E.M, s, ctxDetail()); E.saisie = r ? versSaisie(r) : {}; E.edition = true; return montrer(E.cur); }
    case 'res-edit-jour': { const r = ressentiJour(); E.saisieJour = r ? versSaisie(r) : {}; E.editionJour = true; return dlgJour(true); }
    case 'res-annuler': if (s) { E.saisie = {}; E.edition = false; return montrer(E.cur); } E.saisieJour = null; E.editionJour = false; return dlgJour(true);
    case 'ressenti-jour': E.editionJour = false; return dlgJour();
    case 'sync': return synchroniser(true);
    case 'env-refaire': return refaireEnvoi(t.dataset.id);
    case 'env-ignorer': return ignorerEnvoi(t.dataset.id);
    case 'bandeau-x': return masquerBandeau();
    case 'feuille-fermer': return fermerFeuille();
    case 'cfg-test': return testerEtEnregistrer();
    case 'sv-test': return testerServeur();
    case 'sv-oublier': return oublierServeur();
    case 'ac-profils': E.ac.erreur = ''; return chargerProfils();
    case 'ac-profil': return choisirProfil(t.dataset.p);
    case 'mdp-voir': {
      const i = $(t.dataset.for); if (!i) return;
      const voir = i.type === 'password'; i.type = voir ? 'text' : 'password';
      t.textContent = voir ? 'Masquer' : 'Afficher'; t.setAttribute('aria-pressed', String(voir));
      t.setAttribute('aria-label', voir ? 'Masquer le mot de passe' : 'Afficher le mot de passe'); i.focus(); return;
    }
    case 'ac-retour': Object.assign(E.ac, { etape: 'connexion', res: '' }); return rendreConnexion();
    case 'ac-ouvrir': E.ac.ouvert = true; rendreReglages(); { const m = $('ac-mdp'); if (m) m.focus(); } return;
    case 'ac-deconnecter': return demanderDeconnexion();
    case 'ac-deconnecter-ok': return deconnecterCompte();
    case 'adm-mdp': { const p = profilAdmin(t.dataset.p); return p && ouvrirFeuille(`Mot de passe de ${p.prenom}`, AC.feuilleMotDePasse(p)); }
    case 'adm-creer': return ouvrirFeuille('Créer un profil', AC.feuilleCreer());
    case 'adm-revoquer': { const x = appareilAdmin(t.dataset.id); return x && ouvrirFeuille('Révoquer cet appareil ?', AC.feuilleRevoquer(x)); }
    case 'adm-revoquer-ok': return revoquerAdmin(t.dataset.id);
    case 'gm-connecter': return connecterGarmin();
    case 'gm-deconnecter': return demanderDeconnexionGarmin();
    case 'gm-deconnecter-ok': return deconnecterGarmin();
    case 'gm-variante': return majGarmin({ variante: E.gm.variante === 'portail' ? 'mobile' : 'portail', res: '' });
    case 'effacer': return demanderEffacement();
    case 'effacer-ok': return effacer();
    case 'suppr': return s && confirmerSuppression('Supprimer cette séance ?', `${nomSeance(s)} du ${jl(s.d)} sera retirée du plan.`, 'suppr-ok');
    case 'suppr-ok': return s && supprimerSeance(s);
    case 'edit': return s && ouvrirEdition(s);
    case 'edit-ok': return s && validerEdition(s);
    case 'prop-ouvrir': return ouvrirPropositions();
    case 'prop-ok': return decider(+t.dataset.p, 'accept');
    case 'prop-non': { const p = propositions().find(x => x.id === +t.dataset.p); return p && ouvrirFeuille('Refuser cette proposition ?', PR.confirmationRefus(p)); }
    case 'prop-non-ok': return decider(+t.dataset.p, 'refuse');
    case 'lien': return ouvrirLien(+t.dataset.a);
    case 'lien-ok': return envoyerLien(+t.dataset.a, t.dataset.s ? +t.dataset.s : null, false);
    case 'lien-auto': return envoyerLien(+t.dataset.a, null, true);
    case 'rt-env': return envoyerRetour();
  }
}

document.addEventListener('click', e => {
  if (stopClic) { e.preventDefault(); e.stopPropagation(); stopClic = false; return; }
  const t = e.target.closest('[data-act],[data-v],[data-i],[data-h]');
  if (!t || t.disabled) return;
  if (t.dataset.act) { e.preventDefault(); agir(t); return; }
  if (t.dataset.v) {
    // onglet : quitter l'éditeur muscu le signale (saisie pas envoyée) ; l'onglet actif retouché remonte en haut
    if (editeurMuscu()) quitterEditeur();
    return allerVue(t.dataset.v);
  }
  if (t.dataset.i !== undefined) return montrer(+t.dataset.i, !!t.dataset.res);
  if (t.dataset.h !== undefined) { const x = E.M && E.M.H[+t.dataset.h]; if (x) { E.cur = -1; ouvrir(detailHors(E.M, x)); } return; }
});
// Courbe de l'analyse : lecture au doigt (glisser) ou à la souris.
c.addEventListener('pointermove', e => { const sv = e.target.closest && e.target.closest('#an-cv svg'); if (sv) lireCourbe(sv, e.clientX); });
c.addEventListener('pointerdown', e => { const sv = e.target.closest && e.target.closest('#an-cv svg'); if (sv) lireCourbe(sv, e.clientX); });
document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'f-cfg') testerEtEnregistrer();
  else if (e.target.id === 'f-ac') connecterCompte();
  else if (e.target.id === 'f-adm') validerAdmin(e.target);
});
// D96 : section « Serveur » d'un téléphone sur GitHub : la liste des profils n'est lue qu'à l'ouverture
document.addEventListener('toggle', e => {
  if (e.target.id === 'd-admin') E.ac.adminOuvert = e.target.open;
  if (e.target.id === 'd-serveur' && e.target.open && !E.ac.profils && !E.ac.charge) { E.ac.erreur = ''; chargerProfils(); }
}, true);
document.addEventListener('input', e => { const t = e.target.closest('[data-mu]'); if (t) saisieMuscu(t, false); });
document.addEventListener('input', e => { const t = e.target.closest('[data-al]'); if (t) saisieAlim(t); });
document.addEventListener('input', e => {  // repas dictés : texte tapé sans micro, quantités et kcal des lignes
  const d = E.al.dict; if (!d) return;
  const t = e.target.closest('[data-dt],[data-dtq],[data-dtk]'); if (!t) return;
  if (t.dataset.dtq || t.dataset.dtk) return saisieDictee(t);
  d.ecrit = t.value; sauverDictee();
  const b = c.querySelector('[data-act="al-dt-ecrit"]'); if (b) b.disabled = !d.ecrit.trim();
});
// filtre exercice de l'historique muscu : seule la liste est reconstruite, le clavier reste ouvert
document.addEventListener('input', e => {
  const t = e.target.closest('[data-muq]'), box = $('mu-histo'); if (!t || !box) return;
  Object.assign(E.mu.filtre, { q: t.value, n: 0 });
  const recents = new Set(E.historique.filter(h => h.type === 'strength_session' && ET.etatHistorique(h) === 'applique').map(h => h.payload && h.payload.uid));
  box.innerHTML = MU.listeHistorique(E.snap, MU.seancesPC(E.snap, E.mu.brouillons, E.actions), E.mu.filtre, { recents, auj: aujourdhui() });
});
document.addEventListener('change', e => { const t = e.target.closest('[data-al]'); if (t && t.tagName === 'SELECT') saisieAlim(t); });
// retour sur l'appli : saisie gardée sans re-rendu (le clavier reste ouvert)
const majRetour = e => {
  const t = e.target.closest('[data-rt]'); if (!t) return;
  E.retourSaisie[t.dataset.rt] = t.value;
  const b = $('vue').querySelector('[data-act="rt-env"]'); if (b) b.disabled = !E.retourSaisie.text.trim();
};
document.addEventListener('input', majRetour);
// D97 : champ du coach : saisie gardée sans re-rendu, bouton Envoyer actif dès qu'il y a du texte, hauteur ajustée
document.addEventListener('input', e => {
  if (e.target.id !== 'co-txt') return;
  E.co.texte = e.target.value; ajusterChamp(e.target);
  const b = document.querySelector('[data-act="co-envoyer"]'); if (b) b.disabled = !E.co.texte.trim() || E.co.envoi;
});
document.addEventListener('change', majRetour);
document.addEventListener('change', e => { const t = e.target.closest('[data-mu]'); if (t) saisieMuscu(t, true); });
document.addEventListener('input', e => {
  const t = e.target.closest('[data-in]'); if (!t) return;
  const r = seanceCourante() ? E.saisie : E.saisieJour; if (!r) return;
  r[t.dataset.in] = t.value;
  if (t.dataset.in === 'int') { const b = $('int-v'); if (b) b.textContent = t.value; }
  const ok = c.querySelector('[data-act="res-ok"]');
  if (ok) ok.disabled = !(r.rpe || r.legs || r.breath || r.douleur === 'oui' || (r.com || '').trim());
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[role="button"][tabindex]')) { e.preventDefault(); e.target.click(); return; }
  if (e.key === 'Escape' && feuilleOuverte) { fermerFeuille(); return; }
  if (e.key === 'Escape' && ouverte && !drag) { fermer(); return; }
  if (e.key === 'Escape' && E.ecranPlein && E.cfg && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) { fermerEcranPlein(); return; }
  if (ouverte && !feuilleOuverte && !/INPUT|TEXTAREA/.test(e.target.tagName)) {
    if (e.key === 'ArrowLeft' && E.cur >= 0) montrer(E.cur - 1);
    if (e.key === 'ArrowRight' && E.cur >= 0) montrer(E.cur + 1);
  }
});

// ---------- glisser-déposer (D90) : souris au-delà de 6 px ; tactile : appui long de 400 ms sans bouger, puis glisser ----------
// La séance se soulève (ombre, léger agrandissement, vibration), les jours où elle peut aller se surlignent. Lâcher sur
// un jour vide : déplacement ; sur un jour qui porte une séance déplaçable : interversion ; ailleurs : rien.
// Un appui court ouvre toujours la fiche, et la fiche garde « Déplacer » / « Intervertir » (clavier, lecteur d'écran).
// Si le navigateur reprend la main (pointercancel, fréquent dans la WebView Android après un appui long), le glisser
// continue avec les événements tactiles.
const APPUI_LONG_MS = 400, TOLERANCE_APPUI = 10;
let drag = null, renduDiffere = false;
const carte = t => t && t.closest ? t.closest('#vue [data-i]') : null;
function cibleSous(x, y) {
  const el = document.elementFromPoint(x, y); if (!el) return null;
  const k = el.closest('#vue [data-i]'); if (k && k !== drag.el) return k;
  return el.closest('#vue [data-day]');
}
function opPour(t) {
  const M = E.M, s = M && M.S.find(x => x.id === drag.id); if (!s || !t) return null;
  if (t.dataset.i !== undefined) {
    const b = M.S[+t.dataset.i]; if (!b || b.id === s.id) return null;
    const j = t.closest('[data-day]');
    return j ? opDepot(M, s, j.dataset.day, b) : opInterversion(M, s, b);  // Aujourd'hui : pas de jour, la séance visée
  }
  return t.dataset.day ? opDepot(M, s, t.dataset.day) : null;
}
function bulle(op) {
  if (op.type === 'swap_sessions') { const b = E.M.S.find(x => x.id === op.payload.b_id); return 'Intervertir avec ' + (b.sp === 'r' ? b.t : b.lab); }
  return 'Déplacer au ' + jlong(op.payload.to_date);
}
function nettoyer() {
  if (drag.ph) { drag.ph.remove(); drag.ph = null; }
  if (drag.ov) { drag.ov.remove(); drag.ov = null; }
  if (drag.t) drag.t.classList.remove('cible');
  drag.t = null; drag.op = null;
}
function viser(t) {
  if (t === drag.t) return; nettoyer(); drag.t = t;
  if (!t) { drag.b.textContent = ''; return; }
  const op = opPour(t); if (!op) { drag.b.textContent = ''; drag.t = null; return; }
  drag.op = op;
  // la cible visible : la séance échangée (interversion) ou le jour (déplacement)
  const vis = op.type === 'swap_sessions' ? (t.dataset.i !== undefined && E.M.S[+t.dataset.i].id === op.payload.b_id ? t : document.querySelector(`#vue [data-i="${E.M.S.findIndex(x => x.id === op.payload.b_id)}"]`)) : (t.closest('[data-day]') || t);
  drag.t = vis || t; drag.t.classList.add('cible');
  if (op.type === 'swap_sessions' && vis) {
    const o = vis.cloneNode(true), r = drag.r; o.classList.remove('cible'); o.classList.add('apercu');
    Object.assign(o.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); document.body.appendChild(o); drag.ov = o;
  } else if (op.type === 'move_session') {
    const ph = document.createElement('div'); ph.className = 'fcase'; ph.style.height = Math.min(drag.r.height, 60) + 'px';
    const box = drag.t.querySelector(':scope > div:last-child') || drag.t; box.appendChild(ph); drag.ph = ph;
  }
  drag.b.textContent = bulle(op);
}
// Bords de la zone qui défile : sous l'en-tête, au-dessus de la barre d'onglets.
function bords() {
  const h = $('haut').getBoundingClientRect().bottom, sel = $('sel');
  return { haut: h, bas: sel && !sel.hidden ? sel.getBoundingClientRect().top : innerHeight };
}
function deplacerA(x, y) {
  const d = drag; d.px = x; d.py = y;
  d.g.style.left = (x - d.dx) + 'px'; d.g.style.top = (y - d.dy) + 'px';
  const bx = Math.min(x + 14, innerWidth - 20); d.b.style.left = Math.max(8, Math.min(bx, innerWidth - d.b.offsetWidth - 8)) + 'px'; d.b.style.top = Math.max(8, y - d.dy - 34) + 'px';
  viser(cibleSous(x, y));
}
// Défilement automatique près des bords, plus rapide au plus près ; la cible est revue à chaque pas.
function defilerAuto() {
  if (!drag || !drag.on) return;
  const { haut, bas } = bords(), y = drag.py, zone = 56;
  const v = y < haut + zone ? -Math.ceil((haut + zone - y) / 4) : y > bas - zone ? Math.ceil((y - (bas - zone)) / 4) : 0;
  if (v) { scrollBy(0, Math.max(-18, Math.min(18, v))); viser(cibleSous(drag.px, drag.py)); }
  drag.raf = requestAnimationFrame(defilerAuto);
}
function commencer() {
  const d = drag, r = d.el.getBoundingClientRect(); d.on = true; d.r = r; d.dx = d.x - r.left; d.dy = d.y - r.top;
  d.g = d.el.cloneNode(true); d.g.classList.add('fant2'); d.g.removeAttribute('id'); Object.assign(d.g.style, { width: r.width + 'px', height: r.height + 'px' }); document.body.appendChild(d.g);
  d.b = document.createElement('div'); d.b.className = 'bulle'; document.body.appendChild(d.b);
  d.el.classList.add('orig'); document.body.classList.add('glisse');
  const s = E.M.S.find(x => x.id === d.id);
  d.jours = [...document.querySelectorAll('#vue [data-day]')].filter(j => opDepot(E.M, s, j.dataset.day));
  d.jours.forEach(j => j.classList.add('depot-ok'));
  if (navigator.vibrate) try { navigator.vibrate(15); } catch (e) { /* rien */ }
  d.raf = requestAnimationFrame(defilerAuto);
}
function finir() {
  if (!drag) return; clearTimeout(drag.tm);
  if (drag.on) {
    cancelAnimationFrame(drag.raf); nettoyer(); drag.g.remove(); drag.b.remove(); drag.el.classList.remove('orig'); document.body.classList.remove('glisse');
    drag.jours.forEach(j => j.classList.remove('depot-ok'));
  }
  drag = null;
  if (renduDiffere) { renduDiffere = false; rendre(); }
}
function lacher() {
  if (!drag) return; const on = drag.on, op = drag.op; finir();
  if (!on) return; stopClic = true; setTimeout(() => { stopClic = false; }, 80);
  if (op) { E.cur = -1; deplacerOuApercu(op); }
}
document.addEventListener('pointerdown', e => {
  if (e.button !== 0 || drag || ouverte) return;
  const el = carte(e.target); if (!el || !E.M) return;
  const s = E.M.S[+el.dataset.i]; if (!deplacable(E.M, s)) return;
  drag = { id: s.id, el, x: e.clientX, y: e.clientY, px: e.clientX, py: e.clientY, on: false, touch: e.pointerType !== 'mouse', tactile: false };
  if (drag.touch) drag.tm = setTimeout(() => { if (drag && !drag.on) { commencer(); deplacerA(drag.px, drag.py); } }, APPUI_LONG_MS);
});
document.addEventListener('pointermove', e => {
  if (!drag || drag.tactile) return;
  if (!drag.on) {
    const m = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
    if (drag.touch) { if (m > TOLERANCE_APPUI) finir(); return; }  // le doigt bouge avant l'appui long : on défile
    if (m < 6) return; commencer();
  }
  deplacerA(e.clientX, e.clientY);
});
document.addEventListener('pointerup', () => { if (drag && !drag.tactile) lacher(); });
document.addEventListener('pointercancel', () => {
  if (!drag) return;
  if (drag.on && drag.touch) { drag.tactile = true; return; }  // le glisser continue au toucher
  finir();
});
// Le défilement de la page est bloqué pendant le glisser ; les événements tactiles prennent le relais au besoin.
document.addEventListener('touchmove', e => {
  if (!drag || !drag.on) return;
  if (e.cancelable) e.preventDefault();
  if (drag.tactile && e.touches[0]) deplacerA(e.touches[0].clientX, e.touches[0].clientY);
}, { passive: false });
document.addEventListener('touchend', () => { if (drag && drag.tactile) lacher(); });
document.addEventListener('touchcancel', () => { if (drag && drag.tactile) finir(); });
document.addEventListener('keydown', e => { if (drag && drag.on && e.key === 'Escape') { e.stopPropagation(); finir(); } }, true);
// appui long sur une séance : pas de menu contextuel ni de sélection du navigateur
document.addEventListener('contextmenu', e => { if (drag || carte(e.target)) e.preventDefault(); });

// Relecture automatique (D90) : tant qu'un accusé est attendu, l'instantané est relu toutes les 20 s (requête
// conditionnelle : une réponse 304 ne coûte rien), au premier plan et en ligne ; abandon après 30 min sans changement.
// Indépendant du transport : seul E.gh.lireInstantane est appelé, via la synchro discrète.
function relectureAuto() {
  if (!E.cfg) return;
  const cle = E.etag + '|' + E.actions.map(a => a.id + a.etat).join(',');
  if (cle !== E.relecture.cle) E.relecture = { cle, depuis: Date.now() };
  if (ET.relireMaintenant({ actions: E.actions, visible: document.visibilityState === 'visible', enLigne: navigator.onLine && !E.horsLigneForce, occupe: SYNC.occupe, depuisChangement: E.relecture.depuis })) synchroniser('relecture');
}

// ---------- démarrage ----------
// Reprise de l'appli (retour au premier plan, déverrouillage, appli Android rouverte) : ce qui attend part tout de
// suite, et les données sont relues si elles ont plus d'une minute.
function reprise() {
  if (!E.cfg) return;
  const vieux = !E.derniere || Date.now() - new Date(E.derniere) > 60e3;
  if (vieux || E.actions.some(a => a.etat === 'a_envoyer')) synchroniser();
}
async function demarrer() {
  const vueValide = v => (VUES.some(x => x[0] === v) ? v : ANCIENNES[v] || null);
  try { E.vue = vueValide(localStorage.getItem('coach-vue')) || E.vue; } catch (e) { /* stockage indisponible : vue par défaut */ }
  if (Q.get('vue')) E.vue = vueValide(Q.get('vue')) || E.vue;
  if ('serviceWorker' in navigator) {
    // échec sans conséquence pour l'usage en ligne ; noté au journal pour le diagnostic du hors ligne
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('service worker non enregistré', e));
  }
  if (DEMO) {
    document.title = APERCU ? 'Coach · aperçu local' : 'Coach · démo';
    if (Q.get('reglages') !== '1') await store.ecrire('cfg', { owner: 'demo', repo: 'coach-donnees', token: 'demo', phrase: 'demo' });
  }
  E.cfg = await store.lire('cfg') || null;
  E.actions = (await store.lire('actions') || []).map(({ depot, ...a }) => a);  // dépôt interrompu : à refaire
  E.historique = await store.lire('historique') || [];
  // anciens bandeaux de conflit (avant l'écran « Envois ») : repris comme refus dans l'historique
  const anciens = await store.lire('conflits');
  if (anciens && anciens.length) {
    for (const k of anciens) E.historique = ET.ajouterHistorique(E.historique, { id: k.id, type: '', lib: k.lib, payload: null, resultat: 'refuse', message: k.message, at: null });
    await sauverHistorique(); await store.ecrire('conflits', []);
  }
  E.debriefs = await store.lire('debriefs') || [];
  E.ressentis = await store.lire('ressentis') || {};
  E.retours = await store.lire('retours') || [];
  E.derniere = await store.lire('derniere') || null;
  const mu = await store.lire('muscu');
  if (mu) { E.mu.brouillons = mu.brouillons || []; E.mu.perso = mu.perso || {}; }
  E.al.dict = await store.lire('dictee') || null;
  E.yzAl = await store.lire('yz_aliments') || [];
  await preparerYazio();
  await chargerCleIA();
  E.snap = await store.lire('snap') || null;
  E.etag = await store.lire('etag') || null;
  if (E.cfg && E.cfg.serveur && E.cfg.session && !DEMO) { E.cfg = null; await store.ecrire('cfg', null); await garderJeton(null); }
  if (E.cfg && E.cfg.serveur) jetonServeur = await lireJeton();
  if (E.cfg) E.gh = client(E.cfg);
  if (E.snap) traiterAcks();
  if (E.cfg && !DEMO) PF.demanderPersistance();
  const manque = PF.manques();
  if (manque.length) { E.msg = 'Ce navigateur ne permet pas tout : ' + manque.join(', '); E.msgErr = true; }
  modele(); rendre(true);
  if (E.cfg) synchroniser();
  addEventListener('online', () => synchroniser());
  // Saisies gardées hors ligne : nouvel essai toutes les minutes tant que l'appli est affichée (l'événement
  // « online » n'arrive pas toujours dans une PWA installée).
  setInterval(() => {
    if (document.visibilityState === 'visible' && E.cfg && E.actions.some(a => a.etat === 'a_envoyer')) synchroniser();
  }, 60e3);
  setInterval(relectureAuto, ET.RELECTURE_MS);
  // clé de chiffrement des envois dérivée d'avance (une fois par lancement) : la première saisie part sans attendre
  if (E.cfg && !E.cfg.serveur) setTimeout(() => sel().then(s => C.chiffrer('', E.cfg.phrase, s)).catch(() => {}), 3000);
  document.addEventListener('visibilitychange', () => {
    if (!E.cfg) return;
    // passage en arrière-plan (MOB-05, en partie) : on tente d'envoyer ce qui attend avant que le téléphone se verrouille
    if (document.visibilityState === 'hidden') {
      // D97 : le micro du coach ne reste jamais ouvert appli quittée ; rien n'est envoyé
      if (recCoach) { annulerMicroCoach(); E.co.erreur = 'Enregistrement arrêté (appli quittée) : rien n’a été envoyé.'; }
      if (E.actions.some(a => a.etat === 'a_envoyer')) synchroniser(); return;
    }
    reprise();
  });
  addEventListener('pageshow', e => { if (e.persisted) reprise(); });
  // appli Android : événement « resume » relayé par la couche native (coach-natif.js)
  addEventListener('coach-reprise', reprise);
  // mises à jour de l'appli Android (sans effet dans la PWA) : jamais pendant une saisie non envoyée
  if (!DEMO) MAJ.demarrer({
    etatSaisie: () => ({ actions: E.actions, brouillons: E.mu.brouillons, formulaire: feuilleOuverte || ouverte, retour: !!E.retourSaisie.text.trim() }),
    envoyer: () => synchroniser(true),
    voirEnvois: () => { if (E.ecranPlein !== 'envois') ouvrirEcranPlein('envois'); },
    voirReglages: () => { if (E.ecranPlein !== 'reglages') ouvrirEcranPlein('reglages'); },
    feuille: ouvrirFeuille, fermerFeuille,
    rafraichirReglages: () => { if (E.ecranPlein === 'reglages') rendre(); },
  });
}
// Accès de test (démo seulement) : simuler la perte de réseau.
if (DEMO) globalThis.coachDemo = { horsLigne(v) { E.horsLigneForce = !!v; entete(); }, etat: () => E, action: (t, p) => ajouterAction(t, p), synchroniser: () => synchroniser(true), relecture: relectureAuto };
demarrer();
