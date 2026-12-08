import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_QUESTIONS, TEMARIO } from '../data/studyData';
import type { StudyQuestion } from '../types/study';
import {
  buildStudyQuizQuestions,
  calcDgpScore,
  deduplicateQuestions,
  evaluateStudyQuiz,
  parseUniversalStudyImport,
  removeQuestionFromActiveQuiz,
} from './studyEngine';
import { getBoeBlockForQuestion, getCorrectOptionIndex } from './studyQuestionV2';

function buildSampleBank(count = 90): StudyQuestion[] {
  const out: StudyQuestion[] = [];
  for (let i = 0; i < count; i++) {
    const tema = (i % 45) + 1;
    out.push({
      id: `sample_${i + 1}`,
      bloque: 'TEORIA',
      tema,
      enunciado: `Pregunta de estudio oficial número ${i + 1} correspondiente al Tema ${tema}.`,
      opciones: [
        { texto: `Opción correcta ${i + 1}`, esCorrecta: true },
        { texto: `Distractor A ${i + 1}`, esCorrecta: false },
        { texto: `Distractor B ${i + 1}`, esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: `Referencia BOE Tema ${tema}.`,
      actualizadaBOE: true,
      origen: 'Test',
      ts: 1700000000000 + i,
    });
  }
  return out;
}

test('TEMARIO has all 45 official BOE 2026 topics and BASE_QUESTIONS boots at 0', () => {
  assert.equal(TEMARIO.length, 45);
  assert.equal(BASE_QUESTIONS.length, 0);
});

test('calcDgpScore implements official DGP penalty formula (correct - wrong/2) * 10 / total', () => {
  assert.equal(calcDgpScore(80, 10, 100), 7.5);
  assert.equal(calcDgpScore(7, 2, 10), 6);
  assert.equal(calcDgpScore(1, 6, 10), 0); // clamped at 0
  assert.equal(calcDgpScore(0, 0, 0), 0);
});

test('buildStudyQuizQuestions builds 60/20/20 weighted general simulacro and preserves option correctness', () => {
  const bank = buildSampleBank(90);
  const { questions } = buildStudyQuizQuestions(
    bank,
    {
      scope: 'general',
      bloque: 'A',
      temas: [],
      count: 20,
      mode: 'simulacro',
      timerMode: 'oficial',
      customMins: 30,
    },
    { wrongMap: {}, favMap: {}, qStats: {} }
  );
  assert.equal(questions.length, 20);
  const countA = questions.filter((q) => getBoeBlockForQuestion(q) === 'A').length;
  const countB = questions.filter((q) => getBoeBlockForQuestion(q) === 'B').length;
  const countC = questions.filter((q) => getBoeBlockForQuestion(q) === 'C').length;
  assert.equal(countA, 12);
  assert.equal(countB, 4);
  assert.equal(countC, 4);
  for (const q of questions) {
    const cIdx = getCorrectOptionIndex(q.opciones);
    assert.ok(q.opciones[cIdx].texto.startsWith('Opción correcta '));
  }
});

test('evaluateStudyQuiz computes Clic Crítico delta accurately on Schema v2 questions', () => {
  const sample = buildSampleBank(4);
  const c0 = getCorrectOptionIndex(sample[0].opciones);
  const c1 = getCorrectOptionIndex(sample[1].opciones);
  const c2 = getCorrectOptionIndex(sample[2].opciones);
  const answers: Array<number | null> = [
    c0, // sure right
    (c1 + 1) % 3, // duda wrong!
    c2, // sure right
    null, // blank
  ];
  const dudas = [false, true, false, false];
  const { record, wrongIds, correctIds } = evaluateStudyQuiz({
    questions: sample,
    answers,
    dudas,
    label: 'Test prueba',
    mode: 'simulacro',
    timeSpentSec: 95,
  });

  // Real score: (2 - 0.5) * 10 / 4 = 3.75
  assert.equal(record.score, 3.75);
  // Without dudas: (2 - 0) * 10 / 4 = 5.0
  assert.equal(record.scoreNoDudas, 5);
  assert.equal(record.dudaCount, 1);
  assert.equal(record.dudaWrong, 1);
  assert.equal(wrongIds.length, 1);
  assert.equal(correctIds.length, 2);
});

test('parseUniversalStudyImport supports JSON, semicolon CSV, and Edupol full backup normalized to Schema v2', () => {
  const csv = [
    'tema;enunciado;A;B;C;correcta;ref;exp',
    '1;¿Cuál es la norma suprema del ordenamiento jurídico español?;Constitución;Código Civil;Ley Orgánica;A;CE art. 9;La CE es la norma suprema.',
  ].join('\n');
  const parsedCsv = parseUniversalStudyImport(csv, 'Academia');
  assert.equal(parsedCsv.questions.length, 1);
  assert.equal(getCorrectOptionIndex(parsedCsv.questions[0].opciones), 0);
  assert.equal(parsedCsv.questions[0].bloque, 'TEORIA');
  assert.equal(parsedCsv.questions[0].tema, 1);
  assert.equal(getBoeBlockForQuestion(parsedCsv.questions[0]), 'A');

  const backupJson = JSON.stringify({
    tipo: 'cnp_full_backup',
    cutoff: 7.4,
    customQuestions: [
      {
        tema: 28,
        enunciado: 'Pregunta importada desde backup Edupol 2026',
        opciones: ['Opción 1', 'Opción 2', 'Opción 3'],
        correcta: 2,
        ref: 'T28',
        exp: 'Explicación de prueba.',
      },
    ],
  });
  const parsedBackup = parseUniversalStudyImport(backupJson, 'Backup');
  assert.equal(parsedBackup.questions.length, 1);
  assert.equal(parsedBackup.questions[0].bloque, 'TEORIA');
  assert.equal(getBoeBlockForQuestion(parsedBackup.questions[0]), 'B');
  assert.equal(getCorrectOptionIndex(parsedBackup.questions[0].opciones), 2);
  assert.equal(parsedBackup.backupData?.cutoff, 7.4);

  const dedup = deduplicateQuestions(parsedCsv.questions, [...parsedCsv.questions, ...parsedBackup.questions]);
  assert.equal(dedup.added.length, 1);
  assert.equal(dedup.duplicates, 1);
});

test('removeQuestionFromActiveQuiz splices question, answers, dudas and adjusts index safely', () => {
  const sample = buildSampleBank(3);
  const quiz = {
    questions: sample,
    answers: [0, 1, 2] as Array<number | null>,
    dudas: [false, true, false],
    idx: 2,
  };

  // Remove question 0 while on idx 2 -> idx shifts to 1 and answers stay aligned
  const afterFirst = removeQuestionFromActiveQuiz(quiz, sample[0].id);
  assert.ok(afterFirst);
  assert.equal(afterFirst.questions.length, 2);
  assert.deepEqual(afterFirst.answers, [1, 2]);
  assert.deepEqual(afterFirst.dudas, [true, false]);
  assert.equal(afterFirst.idx, 1);

  // Remove last remaining item at idx 1 -> clamps to idx 0
  const afterSecond = removeQuestionFromActiveQuiz(afterFirst, sample[2].id);
  assert.ok(afterSecond);
  assert.equal(afterSecond.questions.length, 1);
  assert.equal(afterSecond.idx, 0);
  assert.equal(afterSecond.questions[0].id, sample[1].id);

  // Remove sole remaining question -> returns null
  const afterLast = removeQuestionFromActiveQuiz(afterSecond, sample[1].id);
  assert.equal(afterLast, null);
});
