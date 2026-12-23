import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiagnosisBlock,
  computeQuestionExplanationKey,
  getDistractorLetters,
  loadCachedAiExplanation,
  parseAiExplanationPayload,
  saveCachedAiExplanation,
  type CachedQuestionExplanation,
} from './studyAiExplanation';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

test('computeQuestionExplanationKey is stable across identical questions and differs when correct option changes', () => {
  const base = {
    id: 'q_t28_01',
    enunciado: '¿Qué autor acuñó el concepto de sociedad líquida?',
    opciones: [
      { texto: 'Zygmunt Bauman', esCorrecta: true },
      { texto: 'Ulrich Beck', esCorrecta: false },
      { texto: 'Manuel Castells', esCorrecta: false },
    ],
  };
  const k1 = computeQuestionExplanationKey(base);
  const k2 = computeQuestionExplanationKey({ ...base });
  assert.equal(k1, k2);

  const kDifferent = computeQuestionExplanationKey({
    ...base,
    opciones: [
      { texto: 'Zygmunt Bauman', esCorrecta: false },
      { texto: 'Ulrich Beck', esCorrecta: true },
      { texto: 'Manuel Castells', esCorrecta: false },
    ],
  });
  assert.notEqual(k1, kDifferent);
});

test('parseAiExplanationPayload parses clean JSON and markdown-fenced JSON', () => {
  const rawJson = `\`\`\`json
  {
    "whyCorrect": "Zygmunt Bauman formuló la modernidad líquida para describir vínculos sociales frágiles y cambiantes.",
    "whyOptionWrong": {
      "A": "",
      "B": "Ulrich Beck es el autor de la sociedad del riesgo, no de la sociedad líquida; es la confusión clásica en el Tema 28.",
      "C": "Manuel Castells desarrolla el concepto de sociedad red."
    },
    "reference": "Tema 28 · Globalización · Zygmunt Bauman (Modernidad líquida)",
    "blankHint": "Asocia siempre 'líquida' con Bauman y 'riesgo' con Beck.",
    "examTip": "Bauman = Líquida, Beck = Riesgo, Castells = Red."
  }
  \`\`\``;

  const parsed = parseAiExplanationPayload({
    rawText: rawJson,
    questionKey: 'q_t28_01',
    correctOption: 'A',
  });

  assert.equal(parsed.correctOption, 'A');
  assert.match(parsed.whyCorrect, /Zygmunt Bauman/);
  assert.equal(parsed.whyOptionWrong.A, '');
  assert.match(parsed.whyOptionWrong.B, /Ulrich Beck/);
  assert.match(parsed.whyOptionWrong.C, /Castells/);
  assert.equal(parsed.examTip, 'Bauman = Líquida, Beck = Riesgo, Castells = Red.');
  assert.equal(parsed.fallbackText, undefined);
});

test('parseAiExplanationPayload falls back gracefully to plain formatted text when non-JSON is returned', () => {
  const parsed = parseAiExplanationPayload({
    rawText: 'La tilde diacrítica distingue monosílabos como "tú" (pronombre) frente a "tu" (posesivo).',
    questionKey: 'q_t37_01',
    correctOption: 'B',
    fallbackReference: 'Tema 37 · Ortografía RAE',
  });

  assert.equal(parsed.correctOption, 'B');
  assert.match(parsed.whyCorrect, /tilde diacrítica/);
  assert.equal(parsed.reference, 'Tema 37 · Ortografía RAE');
  assert.ok(parsed.fallbackText);
});

test('buildDiagnosisBlock dynamically adapts Block 1 to wrong, correct, and blank user answers from cached analysis', () => {
  const cached: CachedQuestionExplanation = {
    questionKey: 'q_t17_02',
    correctOption: 'C',
    whyCorrect: 'El art. 139 del Código Penal tipifica el asesinato cuando concurre alevosía, precio o ensañamiento.',
    whyOptionWrong: {
      A: 'La opción A confunde el homicidio imprudente (art. 142 CP) con el asesinato doloso.',
      B: 'La opción B describe la inducción al suicidio (art. 143 CP), no el asesinato.',
      C: '',
    },
    reference: 'Art. 139 Código Penal (LO 10/1995)',
    blankHint: 'Si aparecen alevosía, precio/recompensa o ensañamiento, marca siempre asesinato (art. 139 CP).',
    examTip: 'Alevosía + Precio + Ensañamiento = Asesinato (139 CP).',
    createdAt: '2026-12-23T10:00:00.000Z',
  };

  // User picked wrong option A
  const wrongDiag = buildDiagnosisBlock(cached, 'A');
  assert.equal(wrongDiag.status, 'wrong');
  assert.match(wrongDiag.heading, /A/);
  assert.match(wrongDiag.heading, /C/);
  assert.match(wrongDiag.body, /homicidio imprudente/);

  // User picked correct option C
  const rightDiag = buildDiagnosisBlock(cached, 'C');
  assert.equal(rightDiag.status, 'correct');
  assert.match(rightDiag.heading, /C/);
  assert.match(rightDiag.body, /art\. 139/);

  // User left it blank
  const blankDiag = buildDiagnosisBlock(cached, null);
  assert.equal(blankDiag.status, 'blank');
  assert.match(blankDiag.body, /alevosía/);

  // Distractors exclude C
  assert.deepEqual(getDistractorLetters('C'), ['A', 'B']);
});

test('localStorage cache saves and reloads explanation instantaneously', () => {
  const mem = createMemoryStorage();
  const entry: CachedQuestionExplanation = {
    questionKey: 'q_t39_osi',
    correctOption: 'B',
    whyCorrect: 'El protocolo TCP opera en la capa 4 (Transporte) del modelo OSI.',
    whyOptionWrong: {
      A: 'La capa 3 (Red) corresponde a IP e ICMP, no a TCP.',
      B: '',
      C: 'La capa 2 (Enlace) corresponde a Ethernet/ARP.',
    },
    reference: 'Tema 39 · Redes Informáticas · Modelo OSI',
    blankHint: 'TCP y UDP siempre pertenecen a la capa 4 de Transporte.',
    examTip: 'TCP/UDP = Capa 4 Transporte.',
    createdAt: '2026-12-23T10:00:00.000Z',
  };

  saveCachedAiExplanation(entry, mem);
  const loaded = loadCachedAiExplanation('q_t39_osi', mem);
  assert.ok(loaded);
  assert.equal(loaded.correctOption, 'B');
  assert.equal(loaded.whyOptionWrong.A, entry.whyOptionWrong.A);
  assert.equal(loaded.examTip, entry.examTip);
});
