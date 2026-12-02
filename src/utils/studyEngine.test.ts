import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_QUESTIONS, TEMARIO } from '../data/studyData';
import {
  buildStudyQuizQuestions,
  calcDgpScore,
  deduplicateQuestions,
  evaluateStudyQuiz,
  parseUniversalStudyImport,
} from './studyEngine';

test('TEMARIO has all 45 official BOE 2026 topics and 90 base questions', () => {
  assert.equal(TEMARIO.length, 45);
  assert.equal(BASE_QUESTIONS.length, 90);
});

test('calcDgpScore implements official DGP penalty formula (correct - wrong/2) * 10 / total', () => {
  assert.equal(calcDgpScore(80, 10, 100), 7.5);
  assert.equal(calcDgpScore(7, 2, 10), 6);
  assert.equal(calcDgpScore(1, 6, 10), 0); // clamped at 0
  assert.equal(calcDgpScore(0, 0, 0), 0);
});

test('buildStudyQuizQuestions builds 60/20/20 weighted general simulacro', () => {
  const { questions } = buildStudyQuizQuestions(
    BASE_QUESTIONS,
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
  const countA = questions.filter((q) => q.bloque === 'A').length;
  const countB = questions.filter((q) => q.bloque === 'B').length;
  const countC = questions.filter((q) => q.bloque === 'C').length;
  assert.equal(countA, 12);
  assert.equal(countB, 4);
  assert.equal(countC, 4);
});

test('evaluateStudyQuiz computes Clic Crítico delta accurately', () => {
  const sample = BASE_QUESTIONS.slice(0, 4);
  const answers: Array<number | null> = [
    sample[0].correcta, // sure right
    (sample[1].correcta + 1) % 3, // duda wrong!
    sample[2].correcta, // sure right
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

test('parseUniversalStudyImport supports JSON, semicolon CSV, and Edupol full backup with dedup', () => {
  const csv = [
    'tema;enunciado;A;B;C;correcta;ref;exp',
    '1;¿Cuál es la norma suprema del ordenamiento jurídico español?;Constitución;Código Civil;Ley Orgánica;A;CE art. 9;La CE es la norma suprema.',
  ].join('\n');
  const parsedCsv = parseUniversalStudyImport(csv, 'Academia');
  assert.equal(parsedCsv.questions.length, 1);
  assert.equal(parsedCsv.questions[0].correcta, 0);
  assert.equal(parsedCsv.questions[0].bloque, 'A');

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
  assert.equal(parsedBackup.questions[0].bloque, 'B');
  assert.equal(parsedBackup.backupData?.cutoff, 7.4);

  const dedup = deduplicateQuestions(parsedCsv.questions, [...parsedCsv.questions, ...parsedBackup.questions]);
  assert.equal(dedup.added.length, 1);
  assert.equal(dedup.duplicates, 1);
});
