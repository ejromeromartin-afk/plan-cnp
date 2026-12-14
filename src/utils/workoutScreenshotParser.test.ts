import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWorkoutLogFromParsed,
  extractJsonFromModelText,
  inferSafeImageMimeType,
  normalizeBase64ImagePayload,
  parseApiJsonSafely,
  sanitizeParsedWorkout,
} from './workoutScreenshotParser';

test('parseApiJsonSafely never throws on HTML 404/502/413 responses (fixes Safari pattern error)', () => {
  const html404 = parseApiJsonSafely('<!doctype html><html><body>Not Found</body></html>', 404);
  assert.equal(html404.ok, false);
  assert.equal(html404.data, null);
  assert.ok(html404.error && !html404.error.includes('expected pattern'));

  const html502 = parseApiJsonSafely('<html><body>502 Bad Gateway</body></html>', 502);
  assert.equal(html502.ok, false);
  assert.ok(html502.error && html502.error.includes('Reintentar'));

  const empty413 = parseApiJsonSafely('', 413);
  assert.equal(empty413.ok, false);
  assert.ok(empty413.error && empty413.error.toLowerCase().includes('pesa demasiado'));

  const validOk = parseApiJsonSafely('{"ok":true,"data":{"title":"Carrera 5k"}}', 200);
  assert.equal(validOk.ok, true);
  assert.deepEqual(validOk.data, { ok: true, data: { title: 'Carrera 5k' } });
});

test('inferSafeImageMimeType handles HEIC, HEIF, missing MIME, and aliases', () => {
  assert.equal(inferSafeImageMimeType('IMG_4021.HEIC', ''), 'image/heic');
  assert.equal(inferSafeImageMimeType('shot.heif', ''), 'image/heif');
  assert.equal(inferSafeImageMimeType('garmin.png', 'image/png'), 'image/png');
  assert.equal(inferSafeImageMimeType('strava.jpg', 'image/jpg'), 'image/jpeg');
  assert.equal(inferSafeImageMimeType('unknown', ''), 'image/jpeg');
});

test('normalizeBase64ImagePayload strips data URI header and whitespace', () => {
  assert.equal(
    normalizeBase64ImagePayload('data:image/jpeg;base64, /9j/4AAQ\nSkZJRg== '),
    '/9j/4AAQSkZJRg=='
  );
  assert.equal(normalizeBase64ImagePayload('  YWJj\r\nZGVm  '), 'YWJjZGVm');
});

test('extractJsonFromModelText handles fenced JSON and trailing commas', () => {
  const parsed = extractJsonFromModelText('```json\n{"modality":"strength","title":"Hevy Empuje",}\n```');
  assert.equal(parsed.modality, 'strength');
  assert.equal(parsed.title, 'Hevy Empuje');
});

test('sanitizeParsedWorkout & buildWorkoutLogFromParsed support strength apps (Hevy/Strong/Gym)', () => {
  const parsed = sanitizeParsedWorkout(
    {
      modality: 'strength',
      appSource: 'Hevy',
      activityType: 'Entrenamiento de fuerza',
      date: '2026-05-12',
      title: 'Torso + Dominadas',
      durationSec: 3420,
      avgHr: 128,
      activeKcal: 410,
      pullupsTotal: 34,
      totalSets: 18,
      exercisesSummary: ['Dominadas 4x8', 'Press banca 4x8 @ 70kg', 'Remo barra 4x10'],
      summaryNote: 'Volumen total 6.450 kg en 57 min',
    },
    '2026-05-12'
  );

  assert.equal(parsed.modality, 'strength');
  assert.equal(parsed.pullupsTotal, 34);
  assert.equal(parsed.totalSets, 18);

  const log = buildWorkoutLogFromParsed(parsed, {
    currentWeightKg: 88,
    fallbackDateIso: '2026-05-12',
  });

  assert.equal(log.modality, 'strength');
  assert.equal(log.durationMin, 57);
  assert.equal(log.estimatedKcalBurn, 410);
  assert.equal(log.pullupsTotal, 34);
  assert.equal(log.totalSets, 18);
  assert.equal(log.source, 'apple_watch_import');
  assert.ok(log.notes.includes('App: Hevy'));
  assert.ok(log.notes.includes('Dominadas 4x8'));
});

test('sanitizeParsedWorkout & buildWorkoutLogFromParsed derive pace for Garmin/Strava running screenshots', () => {
  const parsed = sanitizeParsedWorkout(
    {
      modality: 'run',
      appSource: 'Garmin Connect',
      activityType: 'Carrera exterior',
      date: '2026-05-11',
      title: 'Rodaje 8 km',
      distanceKm: 8.0,
      durationSec: 2400,
      avgPaceSecPerKm: 0,
      cadenceSpm: 174,
      avgHr: 158,
      maxHr: 176,
      activeKcal: 620,
      elevationGainM: 42,
      splits: ["5'02\"", "4'58\""],
      summaryNote: 'Ritmo muy constante',
    },
    '2026-05-11'
  );

  assert.equal(parsed.modality, 'run');
  assert.equal(parsed.avgPaceSecPerKm, 300);

  const log = buildWorkoutLogFromParsed(parsed, {
    currentWeightKg: 88,
    fallbackDateIso: '2026-05-11',
  });

  assert.equal(log.modality, 'run');
  assert.equal(log.distanceKm, 8);
  assert.equal(log.avgPaceSecPerKm, 300);
  assert.equal(log.cadenceSpm, 174);
  assert.equal(log.avgHr, 158);
  assert.equal(log.estimatedKcalBurn, 620);
  assert.ok(log.notes.includes('Garmin Connect'));
  assert.ok(log.notes.includes('Desnivel +42 m'));
});

test('sanitizeParsedWorkout supports swimming / recovery apps', () => {
  const parsed = sanitizeParsedWorkout(
    {
      modality: 'recovery',
      appSource: 'Samsung Health',
      activityType: 'Natación en piscina',
      date: '',
      title: 'Piscina 1.500 m',
      distanceKm: 1.5,
      durationSec: 2100,
      avgHr: 132,
      activeKcal: 340,
    },
    '2026-05-16'
  );

  assert.equal(parsed.modality, 'recovery');
  assert.equal(parsed.date, '2026-05-16');

  const log = buildWorkoutLogFromParsed(parsed, {
    currentWeightKg: 88,
    fallbackDateIso: '2026-05-16',
  });
  assert.equal(log.modality, 'recovery');
  assert.equal(log.durationMin, 35);
  assert.equal(log.distanceKm, 1.5);
  assert.equal(log.estimatedKcalBurn, 340);
});
