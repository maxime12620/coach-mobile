// Propositions de modification du plan faites par le coach (D83) : encart d'Aujourd'hui et fenêtre de décision.
// Le PC envoie des lignes déjà lisibles (instantané `proposals`) ; ici, seulement le tri et le HTML. Sans DOM :
// testé sous Node (tests/propositions.test.mjs).
import { esc, jl } from './plan.js';

const SIGNE = { add: '+', remove: '−', change: '↻', phase: '◆', week: '◆' };
const MOT = { add: 'Ajout', remove: 'Retrait', change: 'Modification', phase: 'Phase', week: 'Semaine' };

/** Décision en file pour cette proposition (n'importe quel état d'envoi), sinon undefined. */
export const decisionEnFile = (actions, id) => (actions || []).find(a => a.type === 'proposal_decision' && a.payload && a.payload.proposal_id === id);

/** Propositions à montrer : celles de l'instantané, sans celles déjà décidées sur ce téléphone (masquées tout de suite). */
export function visibles(snap, actions) {
  const L = (snap && Array.isArray(snap.proposals)) ? snap.proposals : [];
  return L.filter(p => p && p.id != null && !decisionEnFile(actions, p.id));
}

/** Action à mettre en file. `titre` sert au libellé de l'historique (informatif, ignoré par le PC). */
export const actionDecision = (p, decision) => ({ proposal_id: p.id, decision, title: String(p.title || '').slice(0, 80) });

export const libelleDecision = payload => {
  const p = payload || {};
  return (p.decision === 'accept' ? 'Proposition acceptée' : 'Proposition refusée') + (p.title ? ' · ' + p.title : '');
};

export const titreEncart = n => `${n} modification${n > 1 ? 's' : ''} du plan proposée${n > 1 ? 's' : ''}`;

/** Encart en tête d'Aujourd'hui ; chaîne vide s'il n'y a rien à décider. */
export function encart(L) {
  if (!L.length) return '';
  return `<section class="carte carte-action carte-propositions" aria-label="Propositions du coach"><div><span class="texte-doux">Le coach propose</span><b>${titreEncart(L.length)}</b></div>` +
    '<button type="button" class="btn btn-principal" data-act="prop-ouvrir">Voir</button></section>';
}

function ligne(l) {
  const k = SIGNE[l.kind] ? l.kind : 'week';
  const avant = l.kind === 'change' && l.before ? `<span class="prop-avant"><span class="m">Avant</span> ${esc(l.before)}</span>` : '';
  return `<li class="prop-l prop-${k}"><span class="prop-s" aria-hidden="true">${SIGNE[k]}</span><span class="prop-t"><span class="m">${MOT[k]}</span>${avant}` +
    `<span class="prop-apres">${l.kind === 'change' ? '<span class="m">Après</span> ' : ''}<b>${esc(l.text)}</b></span></span></li>`;
}

function dates(p) {
  if (!p.first_date) return '';
  return p.last_date && p.last_date !== p.first_date ? `Séances du ${jl(p.first_date)} au ${jl(p.last_date)}` : `Séance du ${jl(p.first_date)}`;
}

/** Résumé d'une ligne (calculé par le PC) ; repli si l'instantané n'en porte pas. */
const resume = p => p.summary || [dates(p), (p.warnings || []).length ? `${p.warnings.length} alerte${p.warnings.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');

/** Carte d'une proposition : titre, motif, résumé, boutons EN HAUT, puis détail replié (avertissements, avant → après). */
export function carte(p) {
  const w = (p.warnings || []).map(x => `<li class="prop-w prop-w-${x.level === 'attention' ? 'att' : 'info'}"><b>${x.level === 'attention' ? 'À regarder' : 'À noter'}</b> ${esc(x.text)}</li>`).join('');
  return `<article class="carte prop" data-prop="${esc(p.id)}"><h3>${esc(p.title)}</h3>` +
    (p.reason ? `<p class="prop-motif">${esc(p.reason)}</p>` : '') +
    `<p class="prop-resume"><b>${esc(resume(p))}</b></p>` +
    // D82 : le plan a pu bouger depuis ; acceptée, elle s'applique à ce qui vient, le reste est annoncé ici
    (p.ignored_text ? `<p class="alerte alerte-info" role="note">Si tu acceptes, ${esc(p.n_applicable)} changement${p.n_applicable > 1 ? 's' : ''} s’appliqu${p.n_applicable > 1 ? 'ent' : 'e'} ; laissé de côté : ${esc(p.ignored_text)}.</p>` : '') +
    `<div class="actions-col"><button type="button" class="btn btn-principal btn-large" data-act="prop-ok" data-p="${esc(p.id)}">Accepter</button>` +
    `<button type="button" class="btn btn-secondaire btn-large" data-act="prop-non" data-p="${esc(p.id)}">Refuser</button></div>` +
    `<details class="prop-detail"><summary>Voir le détail</summary>${w ? `<ul class="prop-ws">${w}</ul>` : ''}` +
    `<ul class="prop-ls">${(p.lines || []).map(ligne).join('')}${p.more > 0 ? `<li class="prop-plus m">et ${p.more} autre${p.more > 1 ? 's' : ''} sur le PC</li>` : ''}</ul></details></article>`;
}

/** Contenu de la fenêtre des propositions. */
export function fenetre(L) {
  return `<h3 id="fen-titre">${esc(titreEncart(L.length || 0))}</h3>` +
    (L.length ? L.map(carte).join('') : '<p class="m">Plus rien à décider.</p>');
}

/** Contenu de la feuille de confirmation d'un refus. */
export const confirmationRefus = p =>
  `<p>« ${esc(p.title)} » ne sera pas appliquée au plan. Le coach pourra en proposer une autre.</p>` +
  `<div class="actions-col"><button type="button" class="btn btn-danger btn-large" data-act="prop-non-ok" data-p="${esc(p.id)}">Refuser</button>` +
  '<button type="button" class="btn btn-secondaire btn-large" data-act="feuille-fermer">Annuler</button></div>';
