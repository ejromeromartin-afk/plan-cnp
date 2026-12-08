import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOfficialMinutesForCount,
  loadTodayTestPreferences,
  resolveEffectiveQuestionCount,
  saveTodayTestPreferences,
} from './todayTestConfig';

test('computeOfficialMinutesForCount follows 30 seconds per question official pace', () => {
  assert.equal(computeOfficialMinutesForCount(10), 5);
  assert.equal(computeOfficialMinutesForCount(20), 10);
  assert.equal(computeOfficialMinutesForCount(30), 15);
  assert.equal(computeOfficialMinutesForCount(50), 25);
  assert.equal(computeOfficialMinutesForCount(1), 1);
});

test('resolveEffectiveQuestionCount clamps to available bank count', () => {
  assert.equal(resolveEffectiveQuestionCount('50', 50, 18), 18);
  assert.equal(resolveEffectiveQuestionCount('20', 20, 45), 20);
  assert.equal(resolveEffectiveQuestionCount('all', 10, 37), 37);
  assert.equal(resolveEffectiveQuestionCount('custom', 25, 12), 12);
  assert.equal(resolveEffectiveQuestionCount('custom', 8, 12), 8);
  assert.equal(resolveEffectiveQuestionCount('10', 10, 0), 0);
});

test('loadTodayTestPreferences and saveTodayTestPreferences persist user choices', () => {
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };

  const defaults = loadTodayTestPreferences(mockStorage);
  assert.equal(defaults.countPreset, '20');
  assert.equal(defaults.timed, false);

  saveTodayTestPreferences(
    {
      countPreset: '30',
      customCount: 30,
      timed: true,
      customMinutes: 18,
    },
    mockStorage
  );

  const loaded = loadTodayTestPreferences(mockStorage);
  assert.equal(loaded.countPreset, '30');
  assert.equal(loaded.timed, true);
  assert.equal(loaded.customMinutes, 18);
});
