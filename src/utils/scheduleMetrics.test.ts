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

  it('computes daily, weekly, and monthly completion percentages accurately', () => {
    const base = buildDefaultWeeklySchedule();
    const totalMiercoles = base.days.miercoles.length;
    assert.ok(totalMiercoles >= 10, `expected >= 10 blocks on miercoles, got ${totalMiercoles}`);
    // Mark 2 done and 1 missed on miercoles
    base.days.miercoles[0] = { ...base.days.miercoles[0], done: true, status: 'done' };
    base.days.miercoles[1] = { ...base.days.miercoles[1], done: true, status: 'done' };
    base.days.miercoles[2] = { ...base.days.miercoles[2], done: false, status: 'missed' };

    base.dailyHistory = {
      '2026-04-07': { date: '2026-04-07', total: 5, done: 4, missed: 1, blocks: {} },
      '2026-03-20': { date: '2026-03-20', total: 4, done: 4, missed: 0, blocks: {} },
    };

    const metrics = computeScheduleMetrics(base, '2026-04-08', 'miercoles');
    assert.equal(metrics.daily.done, 2);
    assert.equal(metrics.daily.missed, 1);
    assert.equal(metrics.daily.pending, totalMiercoles - 3);
    assert.equal(metrics.daily.total, totalMiercoles);
    assert.equal(metrics.daily.pct, Math.round((2 / totalMiercoles) * 100));

    // Weekly includes 2026-04-08 (2/totalMiercoles) + 2026-04-07 (4/5)
    const weeklyTotal = totalMiercoles + 5;
    assert.equal(metrics.weekly.done, 6);
    assert.equal(metrics.weekly.missed, 2);
    assert.equal(metrics.weekly.total, weeklyTotal);
    assert.equal(metrics.weekly.pct, Math.round((6 / weeklyTotal) * 100));
    assert.equal(metrics.weekly.activeDays, 2);

    // Monthly also includes 2026-03-20 (4/4)
    const monthlyTotal = weeklyTotal + 4;
    assert.equal(metrics.monthly.done, 10);
    assert.equal(metrics.monthly.total, monthlyTotal);
    assert.equal(metrics.monthly.pct, Math.round((10 / monthlyTotal) * 100));
    assert.equal(metrics.last7Days.length, 7);
    assert.equal(metrics.last30Days.length, 30);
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
