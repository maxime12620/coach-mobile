// Micro de la dictée (D87) : module natif de l'appli Android, sinon reconnaissance du navigateur si elle existe (PWA),
// sinon rien (le champ texte et le micro du clavier restent utilisables).

const natif = () => (typeof window !== 'undefined' && window.coachNatif && window.coachNatif.dictee) || null;
const web = () => globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition || null;
export const disponible = () => !!(natif() || web());

/** Ajoute un morceau dicté au texte : une pause du micro vaut une virgule (elle sépare deux aliments). */
export function ajouter(texte, morceau) {
  const a = String(texte || '').trimEnd(), b = String(morceau || '').trim();
  if (!b) return a;
  return !a ? b : /[.,;:!?]$/.test(a) ? `${a} ${b}` : `${a}, ${b}`;
}

/** Retire du texte le morceau provisoire gardé à l'arrêt, quand le texte définitif arrive ensuite (il le remplace). */
export function sansFin(texte, morceau) {
  const a = String(texte || ''), b = String(morceau || '').trim();
  return b && a.endsWith(b) ? a.slice(0, a.length - b.length).replace(/[,\s]+$/, '') : a;
}

const ERREURS = { 'not-allowed': 'Micro refusé : autorise-le pour cette page, ou écris ton repas.', 'service-not-allowed': 'Micro refusé : autorise-le pour cette page, ou écris ton repas.', network: 'La dictée a besoin d’Internet. Tu peux écrire ton repas en attendant.', 'audio-capture': 'Aucun micro trouvé. Écris ton repas.' };

/** Démarre l'écoute. `sur` : {final(texte), partiel(texte), etat(ecoute), erreur(message)}. Rend une fonction d'arrêt. */
let precedente = null;  // écoutes de la dictée précédente, encore branchées pour son dernier morceau
export async function demarrer(sur) {
  const n = natif();
  if (n) {
    if (precedente) precedente();  // relance rapide : sinon chaque morceau arriverait deux fois
    // texte reçu avant que cette écoute ait démarré : c'est la fin de la précédente, déjà gardée par l'appli
    let pret = false;
    const L = await Promise.all([n.surEvenement('final', e => { if (pret) sur.final(e.texte); }), n.surEvenement('partiel', e => { if (pret) sur.partiel(e.texte); }), n.surEvenement('erreur', e => sur.erreur(e.message)),
      n.surEvenement('etat', e => { sur.etat(e.ecoute); if (!e.ecoute) setTimeout(oublier, 3000); })]);  // le dernier morceau arrive juste après l'arrêt
    function oublier() { for (const l of L.splice(0)) if (l && l.remove) l.remove(); if (precedente === oublier) precedente = null; }
    precedente = oublier;
    try { await n.demarrer(); pret = true; } catch (e) { oublier(); sur.etat(false); sur.erreur(e.message || 'La dictée n’a pas pu démarrer.'); return () => {}; }
    return () => n.arreter();
  }
  const R = web(), r = new R();
  r.lang = 'fr-FR'; r.continuous = true; r.interimResults = true;
  let fini = false;
  r.onresult = ev => {
    let p = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) { const t = ev.results[i][0].transcript; if (ev.results[i].isFinal) sur.final(t); else p += t; }
    sur.partiel(p);
  };
  r.onerror = ev => { if (ev.error !== 'no-speech' && ev.error !== 'aborted') sur.erreur(ERREURS[ev.error] || 'La dictée s’est arrêtée. Réessaie ou écris ton repas.'); };
  r.onend = () => { if (!fini) { fini = true; sur.etat(false); } };
  try { r.start(); sur.etat(true); } catch (e) { sur.erreur('La dictée n’a pas pu démarrer. Écris ton repas.'); }
  return () => r.stop();
}
