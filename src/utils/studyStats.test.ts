import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyStudyExamType,
  computeGeneralSimulacroStats,
  isGeneral100Simulacro,
  splitCoachTestsByExamType,
} from './studyStats';

test('isGeneral100Simulacro accepts only 100+ question general simulacros and excludes topic/block/fallos tests', () => {
  assert.equal(
    isGeneral100Simulacro({
      label: 'Simulacro General (100 preg.)',
      mode: 'simulacro',
      total: 100,
      score: 7.4,
    }),
    true
  );

  assert.equal(
    isGeneral100Simulacro({
      label: 'Examen Oficial 100 preguntas',
      mode: 'estudio',
      total: 100,
      score: 6.8,
    }),
    true
  );

  // Exclude <100 questions
  assert.equal(
    isGeneral100Simulacro({
      label: 'Simulacro General (50 preg.)',
      mode: 'simulacro',
      total: 50,
      score: 8.5,
    }),
    false
  );

  // Exclude topic tests even if >=100 questions
  assert.equal(
    isGeneral100Simulacro({
      label: 'Tema 14 · Seguridad Ciudadana',
      mode: 'simulacro',
      total: 100,
      score: 9.2,
    }),
    false
  );

  assert.equal(
    isGeneral100Simulacro({
      label: 'Test por temas (T1, T4)',
      mode: 'simulacro',
      total: 100,
      score: 8.9,
    }),
    false
  );

  assert.equal(
    isGeneral100Simulacro({
      label: 'Bloque A · Jurídicas',
      mode: 'simulacro',
      total: 100,
      score: 8.0,
    }),
    false
  );

  assert.equal(
    isGeneral100Simulacro({
      label: 'Repaso de fallos',
      mode: 'simulacro',
      total: 100,
      score: 9.5,
    }),
    false
  );
});

test('computeGeneralSimulacroStats computes average, best, and passed count strictly from 100q general simulacros', () => {
  const history = [
    { label: 'Tema 4 · Unión Europea', mode: 'estudio', total: 30, score: 9.8 },
    { label: 'Simulacro General (100 preg.)', mode: 'simulacro', total: 100, score: 6.4 },
    { label: 'Test por temas (T14)', mode: 'simulacro', total: 40, score: 9.5 },
    { label: 'Simulacro General Oficial', mode: 'simulacro', total: 100, score: 7.6 },
  ];

  const stats = computeGeneralSimulacroStats(history, 7.05);
  assert.equal(stats.generalCount, 2);
  assert.equal(stats.topicTestsCount, 2);
  assert.equal(stats.totalTestsCount, 4);
  assert.equal(stats.avgScore, 7.0);
  assert.equal(stats.bestScore, 7.6);
  assert.equal(stats.passedCount, 1);

  // When only topic tests exist, avgScore must be 0 and generalCount 0
  const onlyTopic = computeGeneralSimulacroStats([history[0], history[2]], 7.05);
  assert.equal(onlyTopic.generalCount, 0);
  assert.equal(onlyTopic.topicTestsCount, 2);
  assert.equal(onlyTopic.avgScore, 0);
  assert.equal(onlyTopic.bestScore, 0);
});

test('classifyStudyExamType and splitCoachTestsByExamType strictly separate SIMULACRO_100 and TEST_TEMA without mixing', () => {
  assert.equal(
    classifyStudyExamType({
      label: 'Simulacro Oficial #3',
      mode: 'simulacro',
      total: 100,
      score: 7.8,
    }),
    'SIMULACRO_100'
  );
  assert.equal(
    classifyStudyExamType({
      label: 'Tema 8 · Derecho Penal',
      mode: 'estudio',
      total: 30,
      score: 8.6,
    }),
    'TEST_TEMA'
  );
  // Explicit examType always wins
  assert.equal(
    classifyStudyExamType({
      label: 'Prueba personalizada',
      examType: 'SIMULACRO_100',
      total: 100,
      score: 7.5,
    }),
    'SIMULACRO_100'
  );
  assert.equal(
    classifyStudyExamType({
      label: 'Simulacro General',
      examType: 'TEST_TEMA',
      total: 100,
      score: 9.0,
    }),
    'TEST_TEMA'
  );

  const mixed = [
    { date: '2026-11-28', label: 'Simulacro General #1', examType: 'SIMULACRO_100' as const, total: 100, correct: 78, score: 7.4 },
    { date: '2026-11-29', label: 'Tema 14 · Seguridad Ciudadana', examType: 'TEST_TEMA' as const, total: 30, correct: 27, score: 8.8 },
    { date: '2026-12-01', label: 'Simulacro General #2', examType: 'SIMULACRO_100' as const, total: 100, correct: 82, score: 7.9 },
    { date: '2026-12-02', label: 'Bloque B · Ciencias Sociales', examType: 'TEST_TEMA' as const, total: 40, correct: 34, score: 8.1 },
  ];

  const { simulacros100, topicTests } = splitCoachTestsByExamType(mixed);
  assert.equal(simulacros100.length, 2);
  assert.equal(topicTests.length, 2);
  assert.ok(simulacros100.every((t) => t.examType === 'SIMULACRO_100'));
  assert.ok(topicTests.every((t) => t.examType === 'TEST_TEMA'));
});
