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

const ERREURS = { 'not-allowed': 'Micro refusé : autorise-le pour cette page, ou écris ton repas.', 'service-not-allowed': 'Micro refusé : autorise-le pour cette page, ou écris ton repas.', network: 'La dictée a besoin d’Internet. Tu peux écrire ton repas en attendant.', 'audio-capture': 'Aucun micro trouvé. Écris ton repas.' };

/** Démarre l'écoute. `sur` : {final(texte), partiel(texte), etat(ecoute), erreur(message)}. Rend une fonction d'arrêt. */
export async function demarrer(sur) {
  const n = natif();
  if (n) {
    const L = await Promise.all([n.surEvenement('final', e => sur.final(e.texte)), n.surEvenement('partiel', e => sur.partiel(e.texte)), n.surEvenement('erreur', e => sur.erreur(e.message)),
      n.surEvenement('etat', e => { sur.etat(e.ecoute); if (!e.ecoute) setTimeout(oublier, 1500); })]);  // le dernier morceau arrive juste après l'arrêt
    function oublier() { for (const l of L.splice(0)) if (l && l.remove) l.remove(); }
    try { await n.demarrer(); } catch (e) { oublier(); sur.etat(false); sur.erreur(e.message || 'La dictée n’a pas pu démarrer.'); return () => {}; }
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
