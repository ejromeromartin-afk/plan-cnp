import assert from 'node:assert/strict';
import test from 'node:test';
import { RUN_PLANS, STRENGTH_WORKOUTS } from '../data/workouts';
import type { ScheduleBlock } from '../types/schedule';
import {
  buildDefaultWeeklyTrainingPlan,
  deserializeWeeklyTrainingPlanFromFirestore,
  getNextDayKey,
  normalizeParsedWeeklyTrainingPlan,
  normalizeWeeklyTrainingType,
  serializeWeeklyTrainingPlanForFirestore,
  weeklyDayToRunWorkoutPlan,
  weeklyDayToStrengthWorkoutPlan,
} from './weeklyTrainingPlan';

test('getNextDayKey wraps cleanly from domingo to lunes', () => {
  assert.equal(getNextDayKey('lunes'), 'martes');
  assert.equal(getNextDayKey('sabado'), 'domingo');
  assert.equal(getNextDayKey('domingo'), 'lunes');
});

test('normalizeWeeklyTrainingType handles accents and fallback hints', () => {
  assert.equal(normalizeWeeklyTrainingType('Recuperación'), 'Recuperacion');
  assert.equal(normalizeWeeklyTrainingType('carrera'), 'Carrera');
  assert.equal(normalizeWeeklyTrainingType('FUERZA'), 'Fuerza');
  assert.equal(normalizeWeeklyTrainingType('', 'Series 6×200m en pistas'), 'Carrera');
  assert.equal(normalizeWeeklyTrainingType('', 'Sauna y Piscina contrastes'), 'Recuperacion');
  assert.equal(normalizeWeeklyTrainingType('', 'Descanso total'), 'Descanso');
});

test('normalizeParsedWeeklyTrainingPlan sanitizes 7-day PDF output and cross-fills horario from scheduleDays', () => {
  const scheduleDays: Partial<Record<'lunes' | 'martes' | 'miercoles', ScheduleBlock[]>> = {
    lunes: [
      {
        id: 'b1',
        start: '16:00',
        end: '17:00',
        title: 'Rodaje Turia 5 km',
        category: 'entreno',
        note: '',
        done: false,
        status: 'pending',
      },
    ],
  };

  const result = normalizeParsedWeeklyTrainingPlan(
    {
      lunes: {
        tituloCorto: 'Rodaje 5 km',
        tipo: 'Carrera',
        horario: '',
        ubicacion: 'Turia',
        subtituloRitmo: '5\'50"-6\'00"/km · 30 min',
        descripcion: 'Calentamiento 5 min suave.\nBloque principal: 5 km continuos a 5\'55"/km.\nEstiramientos 5 min.',
        ejercicios: [],
      },
      martes: {
        tituloCorto: 'Fuerza A',
        tipo: 'Fuerza',
        horario: '16:00-17:15',
        ubicacion: 'Gym',
        subtituloRitmo: 'Tirón + Dominadas + Core',
        descripcion: 'Activación de hombro + bloque de fuerza principal + circuito core.',
        ejercicios: [
          {
            bloque: 'Activación',
            ejercicio: 'Rotación externa con goma',
            seriesReps: '2×15',
            descanso: '45"',
            claveTecnica: 'Codo pegado al costado, proteger infraespinoso.',
          },
          {
            bloque: 'Fuerza 1.º',
            ejercicio: 'Dominadas pronas estrictas',
            seriesReps: '5×6',
            descanso: '2\'00"',
            claveTecnica: 'Barbilla sobre la barra, bajada controlada 2s.',
          },
        ],
      },
      miercoles: {
        tituloCorto: 'Series 6×200m',
        tipo: 'Carrera',
        horario: '16:00-17:00',
        ubicacion: 'Pistas',
        subtituloRitmo: '50"-54" · Rec. 2\'00"',
        descripcion: 'Calentamiento 10 min + técnica.\n6×200m entre 50" y 54" con Rec. 2\'00" caminando.\nVuelta a la calma 8 min.',
        ejercicios: [],
      },
      jueves: {
        tituloCorto: 'Fuerza B',
        tipo: 'Fuerza',
        horario: '16:00-17:15',
        ubicacion: 'Gym',
        subtituloRitmo: 'Empuje + Pierna + Circuito',
        descripcion: 'Fuerza tren inferior y empuje.',
        ejercicios: [
          {
            bloque: 'Fuerza 1.º',
            ejercicio: 'Sentadilla búlgara',
            seriesReps: '4×8',
            descanso: '90"',
            claveTecnica: 'Rodilla alineada con puntera.',
          },
        ],
      },
      viernes: {
        tituloCorto: 'Tirada 7.5–8 km',
        tipo: 'Carrera',
        horario: '16:00-17:10',
        ubicacion: 'Turia',
        subtituloRitmo: '5\'40"-5\'50"/km',
        descripcion: 'Tirada larga progresiva.',
        ejercicios: [],
      },
      sabado: {
        tituloCorto: 'Sauna y Piscina',
        tipo: 'Recuperacion',
        horario: '11:00-12:00',
        ubicacion: 'Activa Club',
        subtituloRitmo: 'Contrastes frío/calor',
        descripcion: '20 min natación suave + 2 ciclos de sauna y contraste frío.',
        ejercicios: [],
      },
      domingo: {
        tituloCorto: 'Descanso total',
        tipo: 'Descanso',
        horario: '',
        ubicacion: 'Casa',
        subtituloRitmo: 'Día libre',
        descripcion: 'Recuperación completa.',
        ejercicios: [],
      },
    },
    scheduleDays
  );

  assert.equal(result.hasTrainingPlanDetail, true);
  assert.equal(result.activeTrainingDaysCount, 6);
  assert.equal(result.totalExercisesCount, 3);
  assert.equal(result.plan.lunes.horario, '16:00-17:00');
  assert.equal(result.plan.miercoles.tituloCorto, 'Series 6×200m');
  assert.equal(result.plan.martes.ejercicios.length, 2);

  // Convert Wednesday to RunWorkoutPlan and verify interval parsing
  const wedRun = weeklyDayToRunWorkoutPlan('miercoles', result.plan.miercoles);
  assert.equal(wedRun.id, 'miercoles');
  assert.equal(wedRun.isInterval, true);
  assert.equal(wedRun.intervalReps, 6);
  assert.equal(wedRun.intervalDistanceM, 200);
  assert.equal(wedRun.intervalTargetSecMin, 50);
  assert.equal(wedRun.intervalTargetSecMax, 54);
  assert.equal(wedRun.intervalRestSec, 120);

  // Convert Friday range distance
  const friRun = weeklyDayToRunWorkoutPlan('viernes', result.plan.viernes);
  assert.equal(friRun.targetDistanceKm, 7.8);

  // Convert Tuesday to StrengthWorkoutPlan
  const tueStrength = weeklyDayToStrengthWorkoutPlan('martes', result.plan.martes);
  assert.equal(tueStrength.id, 'martes');
  assert.equal(tueStrength.steps.length, 2);
  assert.equal(tueStrength.steps[0].phaseTone, 'amber');
  assert.equal(tueStrength.steps[1].isPullup, true);
  assert.equal(tueStrength.steps[1].sets, 5);
  assert.equal(tueStrength.steps[1].targetReps, 6);
  assert.equal(tueStrength.steps[1].rest, 120);

  // Firestore round-trip
  const serialized = serializeWeeklyTrainingPlanForFirestore('uid_123', result.plan, 'Semana_12.pdf');
  const decoded = deserializeWeeklyTrainingPlanFromFirestore(serialized);
  assert.ok(decoded);
  assert.equal(decoded.sourceLabel, 'Semana_12.pdf');
  assert.equal(decoded.days.miercoles.tituloCorto, 'Series 6×200m');
  assert.equal(decoded.days.martes.ejercicios[1].ejercicio, 'Dominadas pronas estrictas');
});

test('buildDefaultWeeklyTrainingPlan maps all 7 days cleanly from base plans', () => {
  const def = buildDefaultWeeklyTrainingPlan(RUN_PLANS, STRENGTH_WORKOUTS);
  assert.equal(def.lunes.tipo, 'Carrera');
  assert.equal(def.martes.tipo, 'Fuerza');
  assert.ok(def.martes.ejercicios.length > 0);
  assert.equal(def.sabado.tipo, 'Recuperacion');
  assert.equal(def.domingo.tipo, 'Descanso');
});

test('serializeWeeklyTrainingPlanForFirestore enforces exact Firestore rules schema & bounds', () => {
  const def = buildDefaultWeeklyTrainingPlan(RUN_PLANS, STRENGTH_WORKOUTS);
  const longSource = 'Horario_Semana_CNP_'.repeat(20);
  const serialized = serializeWeeklyTrainingPlanForFirestore(
    'SM6IYnNZ85hlGYCYhjc6rUcsK7f1',
    def,
    longSource
  );

  assert.deepEqual(Object.keys(serialized).sort(), ['days', 'sourceLabel', 'userId']);
  assert.equal(serialized.userId, 'SM6IYnNZ85hlGYCYhjc6rUcsK7f1');
  assert.ok(/^[a-zA-Z0-9_-]{1,128}$/.test(serialized.userId));
  assert.ok(serialized.sourceLabel.length <= 200);

  const dayKeys = Object.keys(serialized.days).sort();
  assert.deepEqual(dayKeys, [
    'domingo',
    'jueves',
    'lunes',
    'martes',
    'miercoles',
    'sabado',
    'viernes',
  ]);

  for (const dk of dayKeys as Array<keyof typeof serialized.days>) {
    const day = serialized.days[dk];
    assert.equal(typeof day, 'object');
    assert.ok(day.tituloCorto.length >= 1 && day.tituloCorto.length <= 80);
    assert.ok(['Carrera', 'Fuerza', 'Recuperacion', 'Descanso'].includes(day.tipo));
    assert.ok(day.horario.length <= 40);
    assert.ok(day.ubicacion.length <= 80);
    assert.ok(day.subtituloRitmo.length <= 140);
    assert.ok(day.descripcion.length <= 2600);
    assert.ok(Array.isArray(day.ejercicios) && day.ejercicios.length <= 40);
    // Ensure zero undefined values anywhere in JSON payload
    assert.equal(JSON.stringify(day).includes('undefined'), false);
  }
});

