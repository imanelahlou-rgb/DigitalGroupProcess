/**
 * Information et cases d'accord de la page /evaluation.
 *
 * Ces textes doivent rester identiques à ceux affichés dans evaluation/index.html
 * (vérifié par scripts/evaluation-consent-test.js). Pour changer un texte : ajouter
 * une nouvelle version ici, puis mettre à jour la page et son data-consent-version.
 * Ne jamais modifier une version déjà acceptée par des visiteurs.
 */
const PAGE = 'https://www.digitalprocessgrp.com/evaluation/';

const VERSIONS = {
  '2026-12-30': {
    information:
      "Digital Process Group (Imane Lahlou) utilise ces informations pour évaluer votre niveau en IA, vous donner votre résultat et vous proposer une formation adaptée si vous le demandez. Elles sont gardées aux États-Unis, dans l'outil Airtable, pendant 12 mois. Vous pouvez les consulter, les corriger ou les faire effacer en écrivant à contact@digitalprocessgrp.com.",
    donnees:
      "J'ai lu l'information ci-dessus et j'accepte que Digital Process Group utilise ces données et mes réponses pour évaluer mon niveau en IA et me donner mon résultat.",
    emails:
      "J'accepte de recevoir par e-mail les conseils et les offres de formation de Digital Process Group. Je peux me désinscrire à tout moment. Cette case ne change pas mon résultat.",
  },
};

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

/** Lit les deux réponses. Seul un vrai `true` compte comme un accord. */
function parseConsent(body, now = new Date()) {
  const src = body || {};
  const version = String(src.consentVersion || '');
  if (!Object.hasOwn(VERSIONS, version)) {
    throw badRequest('Cette page a changé. Rechargez-la, puis recommencez.');
  }
  if (src.accordDonnees !== true) {
    throw badRequest("Cochez la première case pour commencer : elle permet d'utiliser vos réponses.");
  }
  return { version, emails: src.accordEmails === true, date: now.toISOString() };
}

/** Preuve lisible : date, page, version, et texte exact avec la réponse de chaque case. */
function proofText(consent) {
  const texts = VERSIONS[consent.version];
  return [
    `${consent.date} (UTC) · ${PAGE} · textes version ${consent.version}`,
    `Information affichée : « ${texts.information} »`,
    `Case 1, cochée : OUI. « ${texts.donnees} »`,
    `Case 2, cochée : ${consent.emails ? 'OUI' : 'NON'}. « ${texts.emails} »`,
  ].join('\n');
}

module.exports = { VERSIONS, parseConsent, proofText };
