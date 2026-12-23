import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnswersFromManualFailedAndBlank,
  buildPaperSimulacroExamReviewDoc,
  cycleA9Answer,
  gradeA9AgainstSimulacro,
  parseGeminiA9Json,
  parseQuestionNumberList,
  sanitizeA9StoredDetails,
  type AnswerChoice,
} from './answerSheetA9.ts';
import type { PaperSimulacroPack, PaperSimulacroQuestion } from './paperSimulacroBuilder.ts';

function makeMockPack(count = 10): PaperSimulacroPack {
  const questions: PaperSimulacroQuestion[] = Array.from({ length: count }, (_, idx) => {
    const correctIndex = (idx % 3) as 0 | 1 | 2;
    const correctLetter = (['A', 'B', 'C'] as const)[correctIndex];
    const tema = idx < 4 ? 1 : idx < 7 ? 18 : 39;
    const boeBlock = tema <= 26 ? 'A' : tema <= 35 ? 'B' : 'C';
    return {
      number: idx + 1,
      id: `mock_q_${idx + 1}`,
      bloque: 'TEORIA',
      boeBlock,
      tema,
      enunciado: `Enunciado de prueba pregunta ${idx + 1}`,
      opciones: [
        { texto: `Opción A ${idx + 1}`, esCorrecta: correctIndex === 0 },
        { texto: `Opción B ${idx + 1}`, esCorrecta: correctIndex === 1 },
        { texto: `Opción C ${idx + 1}`, esCorrecta: correctIndex === 2 },
      ],
      permitirBarajado: true,
      correctIndex,
      correctLetter,
      retroalimentacion: `Referencia ${idx + 1}`,
      actualizadaBOE: true,
      origen: 'TEST',
    };
  });

  return {
    examCode: 'Edupol sim-test',
    modelo: 'A',
    scopeLabel: 'Test Simulacro',
    totalQuestions: count,
    uniqueQuestionsCount: count,
    cycledCount: 0,
    timeMinutes: 50,
    cutoff: 5,
    candidateName: 'Opositor',
    blockCounts: { A: 7, B: 0, C: 3 },
    topicDistribution: {
      distinctTopicsCount: 3,
      totalOfficialTopics: 45,
      maxPerTopic: 4,
      maxTopicNumber: 1,
      armasCount: 0,
      perTopicCounts: { 1: 4, 18: 3, 39: 3 },
      excludedNonTeoriaCount: 0,
      availableTeoriaCount: count,
      exceededOfficialCap: false,
      insufficientTeoriaPool: false,
      warningMessage: null,
    },
    questions,
  };
}

describe('answerSheetA9 utilities', () => {
  it('cycles A9 answers null -> A -> B -> C -> null', () => {
    assert.equal(cycleA9Answer(null), 'A');
    assert.equal(cycleA9Answer('A'), 'B');
    assert.equal(cycleA9Answer('B'), 'C');
    assert.equal(cycleA9Answer('C'), null);
  });

  it('parses structured Gemini JSON with answers map and doubtful numbers', () => {
    const raw = [
      '```json',
      JSON.stringify({
        answers: { '1': 'A', '2': 'b', '3': null, '4': 'C', '5': 'BLANCA' },
        doubtful: [2, 4, 999],
        note: 'Hoja clara salvo marcas suaves en 2 y 4',
      }),
      '```',
    ].join('\n');

    const res = parseGeminiA9Json(raw, 5, 'gemini-helium');
    assert.deepEqual(res.answers, ['A', 'B', null, 'C', null]);
    assert.deepEqual(res.doubtfulNumbers, [2, 4]);
    assert.equal(res.rawDetectedCount, 3);
    assert.equal(res.modelUsed, 'gemini-helium');
  });

  it('parses array format with per-item doubtful flag', () => {
    const raw = JSON.stringify({
      answers: [
        { n: 1, answer: 'A', doubtful: false },
        { n: 2, answer: 'C', doubtful: true },
        { n: 3, answer: null },
      ],
    });
    const res = parseGeminiA9Json(raw, 4);
    assert.deepEqual(res.answers, ['A', 'C', null, null]);
    assert.deepEqual(res.doubtfulNumbers, [2]);
  });

  it('grades A9 answers accurately, computes official CNP score, failed details, and sorted errorsByTopic', () => {
    const pack = makeMockPack(10);
    // Correct letters for idx 0..9: A, B, C, A, B, C, A, B, C, A
    const answers: AnswerChoice[] = [
      'A', // Q1 T1 correct
      'A', // Q2 T1 wrong (correct B)
      'A', // Q3 T1 wrong (correct C)
      null, // Q4 T1 blank
      'B', // Q5 T18 correct
      'A', // Q6 T18 wrong (correct C)
      'A', // Q7 T18 correct
      'B', // Q8 T39 correct
      null, // Q9 T39 blank
      'A', // Q10 T39 correct
    ];

    const summary = gradeA9AgainstSimulacro(answers, pack);
    assert.equal(summary.aciertos, 5);
    assert.equal(summary.fallos, 3);
    assert.equal(summary.blancas, 2);
    // (5 - 3/2) * 10 / 10 = 3.5
    assert.equal(summary.nota, 3.5);
    assert.equal(summary.failedQuestions.length, 3);
    assert.equal(summary.blankQuestions.length, 2);
    // Topic 1 has 2 errors, Topic 18 has 1 error -> sorted desc
    assert.equal(summary.errorsByTopic.length, 2);
    assert.equal(summary.errorsByTopic[0].tema, 1);
    assert.equal(summary.errorsByTopic[0].count, 2);
    assert.deepEqual(summary.errorsByTopic[0].questionNumbers, [2, 3]);
    assert.equal(summary.errorsByTopic[1].tema, 18);
    assert.equal(summary.errorsByTopic[1].count, 1);
  });

  it('parses manual failed/blank number lists including ranges and builds exact answer array', () => {
    const failed = parseQuestionNumberList('2, 4-5, 2, 150', 10);
    assert.deepEqual(failed, [2, 4, 5]);

    const pack = makeMockPack(10);
    const manualAnswers = buildAnswersFromManualFailedAndBlank([2, 6], [9, 10], pack);
    const summary = gradeA9AgainstSimulacro(manualAnswers, pack);
    assert.equal(summary.aciertos, 6);
    assert.equal(summary.fallos, 2);
    assert.equal(summary.blancas, 2);
    assert.deepEqual(
      summary.failedQuestions.map((f) => f.number),
      [2, 6]
    );
    assert.deepEqual(
      summary.blankQuestions.map((b) => b.number),
      [9, 10]
    );
  });

  it('builds a CoachExamReviewDoc with answerSheetImage and errorsByTopic for Preparador view', () => {
    const pack = makeMockPack(5);
    const answers: AnswerChoice[] = ['A', 'C', 'C', null, 'B'];
    const summary = gradeA9AgainstSimulacro(answers, pack);
    const review = buildPaperSimulacroExamReviewDoc({
      examId: 'sh_pdfsim_1',
      ownerId: 'uid_1',
      shareCode: 'CODE123',
      date: '2026-12-23',
      label: 'Simulacro Oficial #2',
      pack,
      answers,
      summary,
      answerSheetImage: 'data:image/jpeg;base64,/9j/test',
      reportId: 'rep_abc123',
      notes: 'Fallos en Tema 1',
    });

    assert.equal(review.items.length, 5);
    assert.equal(review.items[1].selectedIdx, 2);
    assert.equal(review.items[3].selectedIdx, -1);
    assert.equal(review.answerSheetImage, 'data:image/jpeg;base64,/9j/test');
    assert.equal(review.reportId, 'rep_abc123');
    assert.equal(review.errorsByTopic?.[0].tema, 1);
  });

  it('sanitizes A9 stored details safely within size bounds', () => {
    const clean = sanitizeA9StoredDetails({
      answerSheetImage: 'not-a-data-url',
      failedQuestions: [
        {
          number: 5,
          tema: 12,
          bloque: 'A',
          stem: 'Pregunta 5',
          options: ['Op A', 'Op B', 'Op C'],
          userAnswer: 'B',
          correctAnswer: 'A',
        },
      ],
    });
    assert.equal(clean.answerSheetImage, undefined);
    assert.equal(clean.failedQuestions.length, 1);
    assert.equal(clean.failedQuestions[0].userAnswer, 'B');
  });
});
