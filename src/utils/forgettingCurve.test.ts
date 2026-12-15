import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTopicTouches,
  buildDecayCurveSamples,
  buildForgettingCurveDataset,
  computeOptimalIntervalDays,
  computeRetentionAtDay,
  computeStabilityDays,
  extractTopicsFromHistoryLabel,
  mergeTopicTouchMaps,
  reconcileTopicTouchMapWithReadTopics,
  removeTopicTouch,
} from './forgettingCurve';
import { BASE_QUESTIONS } from '../data/studyData';
import { RUN_PLANS, STRENGTH_WORKOUTS } from '../data/workouts';
import { buildDefaultWeeklySchedule } from './scheduleUtils';
import type { StudyHistoryRecord, StudyStateData } from '../types/study';

const EMPTY_STATE: StudyStateData = {
  cutoff: 7.05,
  wrongMap: {},
  favMap: {},
  qStats: {},
  deletedQMap: {},
};

test('Ebbinghaus retention decays monotonically and increases stability with repeated touches', () => {
  const s1 = computeStabilityDays(1, 0.75);
  const s3 = computeStabilityDays(3, 0.85);
  assert.ok(s3 > s1, 'More touches and higher accuracy should increase memory stability');

  const r0 = computeRetentionAtDay(0, s1);
  const r3 = computeRetentionAtDay(3, s1);
  const r14 = computeRetentionAtDay(14, s1);
  assert.equal(r0, 100);
  assert.ok(r3 < r0 && r14 < r3, 'Retention must decrease as days pass without review');

  const samples = buildDecayCurveSamples(s1, 30);
  assert.equal(samples.length, 31);
  assert.equal(samples[0].retentionPct, 100);
  assert.ok(computeOptimalIntervalDays(s3) > computeOptimalIntervalDays(s1));
});

test('extractTopicsFromHistoryLabel parses Tema X and T# patterns', () => {
  assert.deepEqual(extractTopicsFromHistoryLabel('Tema 14 · LO 4/2015'), [14]);
  assert.deepEqual(extractTopicsFromHistoryLabel('Repaso T1, T4 y Tema 22').sort((a, b) => a - b), [1, 4, 22]);
  assert.deepEqual(extractTopicsFromHistoryLabel('Simulacro General (100 preg.)'), []);
});

test('applyTopicTouches increments cycle count after 30 min and blends accuracy', () => {
  const t0 = Date.UTC(2026, 10, 1, 9, 0, 0);
  const first = applyTopicTouches({}, [22], 'pdf', t0);
  assert.equal(first[22].touches, 1);

  // Within 10 min -> same cycle
  const sameCycle = applyTopicTouches(first, [22], 'test', t0 + 10 * 60 * 1000, 0.9);
  assert.equal(sameCycle[22].touches, 1);

  // 2 days later -> new spaced repetition cycle
  const nextCycle = applyTopicTouches(sameCycle, [22], 'test', t0 + 2 * 24 * 60 * 60 * 1000, 0.95);
  assert.equal(nextCycle[22].touches, 2);
  assert.ok(nextCycle[22].avgAcc > 0.8);
});

test('buildForgettingCurveDataset starts strictly at 0 even with schedule blocks, old history, and qStats', () => {
  const now = Date.UTC(2026, 11, 3, 14, 0, 0);
  const dayMs = 24 * 60 * 60 * 1000;
  const baseSchedule = buildDefaultWeeklySchedule({
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
  });

  const oldHistory: StudyHistoryRecord[] = [
    {
      id: 'h1',
      date: new Date(now - 9 * dayMs).toISOString(),
      label: 'Tema 14 · Seguridad Ciudadana',
      mode: 'estudio',
      total: 20,
      correct: 14,
      wrong: 6,
      blank: 0,
      score: 5.5,
      scoreNoDudas: 5.5,
      dudaCount: 0,
      dudaRight: 0,
      dudaWrong: 0,
      timeSpent: 400,
      blockStats: { A: { c: 14, w: 6, b: 0, t: 20 }, B: { c: 0, w: 0, b: 0, t: 0 }, C: { c: 0, w: 0, b: 0, t: 0 } },
    },
  ];

  const stateWithSeen: StudyStateData = {
    ...EMPTY_STATE,
    qStats: {
      synthetic_q_1: { seen: 5, ok: 4 },
    },
  };

  const dsZero = buildForgettingCurveDataset({
    topicTouchMap: {
      // Legacy horario entry must also be ignored
      14: { lastTs: now - dayMs, touches: 1, avgAcc: 0.75, lastSource: 'horario' },
    },
    history: oldHistory,
    allQuestions: BASE_QUESTIONS,
    studyState: stateWithSeen,
    weeklySchedule: baseSchedule,
    customTopics: { lunes: 14, jueves: 22 },
    todayIso: '2026-12-03',
    nowMs: now,
  });

  assert.equal(dsZero.topics.length, 0, 'Forgetting curve must start at 0 until topics are explicitly read or tested');
  assert.equal(dsZero.scheduleConnectedCount, 0);
});

test('buildForgettingCurveDataset plots and ranks only explicitly read or tested topics', () => {
  const now = Date.UTC(2026, 11, 3, 12, 0, 0);
  const dayMs = 24 * 60 * 60 * 1000;

  let touches = applyTopicTouches({}, [14], 'test', now - 9 * dayMs, 0.7);
  touches = applyTopicTouches(touches, [22], 'manual', now - 0.2 * dayMs, 0.9);
  touches = applyTopicTouches(touches, [4], 'pdf', now - 1.2 * dayMs, 0.85);

  const ds = buildForgettingCurveDataset({
    topicTouchMap: touches,
    history: [],
    allQuestions: BASE_QUESTIONS,
    studyState: EMPTY_STATE,
    nowMs: now,
  });

  assert.equal(ds.topics.length, 3);
  assert.equal(ds.topics[0].tema, 14, '9-day stale topic must rank first as urgent');
  assert.equal(ds.topics[0].status, 'urgente');
  assert.equal(ds.topics[1].tema, 4, '1.2-day topic should be in pronto band');
  assert.equal(ds.topics[1].status, 'pronto');
  assert.equal(ds.topics[2].tema, 22, 'Today reviewed topic should be fresh');
  assert.equal(ds.topics[2].status, 'fresco');
  assert.equal(ds.urgentCount, 1);
  assert.equal(ds.soonCount, 1);
  assert.equal(ds.freshCount, 1);
});

test('tema_leido same-day double-click guard prevents duplicate touch increments while later days increment', () => {
  const day1Morning = new Date(2026, 10, 5, 9, 0, 0).getTime();
  const day1Evening = new Date(2026, 10, 5, 20, 30, 0).getTime();
  const day2Morning = new Date(2026, 10, 6, 8, 15, 0).getTime();

  const first = applyTopicTouches({}, [5], 'tema_leido', day1Morning, 0.85);
  assert.equal(first[5].touches, 1);
  assert.equal(first[5].lastSource, 'tema_leido');

  // Re-marking same day (even hours later) must NOT increment touches
  const sameDayAgain = applyTopicTouches(first, [5], 'tema_leido', day1Evening, 0.85);
  assert.equal(sameDayAgain[5].touches, 1);
  assert.equal(sameDayAgain[5].lastSource, 'tema_leido');

  // Marking on a different calendar day MUST add a review and boost stability
  const nextDay = applyTopicTouches(sameDayAgain, [5], 'tema_leido', day2Morning, 0.85);
  assert.equal(nextDay[5].touches, 2);
  assert.ok(
    computeStabilityDays(nextDay[5].touches, nextDay[5].avgAcc) >
      computeStabilityDays(first[5].touches, first[5].avgAcc)
  );
});

test('reconcileTopicTouchMapWithReadTopics rescues unread-in-curve topics and preserves history on unmark', async () => {
  const mod = await import('./forgettingCurve');
  const now = new Date(2026, 10, 8, 12, 0, 0).getTime();
  const earlier = now - 3 * 24 * 60 * 60 * 1000;

  // Topic 7 already has history, topic 12 was marked read earlier without being in the curve yet
  const initial = applyTopicTouches({}, [7], 'tema_leido', earlier, 0.85);
  const { next, changed } = mod.reconcileTopicTouchMapWithReadTopics(
    initial,
    { '7': false, '12': true },
    now
  );

  assert.equal(changed, true);
  // Topic 7 was unmarked (false) -> history MUST be preserved!
  assert.ok(next[7], 'Unmarking read must preserve prior Forgetting Curve history');
  assert.equal(next[7].touches, 1);
  // Topic 12 was rescued automatically with origin tema_leido
  assert.ok(next[12], 'Previously read topic missing from curve must be rescued automatically');
  assert.equal(next[12].lastSource, 'tema_leido');
  assert.equal(next[12].touches, 1);

  // Round-trip Firestore serialization & merge
  const serialized = mod.serializeTopicTouchMap(next);
  const sanitized = mod.sanitizeTopicTouchMap(serialized);
  assert.equal(sanitized[7].touches, 1);
  assert.equal(sanitized[12].lastSource, 'tema_leido');
});

test('registerHistoricalTopicStudy backfills past-date study sessions with accurate decay and multi-topic support', async () => {
  const mod = await import('./forgettingCurve');
  const now = new Date(2026, 11, 14, 12, 0, 0).getTime();

  // Register Tema 5 and Tema 6 studied 6 days ago (2026-12-08) on 1st pass
  const afterBackfill = mod.registerHistoricalTopicStudy({
    prev: {},
    topicNums: [5, 6],
    studiedDateIso: '2026-12-08',
    reviewsCount: 1,
    accuracy: 0.85,
    nowMs: now,
  });

  assert.ok(afterBackfill[5]);
  assert.ok(afterBackfill[6]);
  assert.equal(afterBackfill[5].touches, 1);
  assert.equal(afterBackfill[5].lastSource, 'tema_leido');

  // Register Tema 10 studied 6 days ago with 3 passes -> must have much higher retention than 1-pass Tema 5
  const withMultiPass = mod.registerHistoricalTopicStudy({
    prev: afterBackfill,
    topicNums: [10],
    studiedDateIso: '2026-12-08',
    reviewsCount: 3,
    accuracy: 0.85,
    nowMs: now,
  });

  const ds = buildForgettingCurveDataset({
    topicTouchMap: withMultiPass,
    history: [],
    allQuestions: BASE_QUESTIONS,
    studyState: EMPTY_STATE,
    todayIso: '2026-12-14',
    nowMs: now,
  });

  const t5 = ds.topics.find((t) => t.tema === 5);
  const t10 = ds.topics.find((t) => t.tema === 10);
  assert.ok(t5 && t10);
  assert.equal(Math.round(t5.daysElapsed), 6);
  assert.equal(t5.status, 'urgente', '1-pass topic studied 6 days ago must decay into urgent zone');
  assert.ok(t5.retentionPct < 45, `Expected T5 retention < 45%, got ${t5.retentionPct}%`);
  assert.ok(
    t10.retentionPct > t5.retentionPct + 25,
    `Expected 3-pass T10 (${t10.retentionPct}%) to retain much better than 1-pass T5 (${t5.retentionPct}%)`
  );

  // Future date must clamp safely to today (0 days elapsed, 100% retention)
  const previewFuture = mod.previewHistoricalRetention({
    studiedDateIso: '2027-01-15',
    reviewsCount: 1,
    nowMs: now,
  });
  assert.equal(previewFuture.daysElapsed, 0);
  assert.equal(previewFuture.retentionPct, 100);
});

test('removeTopicTouch deletes only the selected topic and explicit removals do not resurrect during merge or reconcile', () => {
  const now = Date.UTC(2026, 11, 15, 10, 0, 0);
  const initial = applyTopicTouches({}, [14, 26], 'tema_leido', now, 0.85);
  assert.ok(initial[14]);
  assert.ok(initial[26]);

  const afterRemove = removeTopicTouch(initial, 14);
  assert.equal(afterRemove[14], undefined);
  assert.ok(afterRemove[26]);

  // Reconciling with readTopics['14'] = false must not re-add Tema 14
  const reconciled = reconcileTopicTouchMapWithReadTopics(afterRemove, {
    '14': false,
    '26': true,
  });
  assert.equal(reconciled.next[14], undefined);
  assert.ok(reconciled.next[26]);

  // Merging stale local (with Tema 14) against remote where Tema 14 was explicitly removed (readTopics['14'] === false)
  // must respect the removal while preserving unrelated offline local additions (Tema 30)
  const staleLocal = applyTopicTouches(initial, [30], 'tema_leido', now, 0.85);
  const merged = mergeTopicTouchMaps(staleLocal, afterRemove, { '14': false, '26': true });
  assert.equal(merged[14], undefined);
  assert.ok(merged[26]);
  assert.ok(merged[30]);
});
