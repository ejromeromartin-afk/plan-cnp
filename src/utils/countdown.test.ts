import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKOUT_COUNTDOWN_STEPS,
  classifyGpsAccuracy,
  computeSpeedKmh,
  computeTargetProgressPct,
  evaluateSplitStatus,
  formatSplitSeconds,
  getCountdownTotalDurationMs,
} from './countdown';

test('workout countdown follows exact PREPARADO -> 3 -> 2 -> 1 -> ¡YA! sequence', () => {
  assert.deepEqual(
    WORKOUT_COUNTDOWN_STEPS.map((s) => s.label),
    ['PREPARADO', '3', '2', '1', '¡YA!']
  );
  assert.equal(WORKOUT_COUNTDOWN_STEPS[0].tone, 'ready');
  assert.equal(WORKOUT_COUNTDOWN_STEPS[4].tone, 'go');
  assert.ok(getCountdownTotalDurationMs() >= 4000);
});

test('classifyGpsAccuracy classifies searching, excellent, good, fair, and weak signals', () => {
  assert.equal(classifyGpsAccuracy(null, false).quality, 'searching');
  assert.equal(classifyGpsAccuracy(null, true).label, 'Buscando satélite...');
  assert.equal(classifyGpsAccuracy(7, true).quality, 'excellent');
  assert.equal(classifyGpsAccuracy(7, true).bars, 4);
  assert.equal(classifyGpsAccuracy(16, true).quality, 'good');
  assert.equal(classifyGpsAccuracy(28, true).quality, 'fair');
  assert.equal(classifyGpsAccuracy(60, true).quality, 'weak');
  assert.equal(classifyGpsAccuracy(60, true).bars, 1);
});

test('computeSpeedKmh and computeTargetProgressPct calculate bounded metrics', () => {
  assert.equal(computeSpeedKmh(0, 120), 0);
  assert.equal(computeSpeedKmh(1, 300), 12);
  assert.equal(computeSpeedKmh(7.5, 2250), 12);
  assert.equal(computeTargetProgressPct(0, 7.5), 0);
  assert.equal(computeTargetProgressPct(3.75, 7.5), 50);
  assert.equal(computeTargetProgressPct(10, 7.5), 100);
});

test('evaluateSplitStatus and formatSplitSeconds classify splits cleanly', () => {
  assert.equal(evaluateSplitStatus(250, 265), 'faster');
  assert.equal(evaluateSplitStatus(263, 265), 'steady');
  assert.equal(evaluateSplitStatus(275, 265), 'slower');
  assert.equal(formatSplitSeconds(262), `4'22"`);
  assert.equal(formatSplitSeconds(78), `1'18"`);
});
