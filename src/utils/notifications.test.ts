import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_REMINDER_SETTINGS,
  evaluateScheduleReminders,
  getNextUpcomingReminderText,
} from './notifications';
import type { ScheduleBlock } from '../types/schedule';

const sampleBlocks: ScheduleBlock[] = [
  {
    id: 'b1',
    start: '08:30',
    end: '09:30',
    title: 'Carrera Turia 7 km',
    category: 'entreno',
    note: 'Rodaje base',
    done: false,
    status: 'pending',
  },
  {
    id: 'b2',
    start: '10:00',
    end: '12:00',
    title: 'Estudio Bloque A',
    category: 'estudio',
    note: 'Constitución',
    done: true,
    status: 'done',
  },
];

describe('notifications scheduler', () => {
  it('triggers 30-min pre-session alert only within 1..30 min window and deduplicates', () => {
    // 08:00 = 480 min (30 min before 08:30)
    const due = evaluateScheduleReminders({
      blocks: sampleBlocks,
      todayIso: '2026-04-08',
      dayOfWeek: 3, // Wednesday
      nowMinutes: 8 * 60,
      settings: DEFAULT_REMINDER_SETTINGS,
      sentKeys: {},
      hasLoggedWeightToday: false,
    });
    assert.equal(due.length, 1);
    assert.equal(due[0].kind, 'session_30m');
    assert.match(due[0].title, /30 min/);

    // Already sent -> should not fire again
    const dueAgain = evaluateScheduleReminders({
      blocks: sampleBlocks,
      todayIso: '2026-04-08',
      dayOfWeek: 3,
      nowMinutes: 8 * 60 + 5,
      settings: DEFAULT_REMINDER_SETTINGS,
      sentKeys: { [due[0].key]: true },
      hasLoggedWeightToday: false,
    });
    assert.equal(dueAgain.length, 0);
  });

  it('skips done blocks even inside the 30-min window', () => {
    const due = evaluateScheduleReminders({
      blocks: sampleBlocks,
      todayIso: '2026-04-08',
      dayOfWeek: 3,
      nowMinutes: 9 * 60 + 40, // 20 min before b2 (10:00), which is done
      settings: DEFAULT_REMINDER_SETTINGS,
      sentKeys: {},
      hasLoggedWeightToday: false,
    });
    assert.equal(due.length, 0);
  });

  it('fires Friday weigh-in alert on Fridays when weight not logged, and suppresses once logged', () => {
    const due = evaluateScheduleReminders({
      blocks: [],
      todayIso: '2026-04-10',
      dayOfWeek: 5, // Friday
      nowMinutes: 8 * 60 + 15,
      settings: DEFAULT_REMINDER_SETTINGS,
      sentKeys: {},
      hasLoggedWeightToday: false,
    });
    assert.equal(due.length, 1);
    assert.equal(due[0].kind, 'friday_weigh_in');

    const suppressed = evaluateScheduleReminders({
      blocks: [],
      todayIso: '2026-04-10',
      dayOfWeek: 5,
      nowMinutes: 8 * 60 + 15,
      settings: DEFAULT_REMINDER_SETTINGS,
      sentKeys: {},
      hasLoggedWeightToday: true,
    });
    assert.equal(suppressed.length, 0);
  });

  it('formats next upcoming reminder preview cleanly', () => {
    const text = getNextUpcomingReminderText(sampleBlocks, 7 * 60, DEFAULT_REMINDER_SETTINGS);
    assert.match(text, /08:00/);
    assert.match(text, /Carrera Turia/);
  });
});
