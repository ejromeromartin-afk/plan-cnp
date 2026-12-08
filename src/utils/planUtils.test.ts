import test from 'node:test';
import assert from 'node:assert/strict';
import { RUN_PLANS, STRENGTH_WORKOUTS } from '../data/workouts';
import {
  migrateLegacyDefaultRunPlans,
  sanitizeParsedTrainingPdf,
} from './planUtils';

test('migrateLegacyDefaultRunPlans upgrades untouched legacy Wednesday and Friday defaults', () => {
  const legacySaved = {
    lunes: RUN_PLANS.lunes,
    miercoles: {
      ...RUN_PLANS.miercoles,
      title: 'Series 6 × 400 m (Ritmo Vivo)',
      location: 'Antiguo Cauce del Río Turia',
    },
    viernes: {
      ...RUN_PLANS.viernes,
      title: '5 km Progresivos',
      targetDistanceKm: 5,
    },
  };

  const migrated = migrateLegacyDefaultRunPlans(legacySaved, RUN_PLANS);
  assert.equal(migrated.miercoles.location, 'Pistas Río Turia o Burjassot');
  assert.match(migrated.miercoles.title, /Burjassot/);
  assert.equal(migrated.viernes.title, 'Tirada Larga Intensa (7–8 km)');
  assert.equal(migrated.viernes.targetDistanceKm, 7.5);
});

test('migrateLegacyDefaultRunPlans preserves custom user-edited run plans', () => {
  const customSaved = {
    lunes: { ...RUN_PLANS.lunes, title: 'Rodaje 10 km personalizado', targetDistanceKm: 10 },
    miercoles: {
      ...RUN_PLANS.miercoles,
      title: 'Series 8 × 400 m Burjassot',
      location: 'Pistas Burjassot',
    },
    viernes: {
      ...RUN_PLANS.viernes,
      title: 'Tirada 9 km fuerte',
      targetDistanceKm: 9,
    },
  };

  const migrated = migrateLegacyDefaultRunPlans(customSaved, RUN_PLANS);
  assert.equal(migrated.lunes.title, 'Rodaje 10 km personalizado');
  assert.equal(migrated.miercoles.title, 'Series 8 × 400 m Burjassot');
  assert.equal(migrated.viernes.title, 'Tirada 9 km fuerte');
});

test('sanitizeParsedTrainingPdf normalizes extracted run and strength sessions safely', () => {
  const result = sanitizeParsedTrainingPdf(
    {
      summary: 'Plan semana 4 CNP',
      runSessions: [
        {
          dayId: 'miercoles',
          title: 'Series 8 × 400 m',
          subtitle: 'Pista Burjassot',
          location: 'Pistas Burjassot',
          targetDistanceKm: 6.5,
          targetPaceLabel: "1'35\" / 400 m",
          structure: ['15 min calentamiento', '8x400m rec 1:30'],
          cues: ['Ritmo homogéneo'],
          isInterval: true,
          intervalReps: 8,
          intervalDistanceM: 400,
          intervalTargetSecMin: 95,
          intervalTargetSecMax: 100,
          intervalRestSec: 90,
        },
        {
          dayId: 'invalid_day' as 'lunes',
          title: 'Should be ignored',
        },
      ],
      strengthSessions: [
        {
          dayId: 'martes',
          name: 'Fuerza A PDF',
          subtitle: 'Dominadas y empuje',
          location: 'Nou Mestalla',
          duration: '60 min',
          exercises: [
            {
              title: 'Dominadas estrictas',
              sets: 5,
              targetReps: 6,
              restSec: 120,
              cue: 'Pausa abajo',
            },
          ],
        },
      ],
    },
    RUN_PLANS,
    STRENGTH_WORKOUTS
  );

  assert.equal(result.summary, 'Plan semana 4 CNP');
  assert.equal(Object.keys(result.runPlans).length, 1);
  assert.equal(result.runPlans.miercoles?.intervalReps, 8);
  assert.equal(result.runPlans.miercoles?.location, 'Pistas Burjassot');
  assert.equal(Object.keys(result.strengthPlans).length, 1);
  assert.equal(result.strengthPlans.martes?.steps[0]?.isPullup, true);
  assert.equal(result.strengthPlans.martes?.steps[0]?.sets, 5);
});
