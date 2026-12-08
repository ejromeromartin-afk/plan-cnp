import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseReauditResultsJson,
  splitBatchInHalf,
} from './reauditJsonParser.ts';

test('parseReauditResultsJson parses standard { results } object, fenced markdown, and direct array', () => {
  const standard = JSON.stringify({ results: [{ id: 'q1' }, { id: 'q2' }] });
  assert.deepEqual(parseReauditResultsJson(standard), [{ id: 'q1' }, { id: 'q2' }]);

  const fenced = '```json\n{"results":[{"id":"q3"}]}\n```';
  assert.deepEqual(parseReauditResultsJson(fenced), [{ id: 'q3' }]);

  const withPrefix = 'Aquí tienes el resultado:\n[{"id":"q4"}]\nFin.';
  assert.deepEqual(parseReauditResultsJson(withPrefix), [{ id: 'q4' }]);
});

test('parseReauditResultsJson throws cleanly on truncated or empty output', () => {
  assert.throws(() => parseReauditResultsJson(''));
  assert.throws(() => parseReauditResultsJson('{"results":[{"id":"q1","retroalimentacion":"cortado'));
});

test('splitBatchInHalf splits 15 into 8 + 7 cleanly', () => {
  const arr = Array.from({ length: 15 }, (_, i) => i + 1);
  const [a, b] = splitBatchInHalf(arr);
  assert.equal(a.length, 8);
  assert.equal(b.length, 7);
  assert.deepEqual([...a, ...b], arr);
});
