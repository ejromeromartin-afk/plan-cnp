import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDayCrossAppSummary,
  buildMonthCalendarGrid,
  formatYearMonthTitle,
  getDayKeyFromIsoUtc,
  shiftYearMonth,
} from './calendarUtils';
import { buildDefaultWeeklySchedule } from './scheduleUtils';

test('buildMonthCalendarGrid builds Monday-first grid with exact day numbers and today flag', () => {
  // December 2026 starts on Tuesday (2026-12-01) -> 1 leading day (Monday Nov 30)
  const cells = buildMonthCalendarGrid(2026, 11, '2026-12-02');
  assert.equal(cells.length, 35);
  assert.equal(cells[0].dateIso, '2026-11-30');
  assert.equal(cells[0].dayKey, 'lunes');
  assert.equal(cells[0].inCurrentMonth, false);

  assert.equal(cells[1].dateIso, '2026-12-01');
  assert.equal(cells[1].dayKey, 'martes');
  assert.equal(cells[1].inCurrentMonth, true);

  const todayCell = cells.find((c) => c.dateIso === '2026-12-02');
  assert.ok(todayCell);
  assert.equal(todayCell.isToday, true);
  assert.equal(todayCell.dayKey, 'miercoles');
  assert.equal(todayCell.inCurrentWeek, true);
});

test('shiftYearMonth and formatYearMonthTitle wrap across year boundaries cleanly', () => {
  assert.deepEqual(shiftYearMonth(2026, 11, 1), { year: 2027, monthIndex0: 0 });
  assert.deepEqual(shiftYearMonth(2026, 0, -1), { year: 2025, monthIndex0: 11 });
  assert.equal(formatYearMonthTitle(2026, 11), 'Diciembre 2026');
  assert.equal(getDayKeyFromIsoUtc('2026-12-06'), 'domingo');
});

test('buildDayCrossAppSummary merges live current-week blocks, past history, workouts, and study tests', () => {
  const schedule = buildDefaultWeeklySchedule();
  // Mark first two blocks of miercoles as done
  schedule.days.miercoles[0] = { ...schedule.days.miercoles[0], done: true, status: 'done' };
  schedule.days.miercoles[1] = { ...schedule.days.miercoles[1], done: true, status: 'done' };
  schedule.dailyHistory['2026-11-20'] = {
    date: '2026-11-20',
    total: 10,
    done: 8,
    missed: 1,
    blocks: {},
  };

  const liveSummary = buildDayCrossAppSummary({
    dateIso: '2026-12-02',
    todayIso: '2026-12-02',
    schedule,
    logs: [
      {
        id: 'w1',
        userId: 'test-user',
        date: '2026-12-02',
        dayKey: 'miercoles',
        modality: 'run',
        title: 'Series 6x400',
        location: 'Turia',
        durationMin: 45,
        estimatedKcalBurn: 420,
        distanceKm: 5.5,
        avgPaceSecPerKm: 300,
        cadenceSpm: 176,
        avgHr: 162,
        splits: [],
        pullupsTotal: 0,
        totalSets: 0,
        effortRpe: 8,
        shoulderStatus: 'ok',
        lumbarStatus: 'ok',
        sensations: [],
        notes: '',
        source: 'manual',
      },
    ],
    studyHistory: [
      {
        id: 's1',
        date: '2026-12-02T17:00:00.000Z',
        label: 'Simulacro 100',
        mode: 'simulacro',
        total: 100,
        correct: 80,
        wrong: 10,
        blank: 10,
        score: 7.5,
        scoreNoDudas: 7.2,
        dudaCount: 4,
        dudaRight: 3,
        dudaWrong: 1,
        timeSpent: 2800,
        blockStats: {
          A: { c: 50, w: 5, b: 5, t: 60 },
          B: { c: 15, w: 3, b: 2, t: 20 },
          C: { c: 15, w: 2, b: 3, t: 20 },
        },
      },
    ],
    customTopics: { miercoles: 22 },
  });

  assert.equal(liveSummary.doneBlocks, 2);
  assert.equal(liveSummary.workouts.length, 1);
  assert.equal(liveSummary.studyTests.length, 1);
  assert.equal(liveSummary.topicNum, 22);
  assert.equal(
    liveSummary.adherencePct,
    Math.round((2 / schedule.days.miercoles.length) * 100)
  );

  const pastSummary = buildDayCrossAppSummary({
    dateIso: '2026-11-20',
    todayIso: '2026-12-02',
    schedule,
    logs: [],
    studyHistory: [],
  });
  assert.equal(pastSummary.doneBlocks, 8);
  assert.equal(pastSummary.adherencePct, 80);
});
