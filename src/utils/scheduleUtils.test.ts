import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDefaultWeeklySchedule,
  getDefaultTopicNumberForDay,
  normalizeTimeHHMM,
  ORDERED_DAY_KEYS,
  reorderScheduleBlocks,
  sanitizeAiScheduleResponse,
  sortScheduleBlocks,
  timeToMinutes,
} from './scheduleUtils.ts';

test('buildDefaultWeeklySchedule enforces 1h estudio/entreno/comida and 30m trayecto/ducha across all 7 days', () => {
  const sched = buildDefaultWeeklySchedule();
  assert.equal(Object.keys(sched.days).length, 7);
  for (const dk of ORDERED_DAY_KEYS) {
    const blocks = sched.days[dk];
    assert.ok(blocks.length >= 5, `${dk} should have at least 5 blocks`);
    const sorted = sortScheduleBlocks(blocks);
    assert.deepEqual(
      blocks.map((b) => b.start),
      sorted.map((b) => b.start)
    );
    for (const b of blocks) {
      const dur = timeToMinutes(b.end) - timeToMinutes(b.start);
      if (b.category === 'estudio' || b.category === 'entreno' || b.category === 'comida') {
        assert.equal(dur, 60, `${dk} ${b.title} (${b.category}) must be 60 min`);
      }
      if (b.category === 'trayecto' || b.category === 'ducha') {
        assert.equal(dur, 30, `${dk} ${b.title} (${b.category}) must be 30 min`);
      }
    }
  }
});

test('reorderScheduleBlocks moves block and recalculates contiguous times preserving durations & unaffected blocks', () => {
  const blocks = [
    { id: '1', start: '07:00', end: '08:00', title: 'Desayuno', category: 'comida' as const, note: '', done: false, status: 'pending' as const },
    { id: '2', start: '08:00', end: '08:30', title: 'Trayecto', category: 'trayecto' as const, note: '', done: false, status: 'pending' as const },
    { id: '3', start: '08:30', end: '09:30', title: 'Carrera', category: 'entreno' as const, note: '', done: false, status: 'pending' as const },
    { id: '4', start: '09:30', end: '10:00', title: 'Ducha', category: 'ducha' as const, note: '', done: false, status: 'pending' as const },
    { id: '5', start: '14:00', end: '15:00', title: 'Comida', category: 'comida' as const, note: '', done: false, status: 'pending' as const },
  ];

  // Move Ducha (index 3, 30m) up to index 1 (before Trayecto & Carrera)
  const next = reorderScheduleBlocks(blocks, 3, 1);
  assert.deepEqual(
    next.map((b) => ({ id: b.id, start: b.start, end: b.end })),
    [
      { id: '1', start: '07:00', end: '08:00' }, // untouched
      { id: '4', start: '08:00', end: '08:30' }, // 30m preserved
      { id: '2', start: '08:30', end: '09:00' }, // 30m preserved
      { id: '3', start: '09:00', end: '10:00' }, // 60m preserved
      { id: '5', start: '14:00', end: '15:00' }, // untouched after gap
    ]
  );
});

test('getDefaultTopicNumberForDay returns valid 1..45 Edupol topic numbers', () => {
  for (const dk of ORDERED_DAY_KEYS) {
    const n = getDefaultTopicNumberForDay(dk, '2026-12-02');
    assert.ok(n >= 1 && n <= 45);
  }
});

test('normalizeTimeHHMM clamps out-of-range times and pads single digits', () => {
  assert.equal(normalizeTimeHHMM('7:05'), '07:05');
  assert.equal(normalizeTimeHHMM('25:99'), '23:59');
  assert.equal(normalizeTimeHHMM('invalid', '10:30'), '10:30');
});

test('sanitizeAiScheduleResponse cleans, sorts, and falls back safely for missing days', () => {
  const base = buildDefaultWeeklySchedule();
  const proposal = sanitizeAiScheduleResponse(
    {
      summary: 'Semana adaptada a tu turno de tarde.',
      days: [
        {
          dayKey: 'lunes',
          blocks: [
            { start: '19:00', end: '20:00', title: 'Carrera', category: 'entreno', note: 'Turia' },
            { start: '8:30', end: '9:30', title: 'Estudio', category: 'estudio', note: 'Tema 4' },
          ],
        },
      ],
    },
    base.days
  );

  assert.equal(proposal.summary, 'Semana adaptada a tu turno de tarde.');
  assert.equal(proposal.days.lunes.length, 2);
  assert.equal(proposal.days.lunes[0].start, '08:30');
  assert.equal(proposal.days.lunes[1].start, '19:00');
  assert.equal(proposal.days.martes.length, base.days.martes.length);
});
