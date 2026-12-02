import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatPace,
  formatClock,
  parseDurationToSeconds,
  calculatePaceSecPerKm,
  haversineDistanceKm,
  estimateWorkoutKcal,
  project1000mSeconds,
  sanitizeWorkoutLogPayload,
  buildWorkoutSummaryText,
} from './trainingMath';

test('formatPace formats athletic pace correctly', () => {
  assert.equal(formatPace(330), `5'30"/km`);
  assert.equal(formatPace(359), `5'59"/km`);
  assert.equal(formatPace(200), `3'20"/km`);
  assert.equal(formatPace(0), '—');
});

test('formatClock handles minutes and hours with leading zeroes', () => {
  assert.equal(formatClock(90), '01:30');
  assert.equal(formatClock(1661), '27:41');
  assert.equal(formatClock(3665), '1:01:05');
});

test('parseDurationToSeconds parses valid MM:SS, H:MM:SS, and rejects invalid strings', () => {
  assert.equal(parseDurationToSeconds('27:41'), 1661);
  assert.equal(parseDurationToSeconds('42:05'), 2525);
  assert.equal(parseDurationToSeconds('1:05:10'), 3910);
  assert.equal(parseDurationToSeconds(''), null);
  assert.equal(parseDurationToSeconds('12:75'), null);
  assert.equal(parseDurationToSeconds('abc'), null);
});

test('calculatePaceSecPerKm matches Edu real Turia runs', () => {
  // 5.03 km in 27:41 (1661s) -> 330 s/km (5'30"/km)
  assert.equal(calculatePaceSecPerKm(5.03, 1661), 330);
  // 7.02 km in 42:05 (2525s) -> 360 s/km (6'00"/km)
  assert.equal(calculatePaceSecPerKm(7.02, 2525), 360);
});

test('haversineDistanceKm computes realistic Valencia Turia segment distance', () => {
  // ~1 km span along Jardin del Turia
  const dist = haversineDistanceKm(39.4775, -0.3865, 39.4775, -0.3749);
  assert.ok(dist > 0.9 && dist < 1.1, `Expected ~1km, got ${dist}`);
});

test('estimateWorkoutKcal calculates realistic running, strength, and recovery expenditure', () => {
  const runKcal = estimateWorkoutKcal({ modality: 'run', weightKg: 90.5, durationMin: 42, distanceKm: 7.02 });
  assert.ok(runKcal >= 630 && runKcal <= 680, `Expected ~654 kcal, got ${runKcal}`);

  const gymKcal = estimateWorkoutKcal({ modality: 'strength', weightKg: 90.5, durationMin: 55 });
  assert.ok(gymKcal >= 300 && gymKcal <= 360, `Expected ~328 kcal, got ${gymKcal}`);
});

test('project1000mSeconds gives realistic 1000m estimate from 5k run', () => {
  const proj = project1000mSeconds(5.03, 1661);
  assert.ok(proj !== null && proj >= 280 && proj <= 320, `Expected ~300s, got ${proj}`);
});

test('sanitizeWorkoutLogPayload enforces all Firestore blueprint boundaries', () => {
  const sanitized = sanitizeWorkoutLogPayload({
    userId: 'user_123!@#',
    date: 'invalid',
    dayKey: 'lunes',
    modality: 'run',
    title: 'A'.repeat(200),
    location: 'Turia',
    durationMin: 999,
    estimatedKcalBurn: -20,
    distanceKm: 7.0234,
    avgPaceSecPerKm: 359,
    cadenceSpm: 169,
    avgHr: 155,
    splits: Array.from({ length: 40 }, (_, i) => `5'${String(i).padStart(2, '0')}"`),
    pullupsTotal: 0,
    totalSets: 0,
    effortRpe: 12,
    shoulderStatus: 'ok',
    lumbarStatus: 'ok',
    sensations: Array.from({ length: 15 }, (_, i) => `Tag ${i}`),
    notes: 'X'.repeat(900),
    source: 'apple_watch_import',
  });

  assert.equal(sanitized.userId, 'user_123');
  assert.match(sanitized.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(sanitized.title.length, 120);
  assert.equal(sanitized.durationMin, 600);
  assert.equal(sanitized.estimatedKcalBurn, 0);
  assert.equal(sanitized.distanceKm, 7.02);
  assert.equal(sanitized.splits.length, 30);
  assert.equal(sanitized.sensations.length, 10);
  assert.equal(sanitized.effortRpe, 10);
  assert.equal(sanitized.notes.length, 600);
});

test('buildWorkoutSummaryText formats run summary cleanly', () => {
  const text = buildWorkoutSummaryText({
    id: 't1',
    userId: 'u1',
    date: '2026-11-30',
    dayKey: 'lunes',
    modality: 'run',
    title: 'Tirada Larga Turia',
    location: 'Antiguo Cauce del Río Turia',
    durationMin: 42,
    estimatedKcalBurn: 640,
    distanceKm: 7.02,
    avgPaceSecPerKm: 359,
    cadenceSpm: 169,
    avgHr: 0,
    splits: ["6'02\"", "6'14\""],
    pullupsTotal: 0,
    totalSets: 0,
    effortRpe: 7,
    shoulderStatus: 'ok',
    lumbarStatus: 'ok',
    sensations: ['Piernas frescas'],
    notes: 'Controlada',
    source: 'seed',
  });
  assert.ok(text.includes('7.02 km'));
  assert.ok(text.includes(`5'59"/km`));
  assert.ok(text.includes('169 ppm'));
});
