import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDayHistoryEntry,
  computeScheduleMetrics,
  getDateIsoForCurrentWeekDay,
  trimDailyHistory,
} from './scheduleMetrics';
import { buildDefaultWeeklySchedule } from './scheduleUtils';

describe('scheduleMetrics', () => {
  it('maps weekday keys to exact ISO dates within the reference week', () => {
    // 2026-04-08 is Wednesday (miércoles)
    assert.equal(getDateIsoForCurrentWeekDay('lunes', '2026-04-08'), '2026-04-06');
    assert.equal(getDateIsoForCurrentWeekDay('miercoles', '2026-04-08'), '2026-04-08');
    assert.equal(getDateIsoForCurrentWeekDay('viernes', '2026-04-08'), '2026-04-10');
    assert.equal(getDateIsoForCurrentWeekDay('domingo', '2026-04-08'), '2026-04-12');
  });

  it('evaluates rigorous time-of-day daily adherence without penalizing future blocks', () => {
    const base = buildDefaultWeeklySchedule();
    base.days.miercoles = [
      { id: 'b1', start: '08:00', end: '09:00', title: 'Desayuno', category: 'comida', note: '', done: true, status: 'done' },
      { id: 'b2', start: '09:00', end: '11:00', title: 'Estudio T14', category: 'estudio', note: '', done: true, status: 'done' },
      { id: 'b3', start: '11:00', end: '12:00', title: 'Carrera', category: 'entreno', note: '', done: false, status: 'missed' },
      { id: 'b4', start: '17:00', end: '19:00', title: 'Estudio tarde', category: 'estudio', note: '', done: false, status: 'pending' },
      { id: 'b5', start: '21:00', end: '22:00', title: 'Cena', category: 'comida', note: '', done: false, status: 'pending' },
    ];
    base.dailyHistory = {
      '2026-04-07': { date: '2026-04-07', total: 5, done: 4, missed: 1, blocks: {} },
      '2026-03-20': { date: '2026-03-20', total: 4, done: 4, missed: 0, blocks: {} },
    };

    const metrics = computeScheduleMetrics(base, '2026-04-08', 'miercoles', '13:00');
    // Up to 13:00, 3 blocks elapsed (b1 done, b2 done, b3 missed); 2 future pending (b4, b5)
    assert.equal(metrics.dailyDetail.elapsedTotal, 3);
    assert.equal(metrics.dailyDetail.elapsedDone, 2);
    assert.equal(metrics.dailyDetail.elapsedMissed, 1);
    assert.equal(metrics.dailyDetail.futurePending, 2);
    assert.equal(metrics.daily.pct, 67);
    assert.equal(metrics.daily.planCoveragePct, 40);
    assert.equal(metrics.daily.completedHours, 3);
    assert.equal(metrics.daily.plannedHours, 7);

    // 3-pillar breakdown
    assert.equal(metrics.dailyDetail.byCategory.comida.done, 1);
    assert.equal(metrics.dailyDetail.byCategory.estudio.done, 1);
    assert.equal(metrics.dailyDetail.byCategory.entreno.missed, 1);

    // Weekly evaluated: today (2 done, 1 missed) + yesterday (4 done, 1 missed) = 6/8 = 75%
    assert.equal(metrics.weekly.done, 6);
    assert.equal(metrics.weekly.missed, 2);
    assert.equal(metrics.weekly.evaluated, 8);
    assert.equal(metrics.weekly.pct, 75);
    assert.equal(metrics.weekly.activeDays, 2);
    assert.equal(metrics.weekly.hasData, true);

    // Monthly adds 2026-03-20 (4 done, 0 missed) = 10/12 = 83%
    assert.equal(metrics.monthly.done, 10);
    assert.equal(metrics.monthly.evaluated, 12);
    assert.equal(metrics.monthly.pct, 83);
    assert.equal(metrics.last7Days.length, 7);
    assert.equal(metrics.last30Days.length, 30);
  });

  it('reports hasData=false honestly when no days have logged blocks and computes strict 75% streak', () => {
    const empty = buildDefaultWeeklySchedule();
    empty.days.miercoles = [
      { id: 'b1', start: '09:00', end: '11:00', title: 'Estudio', category: 'estudio', note: '', done: false, status: 'pending' },
    ];
    empty.dailyHistory = {};

    const mEmpty = computeScheduleMetrics(empty, '2026-04-08', 'miercoles', '08:00');
    assert.equal(mEmpty.weekly.hasData, false);
    assert.equal(mEmpty.monthly.hasData, false);
    assert.equal(mEmpty.streakDays, 0);

    // Add 2 consecutive >=75% days before today (today not started yet)
    empty.dailyHistory = {
      '2026-04-07': { date: '2026-04-07', total: 4, done: 3, missed: 1, blocks: {} }, // 75%
      '2026-04-06': { date: '2026-04-06', total: 4, done: 4, missed: 0, blocks: {} }, // 100%
      '2026-04-05': { date: '2026-04-05', total: 4, done: 2, missed: 2, blocks: {} }, // 50% breaks streak
    };
    const mStreak = computeScheduleMetrics(empty, '2026-04-08', 'miercoles', '08:00');
    assert.equal(mStreak.streakDays, 2);
  });

  it('builds day history entries and trims history to maxEntries', () => {
    const entry = buildDayHistoryEntry('2026-04-08', [
      { id: 'a', start: '08:00', end: '09:00', title: 'Run', category: 'entreno', note: '', done: true, status: 'done' },
      { id: 'b', start: '10:00', end: '11:00', title: 'Study', category: 'estudio', note: '', done: false, status: 'missed' },
    ]);
    assert.equal(entry.done, 1);
    assert.equal(entry.missed, 1);
    assert.deepEqual(entry.blocks, { a: 'done', b: 'missed' });

    const big: Record<string, typeof entry> = {};
    for (let i = 1; i <= 105; i += 1) {
      const m = String(Math.floor((i - 1) / 28) + 1).padStart(2, '0');
      const d = String(((i - 1) % 28) + 1).padStart(2, '0');
      const k = `2026-${m}-${d}`;
      big[k] = { ...entry, date: k };
    }
    assert.equal(Object.keys(trimDailyHistory(big, 90)).length, 90);
  });
});
