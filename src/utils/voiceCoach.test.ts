import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildIntervalRepFeedback,
  buildPaceTrendAnnouncement,
  buildRestCountdownCue,
  buildRollingPaceCheckAnnouncement,
  buildWarmupCountdownCue,
  formatDurationSpoken,
  formatPaceSpoken,
} from './voiceCoach.ts';

test('formatPaceSpoken and formatDurationSpoken produce natural Spanish phrases', () => {
  assert.equal(formatPaceSpoken(300), '5 minutos exactos por kilómetro');
  assert.equal(formatPaceSpoken(295), '4 55 por kilómetro');
  assert.equal(formatDurationSpoken(45), '45 segundos');
  assert.equal(formatDurationSpoken(102), '1 minuto 42 segundos');
});

test('buildPaceTrendAnnouncement alerts when slowing down or speeding up', () => {
  const slower = buildPaceTrendAnnouncement({
    kmNumber: 3,
    splitSec: 325,
    avgPaceSec: 315,
    prevSplitSec: 310,
  });
  assert.equal(slower.trend, 'slower');
  assert.match(slower.text, /bajando el ritmo/i);
  assert.match(slower.text, /15 segundos más lento/i);

  const faster = buildPaceTrendAnnouncement({
    kmNumber: 4,
    splitSec: 298,
    avgPaceSec: 310,
    prevSplitSec: 312,
  });
  assert.equal(faster.trend, 'faster');
  assert.match(faster.text, /subiendo el ritmo/i);

  const steady = buildPaceTrendAnnouncement({
    kmNumber: 2,
    splitSec: 312,
    avgPaceSec: 311,
    prevSplitSec: 310,
  });
  assert.equal(steady.trend, 'steady');
  assert.match(steady.text, /estable/i);
});

test('buildRollingPaceCheckAnnouncement detects mid-km slowdown and speedup', () => {
  const res = buildRollingPaceCheckAnnouncement({ currentPaceSec: 330, avgPaceSec: 315 });
  assert.equal(res.trend, 'slower');
  assert.match(res.text, /bajando el ritmo/i);
});

test('buildIntervalRepFeedback evaluates target time zone', () => {
  const ok = buildIntervalRepFeedback({
    repNumber: 2,
    totalReps: 6,
    repSec: 102,
    targetMinSec: 100,
    targetMaxSec: 105,
  });
  assert.match(ok, /En zona objetivo/i);
});

test('buildWarmupCountdownCue and buildRestCountdownCue fire on expected seconds', () => {
  assert.equal(buildWarmupCountdownCue(30), '30 segundos');
  assert.equal(buildWarmupCountdownCue(15), 'Quince segundos');
  assert.equal(buildWarmupCountdownCue(5), '5');
  assert.equal(buildWarmupCountdownCue(0), 'Tiempo');
  assert.equal(buildWarmupCountdownCue(22), null);

  assert.equal(buildRestCountdownCue(10), 'Diez segundos, prepárate');
  assert.equal(buildRestCountdownCue(0, 'Salida Serie 2'), 'Tiempo. Salida Serie 2');
});
