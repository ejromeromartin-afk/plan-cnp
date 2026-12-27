import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLockScreenTimerSnapshot,
  computeIntervalClockState,
  createSilentWavDataUri,
  formatTimerMMSS,
  parseActiveSeriesSession,
  serializeActiveSeriesSession,
  type ActiveSeriesTimerStorage,
} from './seriesTimerClock';

test('formatTimerMMSS formats seconds, minutes, and hours cleanly', () => {
  assert.equal(formatTimerMMSS(0), '00:00');
  assert.equal(formatTimerMMSS(9), '00:09');
  assert.equal(formatTimerMMSS(105), '01:45');
  assert.equal(formatTimerMMSS(3665), '1:01:05');
  assert.equal(formatTimerMMSS(-5), '00:00');
});

test('computeIntervalClockState stays drift-free across a 45s screen lock jump during running', () => {
  const start = 1_700_000_000_000;
  const after45s = start + 45_400;
  const res = computeIntervalClockState({
    phase: 'running',
    phaseStartedAtMs: start,
    restEndsAtMs: null,
    nowMs: after45s,
    fallbackElapsedSec: 2,
    fallbackRestLeftSec: 90,
  });

  assert.equal(res.elapsedSec, 45);
  assert.equal(res.restFinished, false);
});

test('computeIntervalClockState tracks exact recovery countdown and detects expiry while locked', () => {
  const now = 1_700_000_050_000;
  const midRest = computeIntervalClockState({
    phase: 'rest',
    phaseStartedAtMs: now - 30_000,
    restEndsAtMs: now + 59_200,
    nowMs: now,
    fallbackElapsedSec: 0,
    fallbackRestLeftSec: 90,
  });
  assert.equal(midRest.restLeftSec, 60);
  assert.equal(midRest.restFinished, false);

  const expiredRest = computeIntervalClockState({
    phase: 'rest',
    phaseStartedAtMs: now - 95_000,
    restEndsAtMs: now - 5_000,
    nowMs: now,
    fallbackElapsedSec: 0,
    fallbackRestLeftSec: 20,
  });
  assert.equal(expiredRest.restLeftSec, 0);
  assert.equal(expiredRest.restFinished, true);
});

test('buildLockScreenTimerSnapshot generates valid MediaSession positionState for series running even past target', () => {
  const snap = buildLockScreenTimerSnapshot({
    mode: 'series_running',
    secondsValue: 132, // Exceeds targetMaxSec 105
    totalSeconds: 105,
    repNumber: 3,
    totalReps: 6,
    distanceM: 400,
    targetMinSec: 100,
    targetMaxSec: 105,
  });

  assert.equal(snap.active, true);
  assert.match(snap.mediaTitle, /02:12/);
  assert.match(snap.mediaTitle, /Serie 3\/6/);
  assert.match(snap.notificationTitle, /02:12/);
  assert.equal(snap.notificationTag, 'plan-cnp-series-timer');
  // MediaSession.setPositionState throws TypeError if position > duration
  assert.ok(snap.positionState.position <= snap.positionState.duration);
  assert.equal(snap.positionState.position, 132);
  assert.ok(snap.positionState.duration >= 133);
});

test('buildLockScreenTimerSnapshot formats recovery countdown and progress accurately', () => {
  const snap = buildLockScreenTimerSnapshot({
    mode: 'series_rest',
    secondsValue: 30,
    totalSeconds: 90,
    repNumber: 4,
    totalReps: 6,
  });

  assert.match(snap.mediaTitle, /Descanso 00:30/);
  assert.match(snap.mediaTitle, /Serie 4\/6/);
  assert.equal(snap.positionState.duration, 90);
  assert.equal(snap.positionState.position, 60);
});

test('createSilentWavDataUri builds a valid RIFF WAVE PCM base64 data URI', () => {
  const uri = createSilentWavDataUri(1, 8000);
  assert.ok(uri.startsWith('data:audio/wav;base64,'));
  const raw = Buffer.from(uri.slice('data:audio/wav;base64,'.length), 'base64');
  assert.equal(raw.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(raw.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(raw.subarray(36, 40).toString('ascii'), 'data');
  assert.equal(raw.length, 44 + 8000);
  assert.equal(raw[44], 128); // 8-bit PCM silence midpoint
});

test('serializeActiveSeriesSession and parseActiveSeriesSession restore active session and reject stale/wrong-day data', () => {
  const now = 1_700_000_000_000;
  const sample: ActiveSeriesTimerStorage = {
    version: 1,
    dayKey: 'miercoles',
    phase: 'running',
    repIdx: 2,
    totalReps: 6,
    intervalDistM: 400,
    targetMinSec: 100,
    targetMaxSec: 105,
    targetRestSec: 90,
    splitsSec: [101, 103],
    phaseStartedAtMs: now - 15_000,
    restEndsAtMs: null,
    savedAtMs: now - 2_000,
  };

  const json = serializeActiveSeriesSession(sample);
  const restored = parseActiveSeriesSession(json, 'miercoles', now);
  assert.deepEqual(restored, sample);

  // Wrong day rejected
  assert.equal(parseActiveSeriesSession(json, 'lunes', now), null);

  // Stale (> 3 hours) rejected
  assert.equal(
    parseActiveSeriesSession(json, 'miercoles', now + 4 * 60 * 60 * 1000),
    null
  );
});
