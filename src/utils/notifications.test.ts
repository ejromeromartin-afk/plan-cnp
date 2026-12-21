import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToIso,
  DEFAULT_REMINDER_SETTINGS,
  evaluateScheduleReminders,
  getNextUpcomingReminderText,
  getTargetScheduleWeekMondayIso,
  shouldShowMondayScheduleModal,
} from './notifications';

test('getTargetScheduleWeekMondayIso maps Sunday and Monday to the exact same week Monday ISO', () => {
  // Sunday 2026-12-20 targets next week's Monday 2026-12-21
  assert.equal(getTargetScheduleWeekMondayIso('2026-12-20', 0), '2026-12-21');
  // Monday 2026-12-21 targets today's Monday 2026-12-21
  assert.equal(getTargetScheduleWeekMondayIso('2026-12-21', 1), '2026-12-21');
  // Thursday 2026-12-24 targets current week Monday 2026-12-21 (NOT next week!)
  assert.equal(getTargetScheduleWeekMondayIso('2026-12-24', 4), '2026-12-21');
  // Year boundary: Sunday 2026-12-27 -> Monday 2026-12-28; Sunday 2027-01-03 -> Monday 2027-01-04
  assert.equal(addDaysToIso('2026-12-31', 1), '2027-01-01');
  assert.equal(getTargetScheduleWeekMondayIso('2026-12-27', 0), '2026-12-28');
});

test('Sunday notification fires at configured time and silences once updated or disabled', () => {
  // Sunday before 18:00 -> does NOT fire yet
  const before = evaluateScheduleReminders({
    blocks: [],
    todayIso: '2026-12-20',
    dayOfWeek: 0,
    nowMinutes: 17 * 60 + 59,
    settings: DEFAULT_REMINDER_SETTINGS,
    sentKeys: {},
    hasLoggedWeightToday: false,
    hasUpdatedScheduleForTargetWeek: false,
  });
  assert.equal(before.length, 0);

  // Sunday at 18:00 -> fires sunday_schedule_update for week 2026-12-21
  const atTarget = evaluateScheduleReminders({
    blocks: [],
    todayIso: '2026-12-20',
    dayOfWeek: 0,
    nowMinutes: 18 * 60,
    settings: DEFAULT_REMINDER_SETTINGS,
    sentKeys: {},
    hasLoggedWeightToday: false,
    hasUpdatedScheduleForTargetWeek: false,
  });
  assert.equal(atTarget.length, 1);
  assert.equal(atTarget[0].kind, 'sunday_schedule_update');
  assert.equal(atTarget[0].key, 'sunday_schedule_2026-12-21');
  assert.equal(atTarget[0].targetWeekIso, '2026-12-21');

  // Sunday when already updated -> does NOT fire
  const alreadyDone = evaluateScheduleReminders({
    blocks: [],
    todayIso: '2026-12-20',
    dayOfWeek: 0,
    nowMinutes: 19 * 60,
    settings: DEFAULT_REMINDER_SETTINGS,
    sentKeys: {},
    hasLoggedWeightToday: false,
    hasUpdatedScheduleForTargetWeek: true,
  });
  assert.equal(alreadyDone.length, 0);

  // Sunday when disabled -> does NOT fire
  const disabled = evaluateScheduleReminders({
    blocks: [],
    todayIso: '2026-12-20',
    dayOfWeek: 0,
    nowMinutes: 19 * 60,
    settings: { ...DEFAULT_REMINDER_SETTINGS, sundayScheduleUpdate: false },
    sentKeys: {},
    hasLoggedWeightToday: false,
    hasUpdatedScheduleForTargetWeek: false,
  });
  assert.equal(disabled.length, 0);
});

test('Monday follow-up notification and first-open modal trigger immediately when Sunday was missed', () => {
  // Monday 00:05 AM, Sunday update NOT completed -> immediate follow-up
  const mondayDue = evaluateScheduleReminders({
    blocks: [],
    todayIso: '2026-12-21',
    dayOfWeek: 1,
    nowMinutes: 5,
    settings: DEFAULT_REMINDER_SETTINGS,
    sentKeys: {},
    hasLoggedWeightToday: false,
    hasUpdatedScheduleForTargetWeek: false,
  });
  assert.equal(mondayDue.length, 1);
  assert.equal(mondayDue[0].kind, 'monday_schedule_followup');
  assert.equal(mondayDue[0].key, 'monday_schedule_2026-12-21');

  // Startup modal opens immediately on Monday when not updated and not snoozed
  assert.equal(
    shouldShowMondayScheduleModal({
      dayOfWeek: 1,
      settings: DEFAULT_REMINDER_SETTINGS,
      hasUpdatedScheduleForTargetWeek: false,
      snoozedThisSession: false,
    }),
    true
  );

  // Snoozing hides modal for this session
  assert.equal(
    shouldShowMondayScheduleModal({
      dayOfWeek: 1,
      settings: DEFAULT_REMINDER_SETTINGS,
      hasUpdatedScheduleForTargetWeek: false,
      snoozedThisSession: true,
    }),
    false
  );

  // If updated on Sunday (or Monday), both Monday notification and modal stay silent
  const mondayDone = evaluateScheduleReminders({
    blocks: [],
    todayIso: '2026-12-21',
    dayOfWeek: 1,
    nowMinutes: 8 * 60,
    settings: DEFAULT_REMINDER_SETTINGS,
    sentKeys: {},
    hasLoggedWeightToday: false,
    hasUpdatedScheduleForTargetWeek: true,
  });
  assert.equal(mondayDone.length, 0);
  assert.equal(
    shouldShowMondayScheduleModal({
      dayOfWeek: 1,
      settings: DEFAULT_REMINDER_SETTINGS,
      hasUpdatedScheduleForTargetWeek: true,
      snoozedThisSession: false,
    }),
    false
  );

  // Non-Monday days never open Monday startup modal
  for (const dow of [0, 2, 3, 4, 5, 6]) {
    assert.equal(
      shouldShowMondayScheduleModal({
        dayOfWeek: dow,
        settings: DEFAULT_REMINDER_SETTINGS,
        hasUpdatedScheduleForTargetWeek: false,
        snoozedThisSession: false,
      }),
      false
    );
  }
});

test('getNextUpcomingReminderText surfaces Sunday schedule update on weekend evenings', () => {
  const txt = getNextUpcomingReminderText([], 22 * 60, DEFAULT_REMINDER_SETTINGS, 0);
  assert.match(txt, /Domingo a las 18:00/);
});
