import test from 'node:test';
import assert from 'node:assert/strict';
import type { ActiveStudyQuiz, StudyQuestion } from '../types/study';
import { mergeDriveBankQuestions } from './driveAppsScriptBank';
import {
  applyQuestionTopicMove,
  applyQuestionUpdateToActiveQuiz,
  doesQuestionMatchQuizScope,
  formatQuestionDestinationLabel,
} from './quizQuestionReassign';

function makeQuestion(overrides: Partial<StudyQuestion> = {}): StudyQuestion {
  return {
    id: overrides.id ?? 'q_1',
    bloque: overrides.bloque ?? 'TEORIA',
    tema: overrides.tema !== undefined ? overrides.tema : 14,
    enunciado: overrides.enunciado ?? 'Pregunta de prueba sobre seguridad ciudadana.',
    opciones: overrides.opciones ?? [
      { texto: 'Opción A', esCorrecta: true },
      { texto: 'Opción B', esCorrecta: false },
      { texto: 'Opción C', esCorrecta: false },
    ],
    permitirBarajado: overrides.permitirBarajado ?? true,
    retroalimentacion: overrides.retroalimentacion ?? 'LO 4/2015',
    actualizadaBOE: overrides.actualizadaBOE ?? true,
    origen: overrides.origen ?? 'Drive: test.pdf',
    fuente: overrides.fuente ?? 'test.pdf',
    syncSource: overrides.syncSource ?? 'drive_apps_script',
  };
}

function makeQuiz(overrides: Partial<ActiveStudyQuiz> = {}): ActiveStudyQuiz {
  const questions = overrides.questions ?? [
    makeQuestion({ id: 'q_1', tema: 14 }),
    makeQuestion({ id: 'q_2', tema: 14, enunciado: 'Segunda pregunta del Tema 14.' }),
  ];
  return {
    questions,
    answers: overrides.answers ?? new Array<number | null>(questions.length).fill(null),
    dudas: overrides.dudas ?? new Array<boolean>(questions.length).fill(false),
    idx: overrides.idx ?? 0,
    mode: overrides.mode ?? 'simulacro',
    label: overrides.label ?? 'Tema 14',
    scope: overrides.scope ?? 'temas',
    targetBloque: overrides.targetBloque,
    targetTemas: overrides.targetTemas ?? [14],
    startTime: overrides.startTime ?? 1_700_000_000_000,
    timeLimitSec: overrides.timeLimitSec ?? 600,
    timeLeftSec: overrides.timeLeftSec ?? 540,
    finished: overrides.finished ?? false,
    result: overrides.result,
  };
}

test('doesQuestionMatchQuizScope distinguishes temas, bloque, and general scopes', () => {
  assert.equal(
    doesQuestionMatchQuizScope({ bloque: 'TEORIA', tema: 14 }, { scope: 'temas', targetTemas: [14] }),
    true
  );
  assert.equal(
    doesQuestionMatchQuizScope({ bloque: 'TEORIA', tema: 38 }, { scope: 'temas', targetTemas: [14] }),
    false
  );
  assert.equal(
    doesQuestionMatchQuizScope({ bloque: 'INGLES', tema: null }, { scope: 'temas', targetTemas: [14] }),
    false
  );
  // Tema 38 belongs to Bloque C, Tema 14 belongs to Bloque A
  assert.equal(
    doesQuestionMatchQuizScope({ bloque: 'TEORIA', tema: 14 }, { scope: 'bloque', targetBloque: 'A' }),
    true
  );
  assert.equal(
    doesQuestionMatchQuizScope({ bloque: 'TEORIA', tema: 38 }, { scope: 'bloque', targetBloque: 'A' }),
    false
  );
  assert.equal(
    doesQuestionMatchQuizScope({ bloque: 'TEORIA', tema: 38 }, { scope: 'general' }),
    true
  );
});

test('applyQuestionTopicMove updates TEORIA tema, syncs topicNumber/topicName, locks topic, and clears tema for INGLES/PSICOTECNICOS', () => {
  const orig = makeQuestion({ id: 'q_move', bloque: 'TEORIA', tema: 14 });
  const movedTopic = applyQuestionTopicMove(orig, { bloque: 'TEORIA', tema: 38 });
  assert.equal(movedTopic.bloque, 'TEORIA');
  assert.equal(movedTopic.tema, 38);
  assert.equal(movedTopic.topicNumber, 38);
  assert.ok(movedTopic.topicName && movedTopic.topicName.length > 0);
  assert.equal(movedTopic.topicLocked, true);
  assert.equal(movedTopic.id, orig.id);

  const movedUnclassified = applyQuestionTopicMove(orig, { bloque: 'TEORIA', tema: 0 });
  assert.equal(movedUnclassified.tema, 0);
  assert.equal(movedUnclassified.topicNumber, 0);
  assert.equal(movedUnclassified.topicLocked, true);
  assert.equal(formatQuestionDestinationLabel('TEORIA', 0), 'Sin clasificar / Revisar');

  const movedEnglish = applyQuestionTopicMove(orig, { bloque: 'INGLES', tema: 38 });
  assert.equal(movedEnglish.bloque, 'INGLES');
  assert.equal(movedEnglish.tema, null);
  assert.equal(movedEnglish.topicNumber, 0);
  assert.equal(movedEnglish.topicLocked, true);

  assert.match(formatQuestionDestinationLabel('TEORIA', 38), /Tema 38.*Bloque C/);
  assert.equal(formatQuestionDestinationLabel('INGLES', null), 'Inglés');
});

test('applyQuestionUpdateToActiveQuiz removes out-of-scope moved question cleanly and preserves answer alignment', () => {
  const quiz = makeQuiz({
    idx: 0,
    answers: [null, 2],
    dudas: [false, true],
    scope: 'temas',
    targetTemas: [14],
  });
  const moved = applyQuestionTopicMove(quiz.questions[0], { bloque: 'TEORIA', tema: 38 });

  const outcome = applyQuestionUpdateToActiveQuiz(quiz, moved, { removeIfOutOfScope: true });
  assert.equal(outcome.removedFromQuiz, true);
  assert.ok(outcome.nextQuiz);
  assert.equal(outcome.nextQuiz.questions.length, 1);
  assert.equal(outcome.nextQuiz.questions[0].id, 'q_2');
  assert.deepEqual(outcome.nextQuiz.answers, [2]);
  assert.deepEqual(outcome.nextQuiz.dudas, [true]);
  assert.equal(outcome.nextQuiz.idx, 0);
});

test('applyQuestionUpdateToActiveQuiz recalculates finished quiz score and blockStats while keeping original record id/date', () => {
  const q1 = makeQuestion({ id: 'q_1', tema: 14 }); // Bloque A, correct = 0
  const quiz = makeQuiz({
    questions: [q1],
    answers: [1], // User chose option B -> originally wrong
    dudas: [false],
    finished: true,
    result: {
      id: 'sh_original_123',
      date: '2026-05-01T10:00:00.000Z',
      label: 'Tema 14',
      mode: 'simulacro',
      total: 1,
      correct: 0,
      wrong: 1,
      blank: 0,
      score: 0,
      scoreNoDudas: 0,
      dudaCount: 0,
      dudaRight: 0,
      dudaWrong: 0,
      timeSpent: 42,
      blockStats: {
        A: { c: 0, w: 1, b: 0, t: 1 },
        B: { c: 0, w: 0, b: 0, t: 0 },
        C: { c: 0, w: 0, b: 0, t: 0 },
      },
    },
  });

  // User fixes the question on the review screen: correct answer is B AND it belongs to Tema 38 (Bloque C)
  const edited: StudyQuestion = {
    ...q1,
    tema: 38,
    opciones: [
      { texto: 'Opción A', esCorrecta: false },
      { texto: 'Opción B', esCorrecta: true },
      { texto: 'Opción C', esCorrecta: false },
    ],
  };

  const outcome = applyQuestionUpdateToActiveQuiz(quiz, edited);
  assert.equal(outcome.removedFromQuiz, false);
  assert.ok(outcome.nextQuiz?.result);
  assert.ok(outcome.recalculatedEval);
  assert.equal(outcome.nextQuiz.result.id, 'sh_original_123');
  assert.equal(outcome.nextQuiz.result.date, '2026-05-01T10:00:00.000Z');
  assert.equal(outcome.nextQuiz.result.score, 10);
  assert.equal(outcome.nextQuiz.result.correct, 1);
  assert.equal(outcome.nextQuiz.result.wrong, 0);
  assert.equal(outcome.nextQuiz.result.blockStats.A.t, 0);
  assert.equal(outcome.nextQuiz.result.blockStats.C.c, 1);
  assert.deepEqual(outcome.recalculatedEval.correctIds, ['q_1']);
  assert.deepEqual(outcome.recalculatedEval.wrongIds, []);
});

test('reassigned or edited local questions survive subsequent Google Drive bank merges by id', () => {
  const editedLocal = makeQuestion({
    id: 'drive_q_99',
    tema: 38,
    enunciado: 'Pregunta corregida localmente durante el test.',
  });
  const staleFromDrive = makeQuestion({
    id: 'drive_q_99',
    tema: 14,
    enunciado: 'Pregunta original sin corregir desde Drive.',
  });

  const merged = mergeDriveBankQuestions([editedLocal], [staleFromDrive]);
  assert.equal(merged.merged.length, 1);
  assert.equal(merged.merged[0].tema, 38);
  assert.equal(merged.merged[0].enunciado, 'Pregunta corregida localmente durante el test.');
});
