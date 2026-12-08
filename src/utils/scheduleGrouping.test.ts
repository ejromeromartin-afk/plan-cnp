import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ScheduleBlock } from '../types/schedule';
import {
  formatCompactDuration,
  formatDurationMinutes,
  groupConsecutiveScheduleBlocks,
  hasGroupableConsecutiveBlocks,
  summarizeDayCompletion,
} from './scheduleGrouping';

function makeBlock(
  id: string,
  start: string,
  end: string,
  title: string,
  category: ScheduleBlock['category'] = 'estudio',
  status: ScheduleBlock['status'] = 'pending',
  note = ''
): ScheduleBlock {
  return {
    id,
    start,
    end,
    title,
    category,
    note,
    done: status === 'done',
    status,
  };
}

describe('scheduleGrouping utilities', () => {
  it('formats compact durations cleanly', () => {
    assert.equal(formatCompactDuration('08:30', '09:30'), '1h');
    assert.equal(formatCompactDuration('08:30', '10:30'), '2h');
    assert.equal(formatCompactDuration('14:00', '14:45'), '45m');
    assert.equal(formatCompactDuration('16:00', '17:30'), '1h 30m');
    assert.equal(formatDurationMinutes(0), '0m');
  });

  it('groups contiguous identical blocks (same normalized title & category)', () => {
    const blocks = [
      makeBlock('b1', '08:30', '09:30', 'Biblioteca (Tema 9)', 'estudio', 'done', 'Lectura'),
      makeBlock('b2', '09:30', '10:30', '  biblioteca (tema 9) ', 'estudio', 'done', 'Esquema'),
      makeBlock('b3', '10:30', '11:00', 'Almuerzo', 'comida', 'pending'),
    ];

    assert.equal(hasGroupableConsecutiveBlocks(blocks), true);
    const grouped = groupConsecutiveScheduleBlocks(blocks, true);
    assert.equal(grouped.length, 2);

    assert.equal(grouped[0].isGrouped, true);
    assert.equal(grouped[0].blocks.length, 2);
    assert.equal(grouped[0].start, '08:30');
    assert.equal(grouped[0].end, '10:30');
    assert.equal(grouped[0].durationLabel, '2h');
    assert.equal(grouped[0].status, 'done');
    assert.equal(grouped[0].note, 'Lectura · Esquema');

    assert.equal(grouped[1].isGrouped, false);
    assert.equal(grouped[1].title, 'Almuerzo');
    assert.equal(grouped[1].durationLabel, '30m');
  });

  it('does NOT merge non-contiguous blocks or blocks with different categories', () => {
    const blocks = [
      makeBlock('b1', '08:30', '09:30', 'Biblioteca', 'estudio'),
      makeBlock('b2', '10:00', '11:00', 'Biblioteca', 'estudio'),
      makeBlock('b3', '11:00', '12:00', 'Biblioteca', 'descanso'),
    ];

    assert.equal(hasGroupableConsecutiveBlocks(blocks), false);
    const grouped = groupConsecutiveScheduleBlocks(blocks, true);
    assert.equal(grouped.length, 3);
    assert.equal(grouped.every((g) => !g.isGrouped), true);
  });

  it('keeps blocks ungrouped when grouping is disabled (e.g. reorder mode)', () => {
    const blocks = [
      makeBlock('b1', '08:30', '09:30', 'Estudio', 'estudio'),
      makeBlock('b2', '09:30', '10:30', 'Estudio', 'estudio'),
    ];
    const ungrouped = groupConsecutiveScheduleBlocks(blocks, false);
    assert.equal(ungrouped.length, 2);
    assert.equal(ungrouped[0].isGrouped, false);
    assert.equal(ungrouped[1].isGrouped, false);
  });

  it('aggregates mixed statuses cleanly and computes day completion summary', () => {
    const blocks = [
      makeBlock('b1', '08:30', '09:30', 'Estudio', 'estudio', 'done'),
      makeBlock('b2', '09:30', '10:30', 'Estudio', 'estudio', 'pending'),
      makeBlock('b3', '11:00', '12:00', 'Entreno', 'entreno', 'missed'),
      makeBlock('b4', '13:00', '14:00', 'Comida', 'comida', 'done'),
    ];

    const grouped = groupConsecutiveScheduleBlocks(blocks, true);
    assert.equal(grouped[0].isGrouped, true);
    assert.equal(grouped[0].status, 'pending');
    assert.equal(grouped[0].doneCount, 1);

    const summary = summarizeDayCompletion(blocks);
    assert.deepEqual(summary, {
      done: 2,
      missed: 1,
      pending: 1,
      total: 4,
      pct: 50,
    });
  });
});
