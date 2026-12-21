// Micro de la dictée (D87, D91) : module natif de l'appli Android, sinon reconnaissance du navigateur si elle existe (PWA),
// sinon rien (le champ texte et le micro du clavier restent utilisables).
// D91 : l'écoute continue jusqu'à ce que l'utilisateur l'arrête (micro ou ×). Le reconnaisseur du téléphone se coupe
// seul (pause, coupure du serveur : code 11, réseau) : il est relancé sans message, le texte déjà dit est gardé.
// Seules une vraie impossibilité (micro refusé, aucun service de reconnaissance) ou une coupure de sécurité (5 min sans
// rien entendre) arrêtent l'écoute. Aucun changement du module natif : tout se joue ici.
// Mode IA (D91) : `enregistrer` prend le son lui-même (MediaRecorder), pour Groq (js/ia.js).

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

const REFUS = 'Micro refusé : autorise-le pour cette page, ou écris ton repas.';
// erreurs qui arrêtent pour de bon ; toutes les autres (pause, réseau, serveur, code 11…) relancent l'écoute
const FATALES_WEB = { 'not-allowed': REFUS, 'service-not-allowed': REFUS, 'audio-capture': 'Aucun micro trouvé. Écris ton repas.' };
const FATALES_NATIF = new Set(['refus', 'absente']);
export const SILENCE_MAX = 5 * 60e3;  // coupure de sécurité : 5 min sans rien entendre
/** Délai avant la relance qui suit n coupures sans texte : vite d'abord, puis toutes les 3 s au plus. */
export const delaiRelance = n => Math.min(3000, 250 * 2 ** Math.min(n, 4));

/** Démarre l'écoute. `sur` : {final(texte), partiel(texte), etat(ecoute), erreur(message), info(message)}.
 * Rend une fonction d'arrêt. `etat(false)` n'arrive qu'une fois : à l'arrêt voulu ou sur une vraie impossibilité. */
let precedente = null;  // écoutes de la dictée précédente, encore branchées pour son dernier morceau
export async function demarrer(sur) {
  let voulu = true, fini = false, partiel = '', coupures = 0, relance = null, garde = null;
  const info = m => { if (sur.info) sur.info(m); };
  const finir = message => {  // une seule fois
    if (fini) return; fini = true; voulu = false;
    clearTimeout(relance); clearTimeout(garde);
    document.removeEventListener('visibilitychange', cache);
    sur.etat(false);
    if (message) sur.erreur(message);
  };
  const veille = () => { clearTimeout(garde); if (!fini) garde = setTimeout(arreter, SILENCE_MAX); };
  const entendu = () => { if (coupures) info(''); coupures = 0; veille(); };
  // coupure du reconnaisseur : le morceau en cours, jamais confirmé, est gardé tel quel
  const sauverPartiel = () => { if (partiel) { const p = partiel; partiel = ''; sur.final(p); sur.partiel(''); } };
  function cache() { if (document.visibilityState === 'hidden') arreter(); }  // appli quittée : le micro ne reste jamais ouvert
  let arreterReco = () => {};
  function arreter() { if (fini) return; voulu = false; arreterReco(); finir(''); }
  document.addEventListener('visibilitychange', cache);
  veille();

  const n = natif();
  if (n) {
    if (precedente) precedente();  // relance rapide : sinon chaque morceau arriverait deux fois
    let pret = false;
    const L = await Promise.all([
      n.surEvenement('final', e => { if (!pret) return; partiel = ''; entendu(); sur.final(e.texte); }),  // même après l'arrêt : dernier morceau
      n.surEvenement('partiel', e => { if (!pret || fini) return; partiel = e.texte || ''; if (partiel) entendu(); sur.partiel(e.texte); }),
      n.surEvenement('erreur', e => {
        if (!pret || fini) return;
        if (FATALES_NATIF.has(e.code)) return finir(e.message);
        if (e.code === 'reseau' && coupures >= 2) info('Pas de réseau pour la dictée : je réessaie…');
      }),
      n.surEvenement('etat', e => {
        if (!pret || fini || e.ecoute) return;
        if (!voulu) return finir('');
        sauverPartiel();  // coupure du reconnaisseur (silences, code 11, réseau) : relancé
        clearTimeout(relance);
        relance = setTimeout(lancer, delaiRelance(coupures++));
      })]);
    function oublier() { for (const l of L.splice(0)) if (l && l.remove) l.remove(); if (precedente === oublier) precedente = null; }
    precedente = oublier;
    async function lancer() {
      if (!voulu) return;
      try { await n.demarrer(); } catch (e) {
        if (FATALES_NATIF.has(e && e.code)) { finir(e.message || 'La dictée n’a pas pu démarrer.'); setTimeout(oublier, 3000); return; }
        relance = setTimeout(lancer, delaiRelance(coupures++));
      }
    }
    try { await n.demarrer(); pret = true; } catch (e) { oublier(); finir(e.message || 'La dictée n’a pas pu démarrer.'); return () => {}; }
    arreterReco = () => { Promise.resolve(n.arreter()).catch(() => {}); setTimeout(oublier, 3000); };  // le dernier morceau arrive juste après l'arrêt
    sur.etat(true);
    return arreter;
  }

  const R = web();
  let r = null;
  const ecouter = () => {
    if (!voulu) return;
    r = r || new R();
    r.lang = 'fr-FR'; r.continuous = true; r.interimResults = true;
    r.onresult = ev => {
      let p = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) { const t = ev.results[i][0].transcript; if (ev.results[i].isFinal) { partiel = ''; entendu(); sur.final(t); } else p += t; }
      if (fini) return;  // après l'arrêt : seul le texte définitif compte encore
      partiel = p; if (p) entendu();
      sur.partiel(p);
    };
    r.onerror = ev => {
      if (fini) return;
      if (FATALES_WEB[ev.error]) return finir(FATALES_WEB[ev.error]);
      if (ev.error === 'network' && coupures >= 2) info('Pas de réseau pour la dictée : je réessaie…');
    };
    r.onend = () => {
      if (fini) return;
      if (!voulu) return finir('');
      sauverPartiel();
      clearTimeout(relance);
      relance = setTimeout(() => { try { ecouter(); } catch (e) { r = null; relance = setTimeout(ecouter, delaiRelance(coupures++)); } }, delaiRelance(coupures++));
    };
    r.start();
  };
  try { ecouter(); } catch (e) { finir('La dictée n’a pas pu démarrer. Écris ton repas.'); return () => {}; }
  arreterReco = () => { try { if (r) r.stop(); } catch (e) { /* déjà arrêté */ } };
  sur.etat(true);
  return arreter;
}

// ---------- mode IA : enregistrement du son (D91) ----------
export const DUREE_MAX = 5 * 60e3;  // coupure de sécurité de l'enregistrement
const FORMATS = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
export const enregistrementPossible = () => !!(globalThis.navigator && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && globalThis.MediaRecorder);
export const formatAudio = (R = globalThis.MediaRecorder) => FORMATS.find(t => { try { return R.isTypeSupported(t); } catch (e) { return false; } }) || '';
export const extension = type => (/mp4|m4a|aac/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : 'webm');
/** Durée lisible : 75 000 ms → « 1:15 ». */
export const duree = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export class ErreurMicro extends Error { constructor(code, message) { super(message); this.code = code; } }

/** Enregistre jusqu'à l'arrêt (ou 5 min). `sur` : {temps(ms), fin(blob, type)}. Rend {arreter(sansSuite)}. Rejette
 * ErreurMicro si le micro n'est pas accessible (refus, appli Android trop ancienne, aucun micro). */
export async function enregistrer(sur, { maxMs = DUREE_MAX } = {}) {
  if (!enregistrementPossible()) throw new ErreurMicro('absent', 'Enregistrement du son impossible ici.');
  let flux;
  try { flux = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } }); } catch (e) {
    const refus = e && e.name === 'NotAllowedError';
    throw new ErreurMicro(refus ? 'refus' : 'absent', refus ? 'Micro refusé pour l’enregistrement.' : 'Aucun micro accessible pour l’enregistrement.');
  }
  const type = formatAudio(), morceaux = [], t0 = Date.now();
  let rec, annule = false, fini = false;
  const couper = () => { for (const t of flux.getTracks()) t.stop(); };
  try { rec = new MediaRecorder(flux, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined); } catch (e) { couper(); throw new ErreurMicro('absent', 'Enregistrement du son impossible ici.'); }
  const minuteur = setInterval(() => { const ms = Date.now() - t0; if (sur.temps) sur.temps(ms); if (ms >= maxMs) arreter(); }, 500);
  const clore = () => {
    if (fini) return; fini = true;
    clearInterval(minuteur); couper();
    if (!annule) { const t = rec.mimeType || type || 'audio/webm'; sur.fin(new Blob(morceaux, { type: t }), t); }
  };
  rec.ondataavailable = e => { if (e.data && e.data.size) morceaux.push(e.data); };
  rec.onstop = clore;
  function arreter(sansSuite = false) { annule = annule || sansSuite; if (rec.state !== 'inactive') rec.stop(); else clore(); }
  rec.start(1000);
  if (sur.temps) sur.temps(0);
  return { arreter };
}
