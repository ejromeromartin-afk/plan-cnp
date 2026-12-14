import assert from 'node:assert/strict';
import test from 'node:test';
import { RUN_PLANS, STRENGTH_WORKOUTS } from '../data/workouts';
import { buildDefaultWeeklySchedule } from './scheduleUtils';
import { extractTopicNumbersFromText, resolveTodayStudyPlan } from './todayStudyPlan';

const baseSchedule = buildDefaultWeeklySchedule({
  strengthPlans: STRENGTH_WORKOUTS,
  runPlans: RUN_PLANS,
});

test('extractTopicNumbersFromText detects single topics, lists, ranges, and T# tags', () => {
  assert.deepEqual(extractTopicNumbersFromText('Estudio Tema 14 y Tema 15'), [14, 15]);
  assert.deepEqual(extractTopicNumbersFromText('Repaso Temas 4, 5 y 6 + T20'), [4, 5, 6, 20]);
  assert.deepEqual(extractTopicNumbersFromText('Bloque A T1-T3'), [1, 2, 3]);
  assert.deepEqual(extractTopicNumbersFromText('Simulacro 100 preg. sin tema'), []);
  assert.deepEqual(extractTopicNumbersFromText('Test del tema 30 preguntas en Estudio'), []);
});

test('resolveTodayStudyPlan combines daily Edupol topic with today study blocks from schedule', () => {
  const plan = resolveTodayStudyPlan({
    dayKey: 'miercoles',
    todayIso: '2026-12-02',
    weeklySchedule: baseSchedule,
    customTopics: { miercoles: 15 },
  });

  assert.equal(plan.dayLabel, 'Miércoles');
  assert.equal(plan.formattedDate, 'Miércoles, 2 de diciembre');
  assert.equal(plan.primaryTopic.num, 15);
  assert.equal(plan.topicsForToday[0].num, 15);
  assert.ok(plan.studyBlocks.length >= 3);
  assert.ok(plan.totalStudyMinutes >= 180);
});

test('resolveTodayStudyPlan surfaces extra topics written inside custom Gemini schedule blocks', () => {
  const customSchedule = {
    ...baseSchedule,
    days: {
      ...baseSchedule.days,
      miercoles: [
        {
          id: 'c1',
          start: '09:00',
          end: '10:00',
          title: 'Biblioteca · Tema 8 y Tema 9',
          category: 'estudio' as const,
          note: 'Repaso DGP y LO 2/1986',
          done: true,
          status: 'done' as const,
        },
        {
          id: 'c2',
          start: '10:00',
          end: '11:00',
          title: 'Biblioteca · T21 Procesal Penal',
          category: 'estudio' as const,
          note: 'Test del tema',
          done: false,
          status: 'pending' as const,
        },
      ],
    },
  };

  const plan = resolveTodayStudyPlan({
    dayKey: 'miercoles',
    todayIso: '2026-12-02',
    weeklySchedule: customSchedule,
    customTopics: { miercoles: 15 },
  });

  assert.deepEqual(
    plan.topicsForToday.map((t) => t.num),
    [15, 8, 9, 21]
  );
  assert.equal(plan.doneBlocksCount, 1);
  assert.equal(plan.totalStudyMinutes, 120);
});

test('resolveActiveTodayTopic holds on just-read topic while Raúl share is open, then auto-advances to next unread', async () => {
  const { resolveActiveTodayTopic } = await import('./todayStudyPlan');
  const { TEMARIO } = await import('../data/studyData');
  const topics = [14, 15, 16].map((n) => TEMARIO.find((t) => t.num === n)!);

  // Initially none read -> active is T14 (index 0), next unread is T15
  const initial = resolveActiveTodayTopic({ topicsForToday: topics, readTopics: {} });
  assert.equal(initial.activeTopic.num, 14);
  assert.equal(initial.activeIndex, 0);
  assert.equal(initial.nextUnreadTopic?.num, 15);
  assert.equal(initial.allRead, false);

  // T14 just marked read while Raúl share toast is open -> hold on T14
  const holding = resolveActiveTodayTopic({
    topicsForToday: topics,
    readTopics: { '14': true },
    holdTopicNum: 14,
  });
  assert.equal(holding.activeTopic.num, 14);
  assert.equal(holding.nextUnreadTopic?.num, 15);

  // Once Raúl share finishes (holdTopicNum cleared) -> auto-advances to T15!
  const advanced = resolveActiveTodayTopic({
    topicsForToday: topics,
    readTopics: { '14': true },
    holdTopicNum: null,
  });
  assert.equal(advanced.activeTopic.num, 15);
  assert.equal(advanced.activeIndex, 1);
  assert.equal(advanced.nextUnreadTopic?.num, 16);

  // Manual chip override works
  const manual = resolveActiveTodayTopic({
    topicsForToday: topics,
    readTopics: { '14': true },
    manualTopicNum: 16,
  });
  assert.equal(manual.activeTopic.num, 16);

  // All topics read -> stays on last topic and flags allRead
  const doneAll = resolveActiveTodayTopic({
    topicsForToday: topics,
    readTopics: { '14': true, '15': true, '16': true },
  });
  assert.equal(doneAll.allRead, true);
  assert.equal(doneAll.remainingUnreadCount, 0);
  assert.equal(doneAll.activeTopic.num, 16);
});

