import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySimulacroQuestionEdit,
  filterSimulacroQuestions,
  replaceSimulacroQuestionFromBank,
  runWithSoftTimeout,
  toStudyQuestionFromPaperQuestion,
} from './simulacroQuestionEditor';
import { buildPaperSimulacroPack } from './paperSimulacroBuilder';
import { generatePaperSimulacroPdf } from '../lib/paperSimulacroPdf';
import { isValidStudyQuestionV2 } from './studyQuestionV2';
import {
  buildOfficialPdfSimulacroRecordFromPack,
  reconstructPaperSimulacroPack,
  serializePackQuestionsCompact,
} from './officialPdfSimulacros';
import type { StudyQuestion, StudyStateData } from '../types/study';

const EMPTY_STATE: StudyStateData = {
  cutoff: 5,
  wrongMap: {},
  favMap: {},
  qStats: {},
  deletedQMap: {},
};

function makeBank(count: number): StudyQuestion[] {
  return Array.from({ length: count }, (_, idx) => {
    const n = idx + 1;
    const tema = ((idx % 45) + 1);
    return {
      id: `ed_q_${n}`,
      bloque: 'TEORIA',
      tema,
      enunciado: `Enunciado original número ${n} sobre normativa policial española.`,
      opciones: [
        { texto: `Respuesta A original ${n}`, esCorrecta: idx % 3 === 0 },
        { texto: `Respuesta B original ${n}`, esCorrecta: idx % 3 === 1 },
        { texto: `Respuesta C original ${n}`, esCorrecta: idx % 3 === 2 },
      ],
      retroalimentacion: `Explicación ${n}`,
      permitirBarajado: true,
      actualizadaBOE: true,
      origen: 'drive',
    };
  });
}

test('applySimulacroQuestionEdit updates stem, options, and correct answer keeping Hoja A9 synced', () => {
  const bank = makeBank(100);
  const pack = buildPaperSimulacroPack(bank, EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'A',
    simNumber: 3,
  });

  const targetBefore = pack.questions[9]; // Question #10
  const nextCorrect: 0 | 1 | 2 = targetBefore.correctIndex === 2 ? 0 : 2;
  const expectedLetter = nextCorrect === 2 ? 'C' : 'A';

  const res = applySimulacroQuestionEdit(pack, 10, {
    enunciado: '¿Cuál es el órgano superior de la Policía Nacional según el BOE 2026?',
    optionTexts: [
      'Secretaría de Estado de Seguridad',
      'Dirección General de la Policía',
      'Subsecretaría del Interior',
    ],
    correctIndex: nextCorrect,
    tema: 8,
    retroalimentacion: 'RD 207/2024',
  });

  assert.equal(res.ok, true);
  assert.ok(res.pack);
  const q10 = res.pack.questions[9];
  assert.equal(q10.number, 10);
  assert.equal(q10.enunciado, '¿Cuál es el órgano superior de la Policía Nacional según el BOE 2026?');
  assert.equal(q10.correctIndex, nextCorrect);
  assert.equal(q10.correctLetter, expectedLetter);
  assert.equal(q10.opciones[nextCorrect].esCorrecta, true);
  assert.equal(q10.opciones.filter((o) => o.esCorrecta).length, 1);
  assert.equal(q10.tema, 8);
  assert.equal(q10.boeBlock, 'A');

  // Round-trip via OfficialPdfSimulacroRecord preserves edited content cleanly
  const record = buildOfficialPdfSimulacroRecordFromPack({ pack: res.pack, simNumber: 3 });
  record.questionsJson = serializePackQuestionsCompact(res.pack.questions);
  const rebuilt = reconstructPaperSimulacroPack(record);
  assert.ok(rebuilt);
  assert.equal(rebuilt.questions[9].enunciado, q10.enunciado);
  assert.equal(rebuilt.questions[9].correctLetter, expectedLetter);
});

test('applySimulacroQuestionEdit rejects blank stem or blank options', () => {
  const pack = buildPaperSimulacroPack(makeBank(100), EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'A',
    simNumber: 1,
  });

  const emptyStem = applySimulacroQuestionEdit(pack, 1, {
    enunciado: '  ',
    optionTexts: ['A', 'B', 'C'],
    correctIndex: 0,
  });
  assert.equal(emptyStem.ok, false);

  const emptyOpt = applySimulacroQuestionEdit(pack, 1, {
    enunciado: 'Pregunta válida de prueba',
    optionTexts: ['Opción A', '  ', 'Opción C'],
    correctIndex: 1,
  });
  assert.equal(emptyOpt.ok, false);
});

test('replaceSimulacroQuestionFromBank swaps with unused question preserving slot number', () => {
  const bank = makeBank(120);
  const pack = buildPaperSimulacroPack(bank.slice(0, 100), EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'A',
    simNumber: 2,
  });
  const oldId = pack.questions[4].id;

  const res = replaceSimulacroQuestionFromBank(pack, 5, bank);
  assert.equal(res.ok, true);
  assert.ok(res.pack);
  assert.equal(res.pack.questions.length, 100);
  assert.equal(res.pack.questions[4].number, 5);
  assert.notEqual(res.pack.questions[4].id, oldId);
});

test('filterSimulacroQuestions supports exact question numbers, topics, and text search', () => {
  const pack = buildPaperSimulacroPack(makeBank(100), EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'A',
    simNumber: 1,
  });

  const byNum = filterSimulacroQuestions(pack.questions, '42');
  assert.equal(byNum.length, 1);
  assert.equal(byNum[0].number, 42);

  const byHash = filterSimulacroQuestions(pack.questions, '#7');
  assert.equal(byHash.length, 1);
  assert.equal(byHash[0].number, 7);

  const byTema = filterSimulacroQuestions(pack.questions, 't10');
  assert.ok(byTema.length >= 1 && byTema.every((q) => q.tema === 10));
});

test('toStudyQuestionFromPaperQuestion produces a valid bank question and PDF reflects edits', async () => {
  const pack = buildPaperSimulacroPack(makeBank(100), EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'A',
    simNumber: 9,
  });
  const edited = applySimulacroQuestionEdit(pack, 1, {
    enunciado: 'PREGUNTA EDITADA MANUALMENTE EN PDF SIMULACRO',
    optionTexts: ['OPCIÓN EDITADA ALFA', 'OPCIÓN EDITADA BETA', 'OPCIÓN EDITADA GAMMA'],
    correctIndex: 1,
    tema: 2,
  });
  assert.equal(edited.ok, true);
  assert.ok(edited.pack && edited.editedQuestion);

  const studyQ = toStudyQuestionFromPaperQuestion(edited.editedQuestion);
  assert.equal(studyQ.opciones[1].esCorrecta, true);
  assert.equal(studyQ.tema, 2);

  const pdf = await generatePaperSimulacroPdf(edited.pack);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: pdf.pdfBytes, useSystemFonts: true });
  const doc = await task.promise;
  const page2 = await doc.getPage(2);
  const tc = await page2.getTextContent();
  const text = tc.items.map((i) => ('str' in i ? i.str : '')).join(' ');
  assert.ok(text.includes('PREGUNTA EDITADA MANUALMENTE EN PDF SIMULACRO'));
  assert.ok(text.includes('OPCIÓN EDITADA BETA'));
  await task.destroy();
});

test('applySimulacroQuestionEdit handles dependent-option phrases ("Todas son correctas", "ninguna") without crashing', async () => {
  const pack = buildPaperSimulacroPack(makeBank(100), EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'A',
    simNumber: 12,
  });

  // Case 1: Edit option C to "Todas son correctas" and mark C correct
  const res1 = applySimulacroQuestionEdit(pack, 2, {
    enunciado: '¿Cuáles son principios constitucionales del artículo 9.3 CE?',
    optionTexts: ['Principio de legalidad', 'Jerarquía normativa', 'Todas son correctas'],
    correctIndex: 2,
    tema: 2,
  });
  assert.equal(res1.ok, true);
  assert.ok(res1.pack && res1.editedQuestion);
  assert.equal(res1.editedQuestion.permitirBarajado, false);
  assert.equal(res1.editedQuestion.correctLetter, 'C');
  assert.equal(isValidStudyQuestionV2(toStudyQuestionFromPaperQuestion(res1.editedQuestion)), true);

  // Case 2: Edit option A to contain "ninguna" (e.g. "No requiere ninguna autorización") and mark A correct
  const res2 = applySimulacroQuestionEdit(res1.pack, 3, {
    enunciado: '¿Qué autorización requiere una reunión pacífica en lugar cerrado?',
    optionTexts: [
      'No requiere ninguna autorización previa',
      'Autorización del Subdelegado del Gobierno',
      'Permiso judicial',
    ],
    correctIndex: 0,
    tema: 1,
  });
  assert.equal(res2.ok, true);
  assert.ok(res2.pack && res2.editedQuestion);
  assert.equal(res2.editedQuestion.permitirBarajado, false);
  // Dependent option moved to C while preserving esCorrecta === true on that exact option text!
  assert.equal(
    res2.editedQuestion.opciones[res2.editedQuestion.correctIndex].texto,
    'No requiere ninguna autorización previa'
  );
  assert.equal(isValidStudyQuestionV2(toStudyQuestionFromPaperQuestion(res2.editedQuestion)), true);

  // PDF generation must succeed cleanly with the normalized pack
  const pdf = await generatePaperSimulacroPdf(res2.pack);
  assert.ok(pdf.pdfBytes.byteLength > 1000);
});

test('applySimulacroQuestionEdit auto-repairs a malformed sibling question in an older saved pack', () => {
  const pack = buildPaperSimulacroPack(makeBank(100), EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'A',
    simNumber: 14,
  });
  // Simulate an older pack that had a malformed dependent option in Q#50 with permitirBarajado=true
  pack.questions[49] = {
    ...pack.questions[49],
    permitirBarajado: true,
    opciones: [
      { texto: 'Todas son correctas', esCorrecta: true },
      { texto: 'Solo la primera', esCorrecta: false },
      { texto: 'Solo la segunda', esCorrecta: false },
    ],
    correctIndex: 0,
    correctLetter: 'A',
  };

  // Editing Q#1 must NOT crash due to malformed Q#50
  const res = applySimulacroQuestionEdit(pack, 1, {
    enunciado: 'Pregunta 1 corregida sin bloqueo',
    optionTexts: ['Alfa', 'Beta', 'Gamma'],
    correctIndex: 1,
    tema: 4,
  });
  assert.equal(res.ok, true);
  assert.ok(res.pack);
  assert.equal(res.pack.questions[0].correctLetter, 'B');
  assert.equal(res.pack.questions[49].permitirBarajado, false);
  assert.equal(res.pack.questions[49].correctLetter, 'C');
});

test('runWithSoftTimeout resolves promptly on hung promises and returns value on fast promises', async () => {
  const fast = await runWithSoftTimeout(Promise.resolve(42), 500);
  assert.equal(fast.timedOut, false);
  assert.equal(fast.value, 42);

  const neverSettles = new Promise<string>(() => {
    // intentionally unresolved
  });
  const start = Date.now();
  const slow = await runWithSoftTimeout(neverSettles, 40);
  const elapsed = Date.now() - start;
  assert.equal(slow.timedOut, true);
  assert.ok(elapsed < 300);
});

test('editing Question 65 in Simulacro Oficial #2 Modelo B (100 preg.) with legacy examCode mismatch and 65 sequential edits never fails or freezes', async () => {
  const { estimatePaperSimulacroDistributionFast } = await import('./paperSimulacroBuilder');
  const { generateStandaloneA9Pdf } = await import('../lib/paperSimulacroPdf');

  const bank = makeBank(140);
  const pack = buildPaperSimulacroPack(bank, EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'B',
    simNumber: 2,
    seed: 2026,
  });

  // Simulate legacy examCode/modelo mismatch (SIM-A paired with Modelo B) and empty sibling option
  let currentPack: import('./paperSimulacroBuilder').PaperSimulacroPack = {
    ...pack,
    examCode: 'SIM-A0002',
    modelo: 'B',
  };
  currentPack.questions = currentPack.questions.slice();
  currentPack.questions[11] = {
    ...currentPack.questions[11],
    opciones: [
      { texto: '', esCorrecta: true },
      { texto: 'B', esCorrecta: false },
      { texto: 'C', esCorrecta: false },
    ],
  };

  // Rapidly edit questions 1..65 including Q65 specifically
  const tStart = performance.now();
  for (let num = 1; num <= 65; num += 1) {
    const res = applySimulacroQuestionEdit(currentPack, num, {
      enunciado:
        num === 65
          ? 'Pregunta 65 corregida del Simulacro Oficial #2 Modelo B conforme al BOE 2026.'
          : `Pregunta ${num} revisada en Simulacro #2 Modelo B.`,
      optionTexts:
        num === 65
          ? [
              'Ninguna de las anteriores es correcta',
              'Artículo 15 de la Constitución Española',
              'Ley Orgánica 2/1986 de Fuerzas y Cuerpos de Seguridad',
            ]
          : [`Opción A-${num}`, `Opción B-${num}`, `Opción C-${num}`],
      correctIndex: num === 65 ? 0 : ((num % 3) as 0 | 1 | 2),
      tema: ((num - 1) % 45) + 1,
      retroalimentacion: `Referencia verificada #${num}`,
    });
    assert.equal(res.ok, true, `Failed on question #${num}: ${res.error}`);
    assert.ok(res.pack);
    currentPack = res.pack;
  }
  const editElapsedMs = performance.now() - tStart;
  assert.ok(editElapsedMs < 1000, `65 edits took too long: ${Math.round(editElapsedMs)}ms`);

  // Verify Q65 dependent option moved safely to C while preserving esCorrecta === true
  const q65 = currentPack.questions[64];
  assert.equal(q65.number, 65);
  assert.equal(q65.correctLetter, 'C');
  assert.equal(q65.opciones[2].texto, 'Ninguna de las anteriores es correcta');
  assert.equal(q65.opciones[2].esCorrecta, true);
  assert.equal(currentPack.examCode, 'SIM-B0002');

  // Verify replaceSimulacroQuestionFromBank skips malformed bank items without crashing
  const malformedBank: StudyQuestion[] = [
    {
      id: 'bad_1',
      bloque: 'TEORIA',
      tema: 20,
      enunciado: 'Pregunta corrupta sin correcta',
      opciones: [
        { texto: 'A', esCorrecta: false },
        { texto: 'B', esCorrecta: false },
        { texto: 'C', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: '',
      actualizadaBOE: true,
      origen: 'bad',
    },
    ...bank,
  ];
  const swapped = replaceSimulacroQuestionFromBank(currentPack, 65, malformedBank);
  assert.equal(swapped.ok, true);
  assert.ok(swapped.pack);

  // Verify lightweight PDF regeneration (includeStandaloneA9Sheets: false) + on-demand standalone A9
  const fastPdf = await generatePaperSimulacroPdf(currentPack, {
    includeStandaloneA9Sheets: false,
  });
  assert.ok(fastPdf.pdfBytes.byteLength > 1000);
  assert.equal(fastPdf.blankA9PdfBytes.byteLength, 0);
  assert.equal(fastPdf.solvedA9PdfBytes.byteLength, 0);

  const solvedA9 = await generateStandaloneA9Pdf(currentPack, 'solved');
  assert.ok(solvedA9.pdfBytes.byteLength > 1000);
  assert.match(solvedA9.fileName, /Modelo_B\.pdf$/);

  // Verify fast distribution preview runs in < 50ms even on 10,000 questions
  const hugeBank = makeBank(10000);
  const t0 = performance.now();
  const fastDist = estimatePaperSimulacroDistributionFast(hugeBank, undefined, {
    count: 100,
    scope: 'oficial',
    sourceFilter: 'all',
  });
  const distMs = performance.now() - t0;
  assert.equal(fastDist.distinctTopicsCount, 45);
  assert.equal(fastDist.maxPerTopic, 3);
  assert.equal(fastDist.warningMessage, null);
  assert.ok(distMs < 50, `Fast distribution preview took ${Math.round(distMs)}ms (expected < 50ms)`);
});


