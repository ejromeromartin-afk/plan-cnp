import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptGpsPositionDelta,
  buildSeriesTargetPaceBand,
  evaluate100mSplit,
  evaluatePaceZone,
  formatTargetPaceBandLabel,
  parseTargetPaceBandSecPerKm,
  shiftTargetPaceBand,
} from './gpsPace100m';

test('parseTargetPaceBandSecPerKm parses ranges and single paces accurately', () => {
  assert.deepEqual(parseTargetPaceBandSecPerKm("4'10\"–4'22\"/km"), {
    minSecPerKm: 250,
    maxSecPerKm: 262,
  });
  assert.deepEqual(parseTargetPaceBandSecPerKm('< 3:20/km'), {
    minSecPerKm: 197,
    maxSecPerKm: 203,
  });
  assert.equal(formatTargetPaceBandLabel({ minSecPerKm: 250, maxSecPerKm: 262 }), "4'10\"–4'22\"/km");
  assert.equal(formatTargetPaceBandLabel({ minSecPerKm: 197, maxSecPerKm: 203 }), "3'20\"/km");
});

test('buildSeriesTargetPaceBand converts 400m split targets into sec/km band', () => {
  // 100s–105s for 400m => 250–263 s/km (4'10"–4'23"/km)
  const band = buildSeriesTargetPaceBand(100, 105, 400);
  assert.equal(band.minSecPerKm, 250);
  assert.equal(band.maxSecPerKm, 263);
});

test('acceptGpsPositionDelta rejects noisy accuracy, tiny jitter, and impossible teleport spikes', () => {
  assert.equal(acceptGpsPositionDelta({ accuracyM: 12, deltaMeters: 15, deltaSec: 3.5 }), true);
  assert.equal(acceptGpsPositionDelta({ accuracyM: 42, deltaMeters: 15, deltaSec: 3.5 }), false);
  assert.equal(acceptGpsPositionDelta({ accuracyM: 10, deltaMeters: 1.5, deltaSec: 1 }), false);
  assert.equal(acceptGpsPositionDelta({ accuracyM: 10, deltaMeters: 50, deltaSec: 2 }), false); // 25 m/s spike
});

test('evaluate100mSplit classifies above (faster), on_target, and below (slower) with exact Spanish cues', () => {
  const target = { minSecPerKm: 250, maxSecPerKm: 260 }; // 4'10"–4'20"/km

  // 100m in 24.0s => 240 s/km (4'00"/km) => 10s faster than 250 ("por encima")
  const fast = evaluate100mSplit({
    markNumber: 1,
    deltaMeters: 100,
    deltaSec: 24,
    cumulativeSec: 24,
    target,
  });
  assert.equal(fast.metersMark, 100);
  assert.equal(fast.paceSecPerKm, 240);
  assert.equal(fast.status, 'above');
  assert.equal(fast.deltaSecPerKm, 10);
  assert.match(fast.spokenText, /100 metros/i);
  assert.match(fast.spokenText, /por encima del objetivo/i);
  assert.match(fast.spokenText, /10 segundos más rápido/i);

  // 100m in 25.5s => 255 s/km (4'15"/km) => in zone
  const onZone = evaluate100mSplit({
    markNumber: 2,
    deltaMeters: 100,
    deltaSec: 25.5,
    cumulativeSec: 49.5,
    target,
  });
  assert.equal(onZone.metersMark, 200);
  assert.equal(onZone.status, 'on_target');
  assert.equal(onZone.deltaSecPerKm, 0);
  assert.match(onZone.spokenText, /200 metros/i);
  assert.match(onZone.spokenText, /en objetivo/i);

  // 100m in 27.2s => 272 s/km (4'32"/km) => 12s slower than 260 ("por debajo")
  const slow = evaluate100mSplit({
    markNumber: 3,
    deltaMeters: 100,
    deltaSec: 27.2,
    cumulativeSec: 76.7,
    target,
  });
  assert.equal(slow.metersMark, 300);
  assert.equal(slow.status, 'below');
  assert.equal(slow.deltaSecPerKm, -12);
  assert.match(slow.spokenText, /300 metros/i);
  assert.match(slow.spokenText, /por debajo del objetivo/i);
  assert.match(slow.spokenText, /12 segundos más lento/i);
});

test('shiftTargetPaceBand and evaluatePaceZone adjust targets cleanly', () => {
  const shifted = shiftTargetPaceBand({ minSecPerKm: 250, maxSecPerKm: 260 }, -10);
  assert.deepEqual(shifted, { minSecPerKm: 240, maxSecPerKm: 250 });
  assert.equal(evaluatePaceZone(245, shifted).status, 'on_target');
});
