import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkoutLog } from '../types/training';
import {
  classifyRunEffortTier,
  computeRunningProgressSummary,
  computeWeightProgressSummary,
  isValidQualifyingRun,
} from './progressMetrics';

function makeRun(overrides: Partial<WorkoutLog>): WorkoutLog {
  return {
    id: overrides.id || 'run_1',
    userId: 'local',
    date: overrides.date || '2026-12-18',
    dayKey: 'viernes',
    modality: 'run',
    title: overrides.title || 'Tirada Larga Aeróbica',
    location: 'Turia',
    durationMin: 30,
    estimatedKcalBurn: 400,
    distanceKm: overrides.distanceKm ?? 5.0,
    avgPaceSecPerKm: overrides.avgPaceSecPerKm ?? 315, // 5'15"/km
    cadenceSpm: 170,
    avgHr: 155,
    splits: [],
    pullupsTotal: 0,
    totalSets: 0,
    effortRpe: overrides.effortRpe ?? 6,
    shoulderStatus: 'ok',
    lumbarStatus: 'ok',
    sensations: [],
    notes: '',
    source: 'manual',
    ...overrides,
  };
}

test('rejects impossible GPS/OCR pace outliers (< 2:30/km or > 10:00/km)', () => {
  const glitchRun = makeRun({
    id: 'glitch',
    title: 'Carrera importada corrupta',
    distanceKm: 2.0,
    avgPaceSecPerKm: 95, // 1'35"/km impossible glitch
    effortRpe: 7,
  });
  const normalRun = makeRun({
    id: 'normal',
    title: 'Test 1.000 m pista',
    distanceKm: 1.0,
    avgPaceSecPerKm: 225, // 3:45
    effortRpe: 9,
  });

  assert.equal(isValidQualifyingRun(glitchRun), false);
  assert.equal(isValidQualifyingRun(normalRun), true);

  const summary = computeRunningProgressSummary([glitchRun, normalRun], '2026-12-21');
  assert.equal(summary.ignoredOutliersCount, 1);
  assert.equal(summary.projected1000mSec, 225);
  assert.equal(summary.confidence, 'direct');
  assert.equal(summary.sourceRun?.id, 'normal');
});

test('prefers direct 1.000m test or high-effort series over easy aerobic jogs', () => {
  const easyJog = makeRun({
    id: 'easy_1',
    date: '2026-12-20',
    title: 'Tirada Larga Aeróbica',
    distanceKm: 5.0,
    avgPaceSecPerKm: 315, // 5'15"/km -> Riegel 4:46 (286s)
    effortRpe: 6,
  });
  const fastSeries = makeRun({
    id: 'series_1',
    date: '2026-12-14',
    title: 'Series pista ritmo fuerte',
    distanceKm: 2.0,
    avgPaceSecPerKm: 235, // 3'55"/km -> Riegel ~225s (3:45)
    effortRpe: 9,
  });

  assert.equal(classifyRunEffortTier(easyJog), 'easy_run');
  assert.equal(classifyRunEffortTier(fastSeries), 'high_effort');

  // Even though the easy jog is MORE RECENT, the high-effort session remains the projection source
  const summary = computeRunningProgressSummary([easyJog, fastSeries], '2026-12-21');
  assert.equal(summary.confidence, 'high_effort');
  assert.equal(summary.sourceRun?.id, 'series_1');
  assert.ok(summary.projected1000mSec !== null && summary.projected1000mSec < 235);
  assert.equal(summary.latestRun?.id, 'easy_1');
});

test('labels easy-run-only projections explicitly as conservative with source run', () => {
  const easyJog = makeRun({
    id: 'easy_only',
    date: '2026-12-20',
    title: 'Tirada Larga Aeróbica',
    distanceKm: 5.0,
    avgPaceSecPerKm: 315, // -> 286s = 4:46
    effortRpe: 6,
  });

  const summary = computeRunningProgressSummary([easyJog], '2026-12-21');
  assert.equal(summary.confidence, 'easy_run_conservative');
  assert.equal(summary.projected1000mSec, 286);
  assert.equal(summary.sourceRun?.title, 'Tirada Larga Aeróbica');
});

test('computes weight progress percentage, velocity, and ETA cleanly regardless of array order', () => {
  const summary = computeWeightProgressSummary(
    [
      { id: 'w1', userId: 'local', date: '2026-12-07', weightKg: 89.5, note: '' },
      { id: 'w2', userId: 'local', date: '2026-12-21', weightKg: 87.5, note: '' },
    ],
    { currentWeightKg: 87.5, targetWeightKg: 75.0 }
  );

  assert.equal(summary.latestWeight, 87.5);
  assert.equal(summary.prevWeightDelta, -2.0);
  assert.equal(summary.weeklyKgRate, -1);
  assert.equal(summary.etaWeeks, 13);
});
