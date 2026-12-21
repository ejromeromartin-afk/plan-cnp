import assert from 'node:assert/strict';
import test from 'node:test';
import type { StudyHistoryRecord, StudyQuestion } from '../types/study';
import {
  buildCoachExamReviewDoc,
  classifyCoachExamReviewLoadResult,
  computeExamReviewCounts,
  computeHistoricalExamSummaryMetrics,
  filterExamReviewItems,
  sanitizeCoachExamReviewDoc,
} from './examReviewSnapshot';

const SAMPLE_QUESTIONS: StudyQuestion[] = [
  {
    id: 'q1',
    bloque: 'TEORIA',
    tema: 10,
    enunciado: '¿Qué órgano ejerce la potestad jurisdiccional en España?',
    opciones: [
      { texto: 'Los Juzgados y Tribunales determinados por las leyes', esCorrecta: true },
      { texto: 'El Ministerio Fiscal exclusivamente', esCorrecta: false },
      { texto: 'El Consejo de Ministros', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Artículo 117.3 de la Constitución Española.',
    actualizadaBOE: true,
    origen: 'Test',
  },
  {
    id: 'q2',
    bloque: 'TEORIA',
    tema: 10,
    enunciado: '¿Cuál es el plazo máximo de detención preventiva según la CE?',
    opciones: [
      { texto: '24 horas', esCorrecta: false },
      { texto: '72 horas', esCorrecta: true },
      { texto: '48 horas', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Artículo 17.2 CE: plazo máximo de 72 horas.',
    actualizadaBOE: true,
    origen: 'Test',
  },
  {
    id: 'q3',
    bloque: 'TEORIA',
    tema: 12,
    enunciado: '¿Qué principio impide sancionar dos veces el mismo hecho con igual fundamento?',
    opciones: [
      { texto: 'Non bis in idem', esCorrecta: true },
      { texto: 'In dubio pro reo', esCorrecta: false },
      { texto: 'Iura novit curia', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Principio non bis in idem en Derecho Penal y Sancionador.',
    actualizadaBOE: true,
    origen: 'Test',
  },
];

const SAMPLE_RECORD: StudyHistoryRecord = {
  id: 'sh_exam_001',
  date: '2026-12-21T09:30:00.000Z',
  label: 'Test Tema 10 (3 preg.)',
  mode: 'simulacro',
  total: 3,
  correct: 1,
  wrong: 1,
  blank: 1,
  score: 1.67,
  scoreNoDudas: 3.33,
  dudaCount: 1,
  dudaRight: 0,
  dudaWrong: 1,
  timeSpent: 95,
  blockStats: {
    A: { c: 1, w: 1, b: 1, t: 3 },
    B: { c: 0, w: 0, b: 0, t: 0 },
    C: { c: 0, w: 0, b: 0, t: 0 },
  },
};

test('builds flat Firestore-safe exam review document with answers, errors, blanks, and dudas', () => {
  const doc = buildCoachExamReviewDoc({
    record: SAMPLE_RECORD,
    questions: SAMPLE_QUESTIONS,
    answers: [0, 0, null], // q1 correct, q2 wrong + duda, q3 blank
    dudas: [false, true, false],
    ownerId: 'uid_athlete_123',
    shareCode: 'cnp_0123456789abcdef',
  });

  assert.equal(doc.examId, 'sh_exam_001');
  assert.equal(doc.items.length, 3);
  assert.equal(doc.items[0].correctIdx, 0);
  assert.equal(doc.items[0].selectedIdx, 0);
  assert.equal(doc.items[0].isDuda, false);

  assert.equal(doc.items[1].correctIdx, 1);
  assert.equal(doc.items[1].selectedIdx, 0);
  assert.equal(doc.items[1].isDuda, true);

  assert.equal(doc.items[2].selectedIdx, -1);

  const counts = computeExamReviewCounts(doc.items);
  assert.deepEqual(counts, {
    all: 3,
    wrong: 1,
    duda: 1,
    blank: 1,
    correct: 1,
  });

  assert.equal(filterExamReviewItems(doc.items, 'wrong').length, 1);
  assert.equal(filterExamReviewItems(doc.items, 'wrong')[0].n, 2);
  assert.equal(filterExamReviewItems(doc.items, 'duda').length, 1);
  assert.equal(filterExamReviewItems(doc.items, 'duda')[0].n, 2);
  assert.equal(filterExamReviewItems(doc.items, 'blank').length, 1);
  assert.equal(filterExamReviewItems(doc.items, 'blank')[0].n, 3);
  assert.equal(filterExamReviewItems(doc.items, 'correct').length, 1);
  assert.equal(filterExamReviewItems(doc.items, 'correct')[0].n, 1);
});

test('sanitizes round-tripped exam review doc safely', () => {
  const doc = buildCoachExamReviewDoc({
    record: SAMPLE_RECORD,
    questions: SAMPLE_QUESTIONS,
    answers: [0, 0, null],
    dudas: [false, true, false],
    ownerId: 'uid_athlete_123',
    shareCode: 'cnp_0123456789abcdef',
  });

  const roundTripped = sanitizeCoachExamReviewDoc(JSON.parse(JSON.stringify(doc)));
  assert.ok(roundTripped);
  assert.equal(roundTripped.items.length, 3);
  assert.equal(roundTripped.dudaCount, 1);
  assert.equal(sanitizeCoachExamReviewDoc(null), null);
});

test('classifies historical summary vs pending sync vs network error cleanly', () => {
  assert.equal(
    classifyCoachExamReviewLoadResult({
      hasLocalDoc: false,
      hasRemoteDoc: true,
      testHasFullReview: false,
      fetchFailed: false,
    }),
    'ready'
  );
  assert.equal(
    classifyCoachExamReviewLoadResult({
      hasLocalDoc: true,
      hasRemoteDoc: false,
      testHasFullReview: true,
      fetchFailed: true,
    }),
    'ready'
  );
  // Historical exam before per-question storage -> never show scary sync error
  assert.equal(
    classifyCoachExamReviewLoadResult({
      hasLocalDoc: false,
      hasRemoteDoc: false,
      testHasFullReview: false,
      fetchFailed: false,
    }),
    'historical_summary'
  );
  assert.equal(
    classifyCoachExamReviewLoadResult({
      hasLocalDoc: false,
      hasRemoteDoc: false,
      testHasFullReview: undefined,
      fetchFailed: true,
    }),
    'historical_summary'
  );
  // New exam expecting full review
  assert.equal(
    classifyCoachExamReviewLoadResult({
      hasLocalDoc: false,
      hasRemoteDoc: false,
      testHasFullReview: true,
      fetchFailed: false,
    }),
    'pending_sync'
  );
  assert.equal(
    classifyCoachExamReviewLoadResult({
      hasLocalDoc: false,
      hasRemoteDoc: false,
      testHasFullReview: true,
      fetchFailed: true,
    }),
    'network_error'
  );
});

test('computes historical summary metrics including dudas delta, pace, and active blocks', () => {
  const metrics = computeHistoricalExamSummaryMetrics({
    total: 16,
    correct: 13,
    wrong: 3,
    blank: 0,
    score: 7.19,
    scoreNoDudas: 7.5,
    dudaCount: 1,
    timeSpent: 367,
    blockStats: {
      A: { c: 13, w: 3, b: 0, t: 16 },
      B: { c: 0, w: 0, b: 0, t: 0 },
      C: { c: 0, w: 0, b: 0, t: 0 },
    },
  });

  assert.equal(metrics.correctPct, 81);
  assert.equal(metrics.wrongPct, 19);
  assert.equal(metrics.blankPct, 0);
  assert.equal(metrics.answeredPct, 100);
  assert.equal(metrics.dudaDelta, -0.31);
  assert.equal(metrics.avgSecPerQuestion, 23);
  assert.equal(metrics.blocks.length, 1);
  assert.equal(metrics.blocks[0].key, 'A');
  assert.equal(metrics.blocks[0].accuracyPct, 81);
});
