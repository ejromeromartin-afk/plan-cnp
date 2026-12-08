import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePsicoTest, PSICO_QUESTION_BANK } from '../data/psicosData';

test('PSICO_QUESTION_BANK contains 32 well-formed 4-option items across all 4 categories', () => {
  assert.equal(PSICO_QUESTION_BANK.length, 32);
  const categories = new Set(PSICO_QUESTION_BANK.map((q) => q.category));
  assert.deepEqual(
    Array.from(categories).sort(),
    ['atencion', 'logica', 'numerico', 'verbal']
  );
  for (const q of PSICO_QUESTION_BANK) {
    assert.equal(q.options.length, 4);
    assert.ok(q.correct >= 0 && q.correct <= 3);
    assert.ok(q.prompt.trim().length > 5);
    assert.ok(q.explanation.trim().length > 5);
  }
});

test('evaluatePsicoTest applies official CNP 4-option penalty formula [A - E/3] * 10 / P', () => {
  const subset = PSICO_QUESTION_BANK.slice(0, 10);
  // 7 correct, 3 wrong => net = 7 - 3/3 = 6 => score = 6.00
  const answers = subset.map((q, idx) => (idx < 7 ? q.correct : ((q.correct + 1) % 4)));
  const res = evaluatePsicoTest({
    questions: subset,
    answers,
    label: 'Ómnibus 10',
    category: 'omnibus',
    timeSpentSec: 185,
    dateIso: '2026-12-04',
  });

  assert.equal(res.correct, 7);
  assert.equal(res.wrong, 3);
  assert.equal(res.blank, 0);
  assert.equal(res.score, 6);
  assert.equal(res.timeSpentSec, 185);
});

test('evaluatePsicoTest clamps negative scores to 0.00', () => {
  const subset = PSICO_QUESTION_BANK.slice(0, 4);
  const answers = subset.map((q) => (q.correct + 1) % 4);
  const res = evaluatePsicoTest({
    questions: subset,
    answers,
    label: 'Test fallado',
    category: 'logica',
    timeSpentSec: 60,
    dateIso: '2026-12-04',
  });
  assert.equal(res.score, 0);
  assert.equal(res.wrong, 4);
});
