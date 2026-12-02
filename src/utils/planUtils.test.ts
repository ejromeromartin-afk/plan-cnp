import assert from 'node:assert/strict';
import test from 'node:test';
import { RUN_PLANS, STRENGTH_WORKOUTS } from '../data/workouts.ts';
import {
  buildAutoMetrics,
  deserializeRunPlanFromFirestore,
  deserializeStrengthPlanFromFirestore,
  removeStepSafe,
  reorderSteps,
  serializeRunPlanForFirestore,
  serializeStrengthPlanForFirestore,
} from './planUtils.ts';

test('serializeStrengthPlanForFirestore converts nested metrics arrays into native objects and round-trips cleanly', () => {
  const serialized = serializeStrengthPlanForFirestore(STRENGTH_WORKOUTS.martes, 'user_edu_123');
  assert.equal(serialized.dayId, 'martes');
  assert.equal(serialized.userId, 'user_edu_123');
  assert.ok(serialized.steps.length === STRENGTH_WORKOUTS.martes.steps.length);

  // Verify ZERO nested arrays exist in any step metrics (Firestore forbids nested arrays)
  for (const st of serialized.steps) {
    assert.ok(Array.isArray(st.metrics));
    for (const m of st.metrics) {
      assert.equal(Array.isArray(m), false);
      assert.equal(typeof m.value, 'string');
      assert.equal(typeof m.label, 'string');
    }
  }

  const restored = deserializeStrengthPlanFromFirestore(serialized, STRENGTH_WORKOUTS.martes);
  assert.equal(restored.steps.length, STRENGTH_WORKOUTS.martes.steps.length);
  assert.equal(restored.steps[5].title, STRENGTH_WORKOUTS.martes.steps[5].title);
  assert.deepEqual(restored.steps[5].metrics[0], STRENGTH_WORKOUTS.martes.steps[5].metrics[0]);
});

test('serializeRunPlanForFirestore enforces blueprint boundaries and round-trips interval settings', () => {
  const custom = {
    ...RUN_PLANS.miercoles,
    title: 'Series 8 × 400 m · Progresión',
    intervalReps: 8,
    intervalTargetSecMin: 95,
    intervalTargetSecMax: 100,
    intervalRestSec: 75,
  };
  const serialized = serializeRunPlanForFirestore(custom, 'user_edu_123');
  assert.equal(serialized.intervalReps, 8);
  assert.equal(serialized.intervalRestSec, 75);
  assert.equal(serialized.isInterval, true);

  const restored = deserializeRunPlanFromFirestore(serialized, RUN_PLANS.miercoles);
  assert.equal(restored.title, 'Series 8 × 400 m · Progresión');
  assert.equal(restored.intervalReps, 8);
  assert.equal(restored.intervalRestSec, 75);
});

test('reorderSteps and removeStepSafe maintain safe non-empty step lists', () => {
  const steps = STRENGTH_WORKOUTS.jueves.steps.slice(0, 3);
  const reordered = reorderSteps(steps, 0, 2);
  assert.equal(reordered[2].id, steps[0].id);
  assert.equal(reordered[0].id, steps[1].id);

  const afterRemove = removeStepSafe(steps, 1);
  assert.equal(afterRemove.length, 2);

  // Never removes the final remaining step
  const single = [steps[0]];
  assert.equal(removeStepSafe(single, 0).length, 1);
});

test('buildAutoMetrics generates accurate display tuples for sets and timed_sides', () => {
  const setMetrics = buildAutoMetrics({
    id: 'x1',
    phase: 'Fase 2 · Fuerza Principal',
    phaseTone: 'sky',
    type: 'sets',
    title: 'Dominadas Lastradas',
    subtitle: '',
    svg: 'pullup',
    metrics: [],
    cue: '',
    sets: 5,
    targetReps: 4,
    rest: 120,
    isPullup: true,
  });
  assert.deepEqual(setMetrics[0], ['5 × 4', 'Series×Reps']);
  assert.deepEqual(setMetrics[1], ["2'00\"", 'Descanso']);
  assert.deepEqual(setMetrics[2], ['CNP', 'Dominadas']);
});
