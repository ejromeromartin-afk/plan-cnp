import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatEdupolSimCode,
  formatExamCodeFilenameSlug,
  getNextPrintableSimNumber,
  mergePrintableSimCounter,
  nextSimNumberToLastUsedCounter,
  resolvePrintableModelLetter,
  sanitizePrintableSimCounter,
} from './printableSimCounter';

test('sanitizePrintableSimCounter clamps negative, NaN, float, and oversized values safely', () => {
  assert.equal(sanitizePrintableSimCounter(undefined), 0);
  assert.equal(sanitizePrintableSimCounter(null), 0);
  assert.equal(sanitizePrintableSimCounter(-5), 0);
  assert.equal(sanitizePrintableSimCounter('abc'), 0);
  assert.equal(sanitizePrintableSimCounter(4.9), 4);
  assert.equal(sanitizePrintableSimCounter('12'), 12);
  assert.equal(sanitizePrintableSimCounter(9999999), 100000);
});

test('getNextPrintableSimNumber and formatEdupolSimCode increment correlatively from 1', () => {
  assert.equal(getNextPrintableSimNumber(0), 1);
  assert.equal(formatEdupolSimCode(getNextPrintableSimNumber(0)), 'Edupol sim-1');
  assert.equal(getNextPrintableSimNumber(1), 2);
  assert.equal(formatEdupolSimCode(getNextPrintableSimNumber(1)), 'Edupol sim-2');
  assert.equal(formatEdupolSimCode(44), 'Edupol sim-44');
  assert.equal(formatExamCodeFilenameSlug('Edupol sim-44'), 'Edupol_sim-44');
});

test('resolvePrintableModelLetter alternates A/B on odd/even numbers when enabled and respects manual selection otherwise', () => {
  assert.equal(resolvePrintableModelLetter('B', false, 1), 'B');
  assert.equal(resolvePrintableModelLetter('A', false, 2), 'A');
  assert.equal(resolvePrintableModelLetter('B', true, 1), 'A');
  assert.equal(resolvePrintableModelLetter('A', true, 2), 'B');
  assert.equal(resolvePrintableModelLetter('A', true, 3), 'A');
  assert.equal(resolvePrintableModelLetter('A', true, 4), 'B');
});

test('mergePrintableSimCounter keeps dirty local resets and otherwise preserves monotonic max', () => {
  assert.equal(mergePrintableSimCounter(0, 5, true), 0);
  assert.equal(mergePrintableSimCounter(3, 5, false), 5);
  assert.equal(mergePrintableSimCounter(7, 5, false), 7);
});

test('nextSimNumberToLastUsedCounter maps desired upcoming number to stored last-used counter', () => {
  assert.equal(nextSimNumberToLastUsedCounter(1), 0);
  assert.equal(nextSimNumberToLastUsedCounter(0), 0);
  assert.equal(nextSimNumberToLastUsedCounter(5), 4);
  assert.equal(formatEdupolSimCode(getNextPrintableSimNumber(nextSimNumberToLastUsedCounter(5))), 'Edupol sim-5');
});
