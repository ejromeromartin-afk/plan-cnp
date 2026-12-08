import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFocusStepsFromRun,
  buildFocusStepsFromStrength,
  computeFocusProgressPct,
  getNextFocusStepIndex,
  getPrevFocusStepIndex,
} from './focusWorkoutSteps.ts';
import { RUN_PLANS, STRENGTH_WORKOUTS } from '../data/workouts.ts';

test('buildFocusStepsFromStrength maps every strength step cleanly with headline targets and next-step hints', () => {
  const steps = buildFocusStepsFromStrength(STRENGTH_WORKOUTS.jueves);
  assert.ok(steps.length >= 6, 'Expected at least 6 steps for Thursday strength workout');
  assert.equal(steps[0].index, 0);
  assert.equal(steps[0].total, steps.length);
  assert.ok(steps[0].headlineTarget.length > 0);
  assert.equal(steps[0].nextTitle, steps[1].title);
  assert.equal(steps[steps.length - 1].nextTitle, null);

  const pullupStep = steps.find((s) => s.isPullup);
  assert.ok(pullupStep, 'Expected a pullup sets step in Thursday plan');
  assert.equal(pullupStep.kind, 'sets');
  assert.match(pullupStep.headlineTarget, /series × \d+ reps/);

  const circuitStep = steps.find((s) => s.kind === 'circuit');
  assert.ok(circuitStep, 'Expected a circuit step in Thursday plan');
  assert.equal(circuitStep.phaseShort, 'Circuito');
  assert.equal(circuitStep.timerCustomLabel, 'Paseo del Granjero');
  assert.doesNotMatch(steps[0].headlineTarget, /·/);
});

test('buildFocusStepsFromRun maps warm-up, drills, main run block, and cooldown cleanly', () => {
  const steps = buildFocusStepsFromRun(RUN_PLANS.miercoles);
  assert.ok(steps.length >= 8, 'Expected multi-step guided run sequence');
  assert.equal(steps[0].phaseShort, 'Calentamiento');

  const mainRun = steps.find((s) => s.kind === 'main_run');
  assert.ok(mainRun, 'Expected main_run step in Wednesday run plan');
  assert.equal(mainRun.isIntervalRun, true);
  assert.ok((mainRun.structureLines?.length || 0) > 0);
  assert.equal(steps[steps.length - 1].nextTitle, null);
});

test('focus step navigation and progress percentage stay strictly bounded', () => {
  assert.equal(computeFocusProgressPct(0, 10), 10);
  assert.equal(computeFocusProgressPct(9, 10), 100);
  assert.equal(computeFocusProgressPct(0, 0), 0);

  assert.deepEqual(getNextFocusStepIndex(0, 5), { nextIdx: 1, isComplete: false });
  assert.deepEqual(getNextFocusStepIndex(4, 5), { nextIdx: 4, isComplete: true });
  assert.equal(getPrevFocusStepIndex(0), 0);
  assert.equal(getPrevFocusStepIndex(3), 2);
});
