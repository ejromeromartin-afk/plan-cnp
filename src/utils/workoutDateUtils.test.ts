import test from 'node:test';
import assert from 'node:assert/strict';
import type { WorkoutLog } from '../types/training';
import {
  applyWorkoutDateChange,
  formatWeekdayShortDateES,
  isValidIsoCalendarDate,
  shiftIsoCalendarDate,
} from './workoutDateUtils';

function makeLog(overrides: Partial<WorkoutLog>): WorkoutLog {
  return {
    id: 'wl_1',
    userId: 'u1',
    date: '2026-12-15',
    dayKey: 'martes',
    modality: 'run',
    title: 'Correr al aire libre',
    location: 'Paterna',
    durationMin: 26,
    estimatedKcalBurn: 410,
    distanceKm: 5,
    avgPaceSecPerKm: 316,
    cadenceSpm: 170,
    avgHr: 169,
    splits: ["5'09\""],
    pullupsTotal: 0,
    totalSets: 0,
    effortRpe: 6,
    shoulderStatus: 'ok',
    lumbarStatus: 'ok',
    sensations: [],
    notes: '',
    source: 'apple_watch_import',
    ...overrides,
  };
}

test('isValidIsoCalendarDate validates real calendar dates and rejects impossible ones', () => {
  assert.equal(isValidIsoCalendarDate('2026-12-14'), true);
  assert.equal(isValidIsoCalendarDate('2028-02-29'), true);
  assert.equal(isValidIsoCalendarDate('2026-02-29'), false);
  assert.equal(isValidIsoCalendarDate('2026-02-30'), false);
  assert.equal(isValidIsoCalendarDate('14-12-2026'), false);
  assert.equal(isValidIsoCalendarDate(''), false);
});

test('shiftIsoCalendarDate handles month and year boundaries cleanly', () => {
  assert.equal(shiftIsoCalendarDate('2026-12-15', -1), '2026-12-14');
  assert.equal(shiftIsoCalendarDate('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftIsoCalendarDate('2026-01-01', -1), '2025-12-31');
});

test('formatWeekdayShortDateES formats weekday and DD/MM/YYYY in Spanish', () => {
  assert.equal(formatWeekdayShortDateES('2026-12-14'), 'Lun 14/12/2026');
  assert.equal(formatWeekdayShortDateES('2026-12-15'), 'Mar 15/12/2026');
});

test('applyWorkoutDateChange updates date, recalculates dayKey, and re-sorts newest first', () => {
  const logs = [
    makeLog({ id: 'wl_today', date: '2026-12-15', dayKey: 'martes', title: 'Entreno subido hoy' }),
    makeLog({ id: 'wl_prev', date: '2026-12-14', dayKey: 'lunes', title: 'Fuerza lunes' }),
  ];

  const res = applyWorkoutDateChange(logs, 'wl_today', '2026-12-13');
  assert.ok(res);
  assert.equal(res.updatedLog.date, '2026-12-13');
  assert.equal(res.updatedLog.dayKey, 'domingo');
  assert.deepEqual(
    res.nextLogs.map((l) => l.id),
    ['wl_prev', 'wl_today']
  );

  // Moving to same date is a no-op
  assert.equal(applyWorkoutDateChange(logs, 'wl_today', '2026-12-15'), null);
  // Invalid date returns null
  assert.equal(applyWorkoutDateChange(logs, 'wl_today', '2026-02-30'), null);
  // Unknown ID returns null
  assert.equal(applyWorkoutDateChange(logs, 'wl_missing', '2026-12-10'), null);
});
