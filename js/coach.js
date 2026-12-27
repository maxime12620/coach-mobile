// Coach IA (Groq, D97) : discussion écrite ou dictée avec le coach, propositions à accepter, mémoire visible.
// Le serveur fait tout (contexte, appel à Groq, contrôle des propositions, écritures après « Accepter ») :
// backend/src/coach/services/coach_ia.py. Ici, seulement l'état de l'écran et le HTML. Sans DOM : testé sous Node
// (tests/coach.test.mjs).
import { esc, jl } from './plan.js';

export const MICRO = '<svg viewBox="0 0 24 24" aria-hidden="true" class="dt-ico"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';
const ENVOI = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5z"/></svg>';
export const INDICE_AUDIO = 'Discussion en français avec un coach sportif : séance, entraînement, match, ressenti sur 10, handball, course, muscu.';
export const EXEMPLES = ['Gros entraînement de hand hier soir, 1 h 30, 8 sur 10. Adapte ma semaine.',
  'J’ai entraînement de club le mardi et le jeudi soir : construis-moi un plan autour.',
  'Je suis fatigué cette semaine, qu’est-ce que tu me conseilles ?'];
const MEMO = { blessure: 'Blessure', disponibilite: 'Disponibilités', niveau: 'Niveau', objectif: 'Objectif', sante: 'Santé', autre: 'À retenir' };

export const etatInitial = () => ({ etat: null, charge: false, erreurEtat: '', envoi: false, attente: '', erreur: '', texte: '', ecoute: false, temps: '', decision: {}, memEdit: null, memAjout: false });

/** Messages affichés : un message resté en erreur disparaît dès qu'un message plus récent existe (renvoyé ensuite). */
export function messagesVisibles(messages) {
  const L = Array.isArray(messages) ? messages : [];
  return L.filter((m, i) => m.status !== 'error' || i === L.length - 1);
}

/** Ajoute la réponse d'un envoi à l'état (messages et propositions), sans doublon. */
export function fusionner(etat, rep) {
  const e = etat || { messages: [], propositions: [], memoire: [] };
  const ids = new Set((e.messages || []).map(m => m.id));
  const msgs = [...(e.messages || []), ...((rep && rep.messages) || []).filter(m => !ids.has(m.id))];
  const pids = new Set(((rep && rep.propositions) || []).map(p => p.id));
  const props = [...(e.propositions || []).filter(p => !pids.has(p.id)), ...((rep && rep.propositions) || [])];
  return { ...e, messages: msgs, propositions: props, quota: (rep && rep.quota) || e.quota };
}

export function remplacerProposition(etat, p) {
  if (!etat || !p) return etat;
  return { ...etat, propositions: (etat.propositions || []).map(x => (x.id === p.id ? p : x)) };
}

const min = v => (v == null ? '' : `${Math.round(v)} min`);
const STATUT = { accepted: ['Acceptée', 'ok'], refused: ['Refusée', 'non'], expired: ['Plus valable', 'non'] };

function detailRealisee(x) {
  const lignes = [
    ['Charge de la séance', x.charge != null ? `${x.charge} (durée × ressenti)` : ''],
    ['Charge des 7 derniers jours', x.charge_7j_avant != null ? `${x.charge_7j_avant} → ${x.charge_7j_apres}` : ''],
    ['Moyenne des 4 semaines précédentes', x.moyenne_hebdo_4sem != null ? String(x.moyenne_hebdo_4sem) : ''],
    ['Heure', x.heure || ''],
    ['Contenu', x.contenu || ''],
    ['Parties du corps', (x.parties_du_corps || []).join(', ')],
    ['Compte pour', x.planned_title ? `la séance prévue « ${x.planned_title} »` : ''],
  ].filter(l => l[1]);
  return `<dl class="co-dl">${lignes.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
}
const ACTION = { ajout: '+', modification: '↻', retrait: '−' };
function detailPlan(x) {
  return (x.nouveau_plan ? '<p class="m">Accepter crée ton plan avec ces séances.</p>' : '') +
    `<ul class="co-lignes">${(x.lignes || []).map(l => `<li><span class="co-sig" aria-hidden="true">${ACTION[l.action] || '•'}</span><span><b>${esc(jl(l.date))} · ${esc(l.titre)}</b>` +
      `${l.duree_min ? ` · ${min(l.duree_min)}` : ''}${l.action === 'retrait' ? ' · retirée' : ''}${l.detail ? `<small>${esc(l.detail)}</small>` : ''}</span></li>`).join('')}</ul>` +
    (x.repris ? '<p class="m">Reprend aussi une proposition du plan restée en attente.</p>' : '');
}

/** Carte d'une proposition : résumé et avertissements, boutons en haut, détail replié. Décidée : son résultat. */
export function carte(p, enCours) {
  const x = p.payload || {};
  const titre = p.kind === 'memoire' ? 'Retenir' : p.kind === 'plan' ? (x.nouveau_plan ? 'Nouveau plan' : 'Changement du plan') : 'Séance faite à ajouter';
  const w = (p.warnings || []).map(t => `<li>${esc(t)}</li>`).join('');
  const resume = p.kind === 'memoire' ? (x.text || p.summary) : p.summary;
  let h = `<article class="co-prop${p.status !== 'pending' ? ' decidee' : ''}" data-cp="${p.id}"><div class="co-prop-t"><span class="m">${esc(titre)}</span><b>${esc(resume)}</b></div>`;
  if (w) h += `<ul class="co-w" role="note">${w}</ul>`;
  if (p.status === 'pending') {
    const occ = !!enCours;
    h += `<div class="co-boutons"><button type="button" class="btn btn-principal" data-act="co-ok" data-p="${p.id}"${occ ? ' disabled' : ''}>${enCours === 'accept' ? 'Enregistrement…' : 'Accepter'}</button>` +
      `<button type="button" class="btn btn-secondaire" data-act="co-non" data-p="${p.id}"${occ ? ' disabled' : ''}>${enCours === 'refuse' ? 'Refus…' : 'Refuser'}</button></div>`;
  } else {
    const [lib, ton] = STATUT[p.status] || [p.status, 'non'];
    h += `<p class="co-res co-res-${ton}"><b>${esc(lib)}</b>${p.result ? ' · ' + esc(p.result) : ''}</p>`;
  }
  if (p.kind !== 'memoire') h += `<details class="co-detail"><summary>Voir le détail</summary>${p.kind === 'plan' ? detailPlan(x) : detailRealisee(x)}</details>`;
  return h + '</article>';
}

function bulle(m, props, decision) {
  const moi = m.role === 'user';
  let h = `<div class="co-msg ${moi ? 'moi' : 'coach'}${m.status === 'error' ? ' erreur' : ''}"><div class="co-bulle">${esc(m.content).replace(/\n/g, '<br>')}</div>`;
  if (moi && m.oral) h += '<small class="co-meta">dicté</small>';
  if (moi && m.status === 'error') h += `<small class="co-meta co-ko">Non envoyé · <button type="button" class="btn-lien" data-act="co-renvoyer" data-m="${m.id}">Renvoyer</button></small>`;
  h += '</div>';
  for (const p of props) h += carte(p, decision[p.id]);
  return h;
}

/** Fil de la discussion (re-rendu seul quand une réponse arrive, la saisie reste en place). */
export function fil(st) {
  const e = st.etat;
  if (st.charge && !e) return '<p class="vide" role="status">Chargement de la discussion…</p>';
  if (st.erreurEtat && !e) return `<div class="vide"><p class="texte-danger">${esc(st.erreurEtat)}</p><button type="button" class="btn btn-secondaire" data-act="co-relire">Réessayer</button></div>`;
  if (!e) return '';
  if (e.disponible === false) return '<div class="vide"><p>Le coach n’est pas disponible : le serveur n’a pas de clé Groq.</p></div>';
  const msgs = messagesVisibles(e.messages);
  const par = new Map();
  for (const p of e.propositions || []) { if (!par.has(p.message_id)) par.set(p.message_id, []); par.get(p.message_id).push(p); }
  let h = '';
  if (!msgs.length) {
    h += '<div class="co-accueil"><p>Raconte ta séance, demande un programme ou une adaptation, à l’écrit ou au micro. Rien n’est enregistré sans ton accord.</p><ul>' +
      EXEMPLES.map(x => `<li><button type="button" class="co-ex" data-act="co-exemple">${esc(x)}</button></li>`).join('') + '</ul></div>';
  }
  for (const m of msgs) h += bulle(m, m.role === 'assistant' ? (par.get(m.id) || []) : [], st.decision || {});
  if (st.attente) h += `<div class="co-msg coach"><div class="co-bulle co-attente" role="status"><i></i><i></i><i></i> ${esc(st.attente)}</div></div>`;
  const der = msgs[msgs.length - 1];
  if (der && der.role === 'assistant' && !st.attente) h += `<p class="sr-only" role="status">Réponse du coach : ${esc(der.content.slice(0, 200))}</p>`;
  return h;
}

/** Zone de saisie : champ, micro (si l'enregistrement est possible), envoi. Erreur et quota juste au-dessus. */
export function saisie(st, { micro }) {
  const e = st.etat || {}, q = e.quota;
  const reste = q ? q.limite - q.utilises : null;
  const occ = st.envoi || st.ecoute || !!st.attente;
  let h = '<div class="co-saisie" id="co-saisie">';
  if (st.erreur) h += `<p class="co-erreur" role="alert">${esc(st.erreur)}</p>`;
  else if (reste != null && reste <= 5) h += `<p class="co-quota m" role="status">${reste > 0 ? `Encore ${reste} message${reste > 1 ? 's' : ''} aujourd’hui` : 'Plus de message possible aujourd’hui'}</p>`;
  if (st.ecoute) {
    h += `<div class="co-ligne"><p class="co-ecoute" role="status"><i></i>Je t’écoute… ${esc(st.temps || '')}</p>` +
      `<button type="button" class="dt-mic on" data-act="co-micro" aria-pressed="true" aria-label="Arrêter et envoyer">${MICRO}</button>` +
      '<button type="button" class="dt-stop" data-act="co-micro-annuler" aria-label="Annuler l’enregistrement">×</button></div>';
  } else {
    h += `<div class="co-ligne"><textarea id="co-txt" rows="1" maxlength="2000" placeholder="Écris au coach…" aria-label="Message au coach"${occ ? ' disabled' : ''}>${esc(st.texte)}</textarea>` +
      (micro ? `<button type="button" class="dt-mic" data-act="co-micro" aria-label="Dicter au coach"${occ ? ' disabled' : ''}>${MICRO}</button>` : '') +
      `<button type="button" class="co-env" data-act="co-envoyer" aria-label="Envoyer"${occ || !st.texte.trim() ? ' disabled' : ''}>${ENVOI}</button></div>`;
  }
  return h + '</div>';
}

/** Écran complet. */
export function vue(st, opts) {
  const e = st.etat, n = e && e.memoire ? e.memoire.length : 0;
  return '<section class="co" aria-label="Coach"><div class="co-barre">' +
    `<button type="button" class="btn btn-discret" data-act="co-memoire" aria-haspopup="dialog">Ce que le coach retient${n ? ` (${n})` : ''}</button></div>` +
    `<div class="co-fil" id="co-fil">${fil(st)}</div>${saisie(st, opts)}</section>`;
}

/** Feuille « Ce que le coach retient » : liste, corriger, effacer, ajouter ; effacer la discussion. */
export function feuilleMemoire(st) {
  const L = (st.etat && st.etat.memoire) || [];
  let h = '<p class="m">Le coach tient compte de ces informations à chaque message. Il ne retient rien sans ton accord.</p>';
  if (!L.length) h += '<p class="vide">Rien pour l’instant.</p>';
  h += '<ul class="co-mem">' + L.map(m => {
    if (st.memEdit === m.id) {
      return `<li><label class="m" for="co-mem-txt">${esc(MEMO[m.kind] || m.kind_label || 'À retenir')}</label><textarea id="co-mem-txt" rows="2" maxlength="300">${esc(m.text)}</textarea>` +
        `<div class="co-boutons"><button type="button" class="btn btn-principal" data-act="co-mem-ok" data-id="${m.id}">Enregistrer</button><button type="button" class="btn btn-secondaire" data-act="co-mem-annuler">Annuler</button></div></li>`;
    }
    return `<li><span><small class="m">${esc(MEMO[m.kind] || m.kind_label || 'À retenir')} · ${esc(jl(String(m.created_at).slice(0, 10)))}</small>${esc(m.text)}</span>` +
      `<span class="co-mem-act"><button type="button" class="btn btn-discret" data-act="co-mem-edit" data-id="${m.id}">Corriger</button>` +
      `<button type="button" class="btn btn-discret danger" data-act="co-mem-effacer" data-id="${m.id}">Effacer</button></span></li>`;
  }).join('') + '</ul>';
  if (st.memAjout) {
    h += '<div class="co-mem-ajout"><label class="m" for="co-mem-kind">Type</label><select id="co-mem-kind">' +
      Object.entries(MEMO).map(([k, v]) => `<option value="${k}"${k === 'autre' ? ' selected' : ''}>${esc(v)}</option>`).join('') + '</select>' +
      '<label class="m" for="co-mem-new">À retenir</label><textarea id="co-mem-new" rows="2" maxlength="300" placeholder="Ex. : entorse de la cheville droite en mars 2024"></textarea>' +
      '<div class="co-boutons"><button type="button" class="btn btn-principal" data-act="co-mem-ajouter-ok">Ajouter</button><button type="button" class="btn btn-secondaire" data-act="co-mem-annuler">Annuler</button></div></div>';
  } else h += '<button type="button" class="btn btn-secondaire" data-act="co-mem-ajouter">Ajouter une information</button>';
  h += '<hr><button type="button" class="btn btn-discret danger" data-act="co-effacer">Effacer la discussion</button>' +
    '<p class="m">Efface les messages. Ce que le coach retient et les séances acceptées restent.</p>';
  return h;
}

/** Message d'erreur d'un appel au serveur (phrase déjà rédigée par le serveur quand il y en a une). */
export function messageErreur(e) {
  if (!e) return 'Le coach ne répond pas pour l’instant. Réessaie dans un moment.';
  if (e.code === 0) return e.message || 'Serveur injoignable.';
  return e.message || 'Le coach ne répond pas pour l’instant. Réessaie dans un moment.';
}
