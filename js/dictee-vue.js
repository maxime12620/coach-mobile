// Fenêtre « Dicter un repas » (D87) : étape 1, le texte (micro ou clavier) ; étape 2, la liste à relire. Rien n'est
// enregistré avant « Enregistrer ». Fonctions pures, testées dans tests/dictee-vue.test.mjs ; les clics sont dans app.js.
// d : {date, meal, texte, partiel, ecoute, erreur, lignes: null | [ligne]} ; une ligne reprend les champs de la fenêtre
// de saisie d'alim.js (date, meal, food, unite, qte, rapide, nom, kcal, p, g, l) plus texte, doutes, candidats, eau, ml.
import { esc, addD } from './plan.js';
import { REPAS, REPAS_LIB, apercuSaisie, rapideValide, kc, litres, payloadSaisie, quantite, titreJour } from './alim.js';
import { analyser } from './dictee.js';
import { disponible } from './voix.js';

const MICRO = '<svg viewBox="0 0 24 24" aria-hidden="true" class="dt-ico"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';
export const boutonDicter = enCours => `<button type="button" class="btn btn-secondaire btn-large dt-ouvrir" data-act="al-dicter" aria-haspopup="dialog">${MICRO}${enCours ? 'Reprendre la dictée en cours' : 'Dicter un repas'}</button>`;

/** Texte → lignes de la fenêtre (quantités en texte, comme dans la saisie d'un aliment). */
export const lignesDe = (N, d, T = N.today) => analyser(d.texte, N.foods || [], { date: d.date, meal: d.meal, aujourdhui: T }, addD)
  .map(x => ({ ...x, qte: x.qte == null ? '' : String(x.qte).replace('.', ',') }));

export function ligneValide(N, x) {
  return x.eau ? x.ml > 0 && x.ml <= 15000 : x.rapide ? rapideValide(x) : !!apercuSaisie(N, x);
}
export const aCompleter = (N, L) => L.filter(x => !ligneValide(N, x)).length;

/** Saisies à enregistrer : [{type, payload}]. L'eau s'ajoute à celle du jour (l'action porte le total). */
export function saisies(N, L, uid) {
  const R = [], eau = new Map();
  for (const x of L) {
    if (!ligneValide(N, x)) continue;
    if (x.eau) eau.set(x.date, (eau.get(x.date) || 0) + x.ml);
    else R.push({ type: 'meal_item', payload: payloadSaisie(N, x, uid()) });
  }
  for (const [date, ml] of eau) { const d = N.days.find(y => y.date === date); R.push({ type: 'water', payload: { date, ml: Math.min(15000, ((d && d.water_ml) || 0) + ml) } }); }
  return R;
}

function etapeTexte(d, T) {
  const voix = disponible();
  return `<h3 id="fen-titre">Dicter un repas</h3><div class="m">${titreJour(d.date, T)}</div>` +
    `<p class="texte-doux">${voix ? 'Dis' : 'Écris'} tout en vrac, un repas ou la journée entière. Exemple : « ce midi 150 g de riz, deux œufs et un yaourt, ce soir des pâtes ».</p>` +
    (voix ? `<button type="button" class="btn btn-large dt-micro ${d.ecoute ? 'btn-danger on' : 'btn-principal'}" data-act="al-dt-micro" aria-pressed="${!!d.ecoute}">${MICRO}${d.ecoute ? 'Arrêter' : d.texte ? 'Continuer à parler' : 'Parler'}</button>` : '') +
    `<p class="dt-partiel" id="dt-partiel" role="status">${d.ecoute ? esc(d.partiel || 'Je t’écoute…') : ''}</p>` +
    (d.erreur ? `<p class="alerte" role="alert">${esc(d.erreur)}</p>` : '') +
    `<div class="fm"><label for="dt-txt">Texte${voix ? ' (modifiable)' : ', ou micro du clavier'}</label><textarea id="dt-txt" rows="5" maxlength="4000" data-dt="texte">${esc(d.texte || '')}</textarea></div>` +
    `<div class="act col"><button type="button" class="btn ${d.texte && !d.ecoute ? 'btn-principal' : 'btn-secondaire'} btn-large" data-act="al-dt-liste"${(d.texte || '').trim() ? '' : ' disabled'}>Préparer la liste</button></div>`;
}

function ligne(N, x, i) {
  const f = x.food != null ? (N.foods || []).find(y => y.id === x.food) : null, ap = x.eau ? null : apercuSaisie(N, x), ok = ligneValide(N, x);
  const nom = x.eau ? 'Eau' : x.rapide ? x.nom : f ? f.name : `« ${x.texte} »`;
  const q = x.eau ? litres(x.ml) : x.rapide ? 'saisie rapide' : ap ? quantite({ amount: ap.amount, unit: f.unit, serving_name: x.unite || null, serving_qty: x.unite ? parseFloat(String(x.qte).replace(',', '.')) : null }) : f ? 'quantité à indiquer' : 'à choisir dans ta liste ou à saisir';
  const k = x.eau ? '' : x.rapide ? kc(parseFloat(String(x.kcal).replace(',', '.'))) : ap ? kc(ap.kcal) : '';
  const dits = (x.doutes || []).slice();
  return `<li class="dt-l${ok ? '' : ' dt-ko'}"><button type="button" class="dt-ed" data-act="al-dt-ed" data-i="${i}"${x.eau ? ' disabled' : ' aria-haspopup="dialog"'}><span class="n">${esc(nom)}</span><span class="q">${esc(q)}</span><span class="k">${k}</span>` +
    (dits.length ? `<small class="dt-doute">${esc(dits.join(' · '))}</small>` : '') + `</button><button type="button" class="dt-x" data-act="al-dt-x" data-i="${i}" aria-label="Retirer ${esc(nom)} de la liste">×</button></li>`;
}

function etapeListe(N, d, T) {
  const L = d.lignes, n = L.length, ko = aCompleter(N, L);
  let h = '<h3 id="fen-titre">Vérifie la liste</h3>';
  if (!n) return h + '<p class="texte-doux">Aucun aliment reconnu dans ce texte.</p><div class="act col"><button type="button" class="btn btn-principal btn-large" data-act="al-dt-texte">Reprendre le texte</button></div>';
  h += '<div class="m">Touche une ligne pour la corriger. Rien n’est encore enregistré.</div>';
  const dates = [...new Set(L.map(x => x.date))].sort();
  for (const date of dates) for (const m of REPAS) {
    const G = L.map((x, i) => ({ x, i })).filter(({ x }) => x.date === date && x.meal === m); if (!G.length) continue;
    h += `<h4 class="dt-g">${REPAS_LIB[m]}${dates.length > 1 || date !== T ? ` · ${titreJour(date, T)}` : ''}</h4><ul class="dt-liste">${G.map(({ x, i }) => ligne(N, x, i)).join('')}</ul>`;
  }
  return h + `<div class="act col">${ko ? `<p class="dt-reste" role="status">${ko} ligne${ko > 1 ? 's' : ''} à compléter ou à retirer</p>` : ''}` +
    `<button type="button" class="btn btn-principal btn-large" data-act="al-dt-ok"${ko ? ' disabled' : ''}>Enregistrer ${n} aliment${n > 1 ? 's' : ''}</button>` +
    '<button type="button" class="btn btn-secondaire" data-act="al-dt-texte">‹ Reprendre le texte</button><button type="button" class="btn btn-discret" data-act="al-dt-jeter">Abandonner cette dictée</button></div>';
}
export const fenDictee = (N, d, T) => (d.lignes ? etapeListe(N, d, T) : etapeTexte(d, T));

/** Fenêtre de saisie ouverte sur une ligne : aliment connu, sinon recherche préremplie avec ce qui a été dit. */
export const saisieDeLigne = (x, i) => ({ ...x, revue: i, q: x.food == null && !x.rapide ? x.texte : '', nom: x.nom ?? x.texte });
/** Ligne corrigée : les doutes tombent, l'utilisateur vient de confirmer. */
export const ligneDeSaisie = st => { const { revue, q, cible, ...x } = st; return { ...x, doutes: [] }; };

// ---------- Yazio (Réglages et onglet Alimentation) ----------
/** y : {natif, connecte, perdu, email, file, erreur, occupe} */
export function sectionYazio(y, essai = {}) {
  let h = '<section class="reglages-bloc"><h2 class="titre-section">Yazio</h2>';
  if (!y.natif) return h + '<p class="texte-doux">Les repas saisis ici partent dans Yazio par le PC, à sa prochaine synchro. L’envoi direct demande l’appli Android.</p></section>';
  if (y.connecte) {
    const n = y.file.length;
    h += `<p class="texte-doux">Connecté${y.email ? ` avec ${esc(y.email)}` : ''}. Chaque repas saisi ici part aussitôt dans Yazio, même PC éteint.</p>` +
      (n ? `<p class="${y.erreur ? 'alerte' : 'texte-doux'}" role="status">${n} aliment${n > 1 ? 's' : ''} pas encore envoyé${n > 1 ? 's' : ''}${y.erreur ? ` : ${esc(y.erreur)}` : ''}</p><button type="button" class="btn btn-secondaire btn-large" data-act="yz-envoyer"${y.occupe ? ' disabled' : ''}>${y.occupe ? 'Envoi…' : 'Envoyer maintenant'}</button>` : '<p class="texte-doux" role="status">Tout est envoyé.</p>') +
      '<button type="button" class="btn btn-discret" data-act="yz-sortir">Déconnecter Yazio de ce téléphone</button>';
    return h + '</section>';
  }
  return h + `<p class="texte-doux">${y.perdu ? 'Yazio demande de se reconnecter.' : 'Connecte ton compte une seule fois : tes repas partiront dans Yazio depuis ce téléphone, même PC éteint.'} Ton mot de passe n’est pas gardé.</p>` +
    `<label class="champ" for="yz-mail"><span>E-mail Yazio</span><input type="email" id="yz-mail" value="${esc(essai.email || y.email || '')}" autocapitalize="off" autocomplete="off" spellcheck="false"></label>` +
    '<label class="champ" for="yz-mdp"><span>Mot de passe Yazio</span><input type="password" id="yz-mdp" autocomplete="off"></label>' +
    '<button type="button" class="btn btn-principal btn-large" data-act="yz-entrer">Connecter Yazio</button><p class="res" id="yz-res" role="status"></p></section>';
}
/** Ligne sous le titre de l'onglet : seulement s'il y a quelque chose à savoir. */
export function etatYazio(y) {
  if (!y.natif) return '';
  if (y.perdu) return '<p class="m al-att" role="status">Yazio s’est déconnecté. <button type="button" class="btn btn-discret btn-petit" data-act="yz-ouvrir">Se reconnecter</button></p>';
  const n = y.connecte ? y.file.length : 0;
  return n && y.erreur ? `<p class="m al-att" role="status">${n} aliment${n > 1 ? 's' : ''} pas encore dans Yazio : ${esc(y.erreur)}.</p>` : '';
}
