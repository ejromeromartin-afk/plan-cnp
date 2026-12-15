import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAppleSplitRows,
  buildTelemetryWaveSeries,
  computeTotalKcal,
  describeEffortRpe,
  extractNoteTelemetry,
  formatAppleDateEs,
  formatAppleHMS,
  formatAppleKm,
  formatApplePace,
  parseSplitSeconds,
  resolveSourceLabel,
} from './workoutFitnessCard';

test('formatAppleDateEs formats Spanish Apple Fitness short date', () => {
  assert.equal(formatAppleDateEs('2026-12-14'), 'lun, 14 dic');
  assert.equal(formatAppleDateEs('2026-05-12'), 'mar, 12 may');
});

test('formatAppleHMS, formatApplePace, and formatAppleKm format Apple Fitness units', () => {
  assert.equal(formatAppleHMS(1583), '0:26:23');
  assert.equal(formatAppleHMS(3665), '1:01:05');
  assert.equal(formatApplePace(316), `5'16" /KM`);
  assert.equal(formatAppleKm(5), '5,00 KM');
});

test('describeEffortRpe maps RPE 1-10 to Spanish effort label and signal bars', () => {
  assert.deepEqual(describeEffortRpe(3), { rpe: 3, label: 'Suave', activeBars: 1 });
  assert.deepEqual(describeEffortRpe(6), { rpe: 6, label: 'Moderado', activeBars: 2 });
  assert.deepEqual(describeEffortRpe(8), { rpe: 8, label: 'Intenso', activeBars: 3 });
  assert.deepEqual(describeEffortRpe(10), { rpe: 10, label: 'Máximo', activeBars: 4 });
});

test('parseSplitSeconds & buildAppleSplitRows build clean 1 km split rows', () => {
  assert.equal(parseSplitSeconds(`5'09"`), 309);
  assert.equal(parseSplitSeconds('Km 2: 5:25/km'), 325);

  const rows = buildAppleSplitRows({
    splits: [`5'09"`, `5'25"`, `5'06"`],
    avgPaceSecPerKm: 313,
    avgHr: 169,
    cadenceSpm: 170,
  });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].kmLabel, '1');
  assert.equal(rows[0].timeText, '05:09');
  assert.equal(rows[0].paceText, `5'09" /KM`);
  assert.ok(rows[0].hrText.endsWith('LPM'));
  assert.ok(rows[0].extraText.endsWith('PPM'));
});

test('extractNoteTelemetry parses app source, elevation, maxHr, and exercises', () => {
  const meta = extractNoteTelemetry(
    'App: Garmin Connect · Desnivel +40 m · FC máx: 180 lpm · Ejercicios: Dominadas 4x8; Press banca 4x8 @ 70kg'
  );
  assert.equal(meta.appSource, 'Garmin Connect');
  assert.equal(meta.elevationGainM, 40);
  assert.equal(meta.maxHr, 180);
  assert.deepEqual(meta.exercises, ['Dominadas 4x8', 'Press banca 4x8 @ 70kg']);
  assert.equal(resolveSourceLabel('apple_watch_import', undefined, 'App: Strava · genial'), 'Strava');
});

test('buildTelemetryWaveSeries produces bounded normalized series and computeTotalKcal adds basal', () => {
  const bars = buildTelemetryWaveSeries(48, 5, 'pace', [309, 325, 306]);
  assert.equal(bars.length, 48);
  assert.ok(bars.every((v) => v >= 0.14 && v <= 0.98));

  const hrDots = buildTelemetryWaveSeries(50, 5, 'hr');
  assert.equal(hrDots.length, 50);
  assert.ok(hrDots[hrDots.length - 1] > hrDots[0]);

  assert.equal(computeTotalKcal(410, 1583), 448);
});
