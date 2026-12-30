/**
 * Tests de l'accord sur /evaluation, avec une fausse base Airtable en mémoire.
 * Aucun appel réseau. Lancer : node scripts/evaluation-consent-test.js
 */
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

process.env.AIRTABLE_API_KEY = 'test';
process.env.AIRTABLE_BASE_ID = 'appTest';
process.env.AIRTABLE_TABLE_NAME = 'Prospects';
delete process.env.VERCEL_ENV;

const COLUMNS = [
  'nom_complet', 'email', 'telephone', 'poste', 'niveau_declare', 'profil_qcm', 'score',
  'niveau_calcule', 'recommandation', 'date_dernier_passage', 'statut', 'offre_cible',
  'source', 'notes', 'accord_emails', 'accord_date', 'accord_preuve',
];
let columns;
let records;
let calls;

function reply(status, data) {
  return { ok: status < 400, status, json: async () => data };
}

globalThis.fetch = async (url, options = {}) => {
  assert.ok(String(url).startsWith('https://api.airtable.com/v0/appTest/Prospects'), url);
  calls += 1;
  const method = options.method || 'GET';
  if (method === 'GET') {
    const formula = new URL(url).searchParams.get('filterByFormula');
    const email = formula.match(/='(.*)'$/)[1];
    return reply(200, { records: records.filter((r) => r.fields.email === email) });
  }
  const body = JSON.parse(options.body);
  const fields = method === 'POST' ? body.records[0].fields : body.fields;
  const unknown = Object.keys(fields).find((name) => !columns.includes(name));
  if (unknown) return reply(422, { error: { message: `Unknown field name: "${unknown}"` } });
  if (method === 'POST') {
    const record = { id: `rec${records.length + 1}`, fields };
    records.push(record);
    return reply(200, { records: [record] });
  }
  const record = records.find((r) => url.endsWith(r.id));
  Object.assign(record.fields, fields);
  return reply(200, record);
};

const { startQuiz, submitAnswer } = require('../src/quizEngine');
const { VERSIONS } = require('../src/consent');

const lead = {
  prenom: 'Essai', nom: 'Test', email: 'essai@example.com', telephone: '+212 612 345678',
  metier: 'Test', niveauDeclare: 'Débutant', roleTechnique: 'non',
  consentVersion: '2026-12-30', accordDonnees: true, accordEmails: false,
};

function reset(existing) {
  columns = [...COLUMNS];
  records = existing ? [{ id: 'rec1', fields: { email: lead.email, ...existing } }] : [];
  calls = 0;
}

async function finish(state) {
  let s = state;
  while (!s.completed) {
    s = await submitAnswer(s.sessionId, {
      optionId: s.question.options[0].id,
      sessionToken: s.sessionToken,
    });
  }
  return s;
}

const tests = {
  'les textes de la page sont ceux gardés comme preuve': async () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'evaluation', 'index.html'), 'utf8');
    const version = html.match(/data-consent-version="([^"]+)"/)[1];
    const info = html.match(/id="consent-info">([^<]+)</)[1];
    const cases = [...html.matchAll(/class="consent-text">([^<]+)</g)].map((m) => m[1]);
    assert.deepEqual({ information: info, donnees: cases[0], emails: cases[1] }, VERSIONS[version]);
    const boxes = [...html.matchAll(/<input type="checkbox"[^>]*>/g)].map((m) => m[0]);
    assert.equal(boxes.length, 2);
    assert.ok(boxes.every((b) => !/\schecked/.test(b)), 'aucune case cochée d’avance');
    assert.ok(/required/.test(boxes[0]) && !/required/.test(boxes[1]));
  },
  'sans la case 1, rien n’est enregistré': async () => {
    for (const accordDonnees of [false, undefined, 'true', 1]) {
      reset();
      await assert.rejects(startQuiz({ ...lead, accordDonnees }), { status: 400 });
      assert.equal(calls, 0);
    }
  },
  'une version de texte inconnue est refusée': async () => {
    for (const consentVersion of [undefined, '2020-01-01', '__proto__', 'constructor']) {
      reset();
      await assert.rejects(startQuiz({ ...lead, consentVersion }), { status: 400 });
      assert.equal(calls, 0);
    }
  },
  'case 2 vide : le quiz marche, la réponse est « non », jamais « nouveau »': async () => {
    reset();
    const end = await finish(await startQuiz(lead));
    assert.equal(end.summary.maxScore, 20);
    const f = records[0].fields;
    assert.equal(records.length, 1);
    assert.equal(f.statut, 'En attente');
    assert.equal(f.accord_emails, 'non');
    assert.equal(typeof f.score, 'number');
    assert.ok(f.accord_date && f.accord_preuve.includes(f.accord_date));
    assert.ok(f.accord_preuve.includes('Case 2, cochée : NON'));
    for (const t of Object.values(VERSIONS['2026-12-30'])) assert.ok(f.accord_preuve.includes(t));
    assert.equal(f.accord_preuve.match(/Case 1/g).length, 1, 'une seule preuve par passage');
  },
  'case 2 cochée : « oui », mais toujours hors de la prospection automatique': async () => {
    reset();
    await startQuiz({ ...lead, accordEmails: true });
    assert.equal(records[0].fields.accord_emails, 'oui');
    assert.equal(records[0].fields.statut, 'En attente');
  },
  'fiche existante « nouveau » : sortie de la prospection dans tous les cas': async () => {
    for (const accordEmails of [true, false]) {
      reset({ statut: 'nouveau' });
      await startQuiz({ ...lead, accordEmails });
      assert.equal(records[0].fields.statut, 'En attente');
      assert.ok(records[0].fields.accord_preuve.includes('Statut avant ce passage : nouveau'));
    }
  },
  'fiche déjà contactée : un refus arrête les relances, un accord ne change rien': async () => {
    reset({ statut: 'envoyé' });
    await startQuiz(lead);
    assert.equal(records[0].fields.statut, 'En attente');
    reset({ statut: 'envoyé' });
    await startQuiz({ ...lead, accordEmails: true });
    assert.equal(records[0].fields.statut, 'envoyé');
  },
  'même adresse sur deux fiches : les deux sortent de l’envoi automatique': async () => {
    reset({ statut: 'signé' });
    records.push({ id: 'rec2', fields: { email: lead.email, statut: 'nouveau' } });
    await startQuiz(lead);
    assert.deepEqual(records.map((r) => r.fields.statut), ['signé', 'En attente']);
    assert.equal(records.length, 2);
  },
  'client signé : son statut ne bouge pas': async () => {
    reset({ statut: 'signé' });
    await finish(await startQuiz(lead));
    assert.equal(records[0].fields.statut, 'signé');
  },
  'deuxième passage : l’ancienne preuve est gardée': async () => {
    reset();
    await startQuiz({ ...lead, accordEmails: true });
    await startQuiz(lead);
    const f = records[0].fields;
    assert.equal(f.accord_emails, 'non');
    assert.ok(f.accord_preuve.indexOf('NON') < f.accord_preuve.indexOf('Case 2, cochée : OUI'));
  },
  'colonne de preuve absente : rien n’est enregistré': async () => {
    for (const missing of ['accord_emails', 'accord_date', 'accord_preuve']) {
      reset();
      columns = COLUMNS.filter((c) => c !== missing);
      await assert.rejects(startQuiz(lead), { status: 502 });
      assert.equal(records.length, 0);
    }
  },
  'aperçu Vercel : le quiz marche sans aucun appel à Airtable': async () => {
    reset();
    process.env.VERCEL_ENV = 'preview';
    try {
      const end = await finish(await startQuiz(lead));
      assert.ok(end.summary);
      assert.equal(calls, 0);
    } finally {
      delete process.env.VERCEL_ENV;
    }
  },
};

(async () => {
  const silent = () => {};
  console.warn = silent;
  console.error = silent;
  let failed = 0;
  for (const [name, run] of Object.entries(tests)) {
    try {
      await run();
      console.log(`OK  ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`KO  ${name}\n    ${error.message}`);
    }
  }
  console.log(failed ? `\n${failed} échec(s)` : '\nTous les tests passent');
  process.exit(failed ? 1 : 0);
})();
