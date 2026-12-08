import test from 'node:test';
import assert from 'node:assert/strict';
import { RUN_PLANS, STRENGTH_WORKOUTS } from '../data/workouts';
import {
  buildRunGuidedSteps,
  groupRunStepsByPhase,
  groupStrengthStepsByPhase,
} from './runGuidedSteps';

test('buildRunGuidedSteps generates all 4 phases (calentamiento, estiramiento, entrene, enfriamiento) with reps/durations', () => {
  for (const day of ['lunes', 'miercoles', 'viernes'] as const) {
    const steps = buildRunGuidedSteps(RUN_PLANS[day]);
    assert.equal(steps.length, 10);

    const groups = groupRunStepsByPhase(steps);
    assert.deepEqual(
      groups.map((g) => g.key),
      ['calentamiento', 'estiramiento', 'entrene', 'enfriamiento']
    );

    for (const step of steps) {
      assert.ok(step.svg.length > 0, 'Every step must have a visual diagram key');
      assert.ok(step.metrics.length >= 2, 'Every step must display reps/duration metrics');
    }
  }

  const wedMain = buildRunGuidedSteps(RUN_PLANS.miercoles).find((s) => s.type === 'main_run');
  assert.ok(wedMain?.title.includes('6 × 400 m'));
});

test('groupStrengthStepsByPhase organizes Martes and Jueves into Calentamiento, Estiramiento, Entrene, and Enfriamiento', () => {
  for (const day of ['martes', 'jueves'] as const) {
    const groups = groupStrengthStepsByPhase(STRENGTH_WORKOUTS[day].steps);
    assert.deepEqual(
      groups.map((g) => g.key),
      ['calentamiento', 'estiramiento', 'entrene', 'enfriamiento']
    );
    const totalGrouped = groups.reduce((acc, g) => acc + g.items.length, 0);
    assert.equal(totalGrouped, STRENGTH_WORKOUTS[day].steps.length);
  }
});
