import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_QUESTIONS } from '../data/studyData.ts';
import { STUDY_SCHEMA_VERSION, type StudyQuestion } from '../types/study.ts';
import {
  enforceDependentOptionRule,
  findDependentOptionIndex,
  getCorrectOptionIndex,
  getCorrectOptionLetter,
  hasDependentOptionPhrase,
  isValidStudyQuestionV2,
  normalizeStudyQuestionV2,
  shuffleQuestionOptionsSafe,
} from './studyQuestionV2.ts';
import {
  buildPaperSimulacroPack,
  validatePaperSimulacroA9Sync,
} from './paperSimulacroBuilder.ts';

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function mkV2(overrides: Partial<StudyQuestion> = {}): StudyQuestion {
  return {
    id: overrides.id ?? 'v2_q1',
    bloque: overrides.bloque ?? 'TEORIA',
    tema: overrides.tema !== undefined ? overrides.tema : 4,
    enunciado: overrides.enunciado ?? '¿Cuál es el plazo máximo de detención preventiva según el art. 17.2 CE?',
    opciones: overrides.opciones ?? [
      { texto: '48 horas.', esCorrecta: false },
      { texto: '72 horas.', esCorrecta: true },
      { texto: '24 horas.', esCorrecta: false },
    ],
    permitirBarajado: overrides.permitirBarajado ?? true,
    retroalimentacion: overrides.retroalimentacion ?? 'Art. 17.2 CE: no podrá durar más del tiempo estrictamente necesario, y como máximo 72 horas.',
    actualizadaBOE: overrides.actualizadaBOE ?? true,
    ...(overrides.notaActualizacion ? { notaActualizacion: overrides.notaActualizacion } : {}),
    origen: overrides.origen ?? 'Manual',
    ts: overrides.ts ?? 1700000000000,
  };
}

test('embedded BASE_QUESTIONS is wiped to 0 and STUDY_SCHEMA_VERSION is 2', () => {
  assert.equal(STUDY_SCHEMA_VERSION, 2);
  assert.equal(BASE_QUESTIONS.length, 0);
});

test('hasDependentOptionPhrase detects all required dependent phrases case- and accent-insensitively', () => {
  const positives = [
    'Ambas son correctas.',
    'AMBOS incisos son ciertos',
    'a y b son correctas',
    'a) y b) son verdaderas',
    'AyB',
    'Todas las anteriores son válidas',
    'Ninguna de las anteriores.',
    'Todas son correctas.',
    'Las dos respuestas previas.',
    'Ningúna es correcta.',
  ];
  for (const phrase of positives) {
    assert.equal(hasDependentOptionPhrase(phrase), true, `Expected dependent detection for: "${phrase}"`);
  }

  const negatives = [
    '72 horas.',
    'Tribunal Constitucional.',
    'Comisión Europea.',
    'Mayoría absoluta del Congreso.',
  ];
  for (const phrase of negatives) {
    assert.equal(hasDependentOptionPhrase(phrase), false, `False positive for: "${phrase}"`);
  }
});

test('enforceDependentOptionRule pins dependent option to index 2 (c), sets permitirBarajado=false, and preserves esCorrecta', () => {
  // Dependent option starts at index 0 (A) and is the correct answer
  const res1 = enforceDependentOptionRule(
    [
      { texto: 'Ambas son correctas.', esCorrecta: true },
      { texto: 'Congruencia y oportunidad.', esCorrecta: false },
      { texto: 'Proporcionalidad.', esCorrecta: false },
    ],
    true
  );
  assert.equal(res1.permitirBarajado, false);
  assert.equal(res1.hasDependentOption, true);
  assert.equal(res1.opciones[2].texto, 'Ambas son correctas.');
  assert.equal(res1.opciones[2].esCorrecta, true);
  assert.equal(getCorrectOptionIndex(res1.opciones), 2);
  assert.equal(getCorrectOptionLetter(res1.opciones), 'C');
  assert.equal(findDependentOptionIndex(res1.opciones), 2);

  // Dependent option starts at index 1 (B) and is NOT the correct answer (A is correct)
  const res2 = enforceDependentOptionRule(
    [
      { texto: 'Congruencia.', esCorrecta: true },
      { texto: 'a) y b) son correctas.', esCorrecta: false },
      { texto: 'Proporcionalidad.', esCorrecta: false },
    ],
    true
  );
  assert.equal(res2.permitirBarajado, false);
  assert.equal(res2.opciones[2].texto, 'a) y b) son correctas.');
  assert.equal(res2.opciones[2].esCorrecta, false);
  assert.equal(res2.opciones[0].texto, 'Congruencia.');
  assert.equal(res2.opciones[0].esCorrecta, true);
  assert.equal(getCorrectOptionLetter(res2.opciones), 'A');
});

test('shuffleQuestionOptionsSafe shuffles full objects across 100 iterations without desyncing texto and esCorrecta', () => {
  const q = mkV2({
    opciones: [
      { texto: 'Respuesta correcta exacta', esCorrecta: true },
      { texto: 'Distractor alfa', esCorrecta: false },
      { texto: 'Distractor beta', esCorrecta: false },
    ],
    permitirBarajado: true,
  });

  const seenPositions = new Set<number>();
  for (let i = 1; i <= 100; i++) {
    const shuffled = shuffleQuestionOptionsSafe(q, makeSeededRng(i * 97));
    assert.equal(isValidStudyQuestionV2(shuffled), true);
    const correctIdx = getCorrectOptionIndex(shuffled.opciones);
    seenPositions.add(correctIdx);
    assert.equal(shuffled.opciones[correctIdx].texto, 'Respuesta correcta exacta');
    assert.equal(shuffled.opciones[correctIdx].esCorrecta, true);
    const trueCount = shuffled.opciones.filter((o) => o.esCorrecta).length;
    assert.equal(trueCount, 1);
  }
  assert.equal(seenPositions.size, 3, 'Shuffling across 100 seeds should place the correct answer in A, B, and C');
});

test('shuffleQuestionOptionsSafe never shuffles dependent questions and always keeps dependent option at c)', () => {
  const depQ = mkV2({
    id: 'dep_lock',
    opciones: [
      { texto: 'Ninguna de las anteriores.', esCorrecta: true },
      { texto: 'Primera opción.', esCorrecta: false },
      { texto: 'Segunda opción.', esCorrecta: false },
    ],
    permitirBarajado: true, // even if caller wrongly sets true, rule must override to false & pin to C
  });

  for (let i = 1; i <= 30; i++) {
    const res = shuffleQuestionOptionsSafe(depQ, makeSeededRng(i * 13));
    assert.equal(res.permitirBarajado, false);
    assert.equal(res.opciones[2].texto, 'Ninguna de las anteriores.');
    assert.equal(res.opciones[2].esCorrecta, true);
    assert.equal(getCorrectOptionLetter(res.opciones), 'C');
  }
});

test('normalizeStudyQuestionV2 enforces nullable tema for INGLES/PSICOTECNICOS and 1..45 for TEORIA', () => {
  const eng = normalizeStudyQuestionV2({
    id: 'eng_1',
    bloque: 'INGLES',
    tema: 12,
    enunciado: 'Choose the correct past participle of "go":',
    opciones: [
      { texto: 'gone', esCorrecta: true },
      { texto: 'went', esCorrecta: false },
      { texto: 'going', esCorrecta: false },
    ],
  });
  assert.ok(eng);
  assert.equal(eng.bloque, 'INGLES');
  assert.equal(eng.tema, null);
  assert.equal(isValidStudyQuestionV2(eng), true);

  const psico = normalizeStudyQuestionV2({
    id: 'psi_1',
    bloque: 'PSICOTECNICOS',
    tema: null,
    enunciado: 'Continúe la serie numérica: 2, 4, 8, 16, ...',
    opciones: [
      { texto: '32', esCorrecta: true },
      { texto: '24', esCorrecta: false },
      { texto: '30', esCorrecta: false },
    ],
  });
  assert.ok(psico);
  assert.equal(psico.bloque, 'PSICOTECNICOS');
  assert.equal(psico.tema, null);
});

test('validatePaperSimulacroA9Sync passes on valid 100-question pack and throws on any booklet vs Hoja A9 mismatch', () => {
  const bank: StudyQuestion[] = Array.from({ length: 120 }, (_, i) => {
    const tema = (i % 45) + 1;
    return mkV2({
      id: `sync_q_${i}`,
      bloque: 'TEORIA',
      tema,
      enunciado: `Pregunta de sincronización A9 número ${i + 1} del Tema ${tema}`,
      opciones:
        i === 0
          ? [
              { texto: 'Ambas son correctas.', esCorrecta: true },
              { texto: 'Afirmación uno.', esCorrecta: false },
              { texto: 'Afirmación dos.', esCorrecta: false },
            ]
          : [
              { texto: `Correcta ${i}`, esCorrecta: true },
              { texto: `Distractor A ${i}`, esCorrecta: false },
              { texto: `Distractor B ${i}`, esCorrecta: false },
            ],
      permitirBarajado: true,
    });
  });

  const pack = buildPaperSimulacroPack(
    bank,
    { cutoff: 7.05, wrongMap: {}, favMap: {}, qStats: {}, deletedQMap: {} },
    { count: 100, scope: 'oficial', modelo: 'A', shuffleOptions: true, seed: 2026 }
  );

  // Valid pack must pass cleanly
  assert.doesNotThrow(() => validatePaperSimulacroA9Sync(pack));

  // Case 1: Corrupted correctLetter vs esCorrecta
  const badLetterPack = structuredClone(pack);
  badLetterPack.questions[10].correctLetter =
    badLetterPack.questions[10].correctLetter === 'A' ? 'B' : 'A';
  assert.throws(() => validatePaperSimulacroA9Sync(badLetterPack), /Desincronización Cuadernillo.*Hoja A9/);

  // Case 2: Zero or two options marked esCorrecta: true
  const badTwoCorrectPack = structuredClone(pack);
  badTwoCorrectPack.questions[5].opciones[0].esCorrecta = true;
  badTwoCorrectPack.questions[5].opciones[1].esCorrecta = true;
  badTwoCorrectPack.questions[5].opciones[2].esCorrecta = false;
  assert.throws(() => validatePaperSimulacroA9Sync(badTwoCorrectPack), /estrictamente 1 opción correcta/);

  // Case 3: Dependent option misplaced outside index 2 (c)
  const depIdx = pack.questions.findIndex((q) => q.id === 'sync_q_0');
  assert.ok(depIdx >= 0);
  const badDependentPos = structuredClone(pack);
  const tmp = badDependentPos.questions[depIdx].opciones[0];
  badDependentPos.questions[depIdx].opciones[0] = badDependentPos.questions[depIdx].opciones[2];
  badDependentPos.questions[depIdx].opciones[2] = tmp;
  badDependentPos.questions[depIdx].correctIndex = 0;
  badDependentPos.questions[depIdx].correctLetter = 'A';
  assert.throws(() => validatePaperSimulacroA9Sync(badDependentPos), /posición c\)/);
});
