import assert from 'node:assert/strict';
import test from 'node:test';
import { RUN_PLANS, STRENGTH_WORKOUTS } from '../data/workouts';
import { buildDefaultWeeklySchedule } from './scheduleUtils';
import { formatTodayDateEs, resolveTodayTraining } from './todayTraining';

const defaultSchedule = buildDefaultWeeklySchedule({
  strengthPlans: STRENGTH_WORKOUTS,
  runPlans: RUN_PLANS,
});

test('formatTodayDateEs formats Spanish weekday and calendar date cleanly', () => {
  assert.equal(formatTodayDateEs('miercoles', '2026-12-02'), 'Miércoles, 2 de diciembre');
  assert.equal(formatTodayDateEs('lunes', '2026-01-05'), 'Lunes, 5 de enero');
});

test('resolveTodayTraining maps Lunes, Miércoles, Viernes to Carrera with exact run day and schedule time', () => {
  const mon = resolveTodayTraining({
    dayKey: 'lunes',
    todayIso: '2026-11-30',
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
    weeklySchedule: defaultSchedule,
  });
  assert.equal(mon.modality, 'run');
  assert.equal(mon.recommendedSubTab, 'carrera');
  assert.equal(mon.recommendedRunDay, 'lunes');
  assert.equal(mon.title, RUN_PLANS.lunes.title);
  assert.ok(mon.scheduledTimeWindow);

  const wed = resolveTodayTraining({
    dayKey: 'miercoles',
    todayIso: '2026-12-02',
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
    weeklySchedule: defaultSchedule,
  });
  assert.equal(wed.modality, 'run');
  assert.equal(wed.recommendedSubTab, 'carrera');
  assert.equal(wed.recommendedRunDay, 'miercoles');
  assert.equal(wed.title, RUN_PLANS.miercoles.title);
  assert.equal(wed.scheduledTimeWindow, '08:30 – 09:30');

  const fri = resolveTodayTraining({
    dayKey: 'viernes',
    todayIso: '2026-12-04',
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
    weeklySchedule: defaultSchedule,
  });
  assert.equal(fri.modality, 'run');
  assert.equal(fri.recommendedSubTab, 'carrera');
  assert.equal(fri.recommendedRunDay, 'viernes');
});

test('resolveTodayTraining maps Martes and Jueves to Fuerza with exact strength day', () => {
  const tue = resolveTodayTraining({
    dayKey: 'martes',
    todayIso: '2026-12-01',
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
    weeklySchedule: defaultSchedule,
  });
  assert.equal(tue.modality, 'strength');
  assert.equal(tue.recommendedSubTab, 'fuerza');
  assert.equal(tue.recommendedStrengthDay, 'martes');
  assert.equal(tue.title, STRENGTH_WORKOUTS.martes.name);

  const thu = resolveTodayTraining({
    dayKey: 'jueves',
    todayIso: '2026-12-03',
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
    weeklySchedule: defaultSchedule,
  });
  assert.equal(thu.modality, 'strength');
  assert.equal(thu.recommendedSubTab, 'fuerza');
  assert.equal(thu.recommendedStrengthDay, 'jueves');
  assert.equal(thu.title, STRENGTH_WORKOUTS.jueves.name);
});

test('resolveTodayTraining maps Sábado to recovery and Domingo to rest with next workout hint', () => {
  const sat = resolveTodayTraining({
    dayKey: 'sabado',
    todayIso: '2026-12-05',
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
    weeklySchedule: defaultSchedule,
  });
  assert.equal(sat.modality, 'recovery');
  assert.match(sat.title, /Piscina/i);
  assert.ok(sat.nextWorkoutHint?.includes(RUN_PLANS.lunes.title));

  const sun = resolveTodayTraining({
    dayKey: 'domingo',
    todayIso: '2026-12-06',
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
    weeklySchedule: defaultSchedule,
  });
  assert.equal(sun.modality, 'rest');
  assert.match(sun.title, /Descanso/i);
  assert.ok(sun.nextWorkoutHint?.includes(RUN_PLANS.lunes.title));
});

test('resolveTodayTraining detects when today already has a logged workout', () => {
  const res = resolveTodayTraining({
    dayKey: 'miercoles',
    todayIso: '2026-12-02',
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
    weeklySchedule: defaultSchedule,
    logs: [
      {
        id: 'log-1',
        userId: 'local',
        date: '2026-12-02',
        dayKey: 'miercoles',
        modality: 'run',
        title: 'Series 6x400',
        location: 'Turia',
        durationMin: 45,
        estimatedKcalBurn: 420,
        distanceKm: 5.5,
        avgPaceSecPerKm: 320,
        cadenceSpm: 174,
        avgHr: 162,
        splits: [],
        pullupsTotal: 0,
        totalSets: 0,
        effortRpe: 8,
        shoulderStatus: 'ok',
        lumbarStatus: 'ok',
        sensations: [],
        notes: '',
        source: 'manual',
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });
  assert.equal(res.completedToday, true);
});

test('resolveTodayTraining dynamically drives banner and tomorrow hint from weeklyTrainingPlan', () => {
  const dynamicPlan = {
    lunes: {
      tituloCorto: 'Rodaje 5 km',
      tipo: 'Carrera' as const,
      horario: '16:00-17:00',
      ubicacion: 'Turia',
      subtituloRitmo: '5\'50"-6\'00"/km · 30 min',
      descripcion: 'Rodaje suave aeróbico en el cauce del Turia.',
      ejercicios: [],
    },
    martes: {
      tituloCorto: 'Fuerza A',
      tipo: 'Fuerza' as const,
      horario: '16:00-17:15',
      ubicacion: 'Gym',
      subtituloRitmo: 'Dominadas + Tirón',
      descripcion: 'Rutina de fuerza A.',
      ejercicios: [
        {
          bloque: 'Fuerza 1.º',
          ejercicio: 'Dominadas',
          seriesReps: '4×8',
          descanso: '2\'00"',
          claveTecnica: 'Estrictas',
        },
      ],
    },
    miercoles: {
      tituloCorto: 'Series 6×200m',
      tipo: 'Carrera' as const,
      horario: '16:00-17:00',
      ubicacion: 'Pistas',
      subtituloRitmo: '50"-54" · Rec. 2\'00"',
      descripcion: 'Calentamiento + 6×200m en pista.',
      ejercicios: [],
    },
    jueves: {
      tituloCorto: 'Fuerza B',
      tipo: 'Fuerza' as const,
      horario: '16:00-17:15',
      ubicacion: 'Gym',
      subtituloRitmo: 'Pierna + Empuje',
      descripcion: 'Rutina de fuerza B.',
      ejercicios: [],
    },
    viernes: {
      tituloCorto: 'Tirada 7.5–8 km',
      tipo: 'Carrera' as const,
      horario: '16:00-17:10',
      ubicacion: 'Turia',
      subtituloRitmo: '5\'40"/km',
      descripcion: 'Tirada larga.',
      ejercicios: [],
    },
    sabado: {
      tituloCorto: 'Sauna y Piscina',
      tipo: 'Recuperacion' as const,
      horario: '11:00-12:00',
      ubicacion: 'Activa Club',
      subtituloRitmo: 'Contrastes',
      descripcion: 'Natación suave y contrastes.',
      ejercicios: [],
    },
    domingo: {
      tituloCorto: 'Descanso total',
      tipo: 'Descanso' as const,
      horario: '',
      ubicacion: 'Casa',
      subtituloRitmo: 'Sin carga física',
      descripcion: 'Descanso completo.',
      ejercicios: [],
    },
  };

  const sun = resolveTodayTraining({
    dayKey: 'domingo',
    todayIso: '2026-12-06',
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
    weeklyTrainingPlan: dynamicPlan,
    weeklySchedule: defaultSchedule,
  });
  assert.equal(sun.modality, 'rest');
  assert.equal(sun.title, 'Descanso total');
  assert.equal(sun.nextWorkoutHint, 'Mañana lunes toca: Rodaje 5 km');

  const wed = resolveTodayTraining({
    dayKey: 'miercoles',
    todayIso: '2026-12-02',
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
    weeklyTrainingPlan: dynamicPlan,
    weeklySchedule: defaultSchedule,
  });
  assert.equal(wed.modality, 'run');
  assert.equal(wed.title, 'Series 6×200m');
  assert.equal(wed.scheduledTimeWindow, '16:00 – 17:00');
  assert.equal(wed.nextWorkoutHint, 'Mañana jueves toca: Fuerza B');
});

