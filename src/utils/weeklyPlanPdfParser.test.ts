import test from 'node:test';
import assert from 'node:assert/strict';
import { RUN_PLANS, STRENGTH_WORKOUTS } from '../data/workouts';
import { WEEKLY_MENU } from '../data/nutritionData';
import { buildDefaultWeeklySchedule } from './scheduleUtils';
import {
  parseMasterWeeklyPdfText,
  parseWeeklyNutritionPdfText,
  parseWeeklySchedulePdfText,
  parseWeeklyStudyPlanPdfText,
  parseWeeklyTrainingPdfText,
} from './weeklyPlanPdfParser';

test('parseWeeklySchedulePdfText extracts days, times, and categories from a weekly schedule PDF', () => {
  const base = buildDefaultWeeklySchedule({
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
  });

  const sample = `
HORARIO SEMANAL OPOSICIÓN CNP

LUNES 7 DE DICIEMBRE
08:00 - 09:00 Desayuno completo con café
09:00 - 11:00 Estudio Tema 14 · Ley 4/2015
12:00 - 13:00 Carrera Turia 8 km
14:00 - 15:00 Comida arroz con pollo

JUEVES (10/12)
10:00 - 11:00 Desayuno tardío especial
11:00 - 13:00 Estudio Tema 22 · Simulacro 50 preg
18:00 - 19:00 Gimnasio Fuerza B
`;

  const result = parseWeeklySchedulePdfText(sample, base.days);
  assert.deepEqual(result.updatedDayKeys, ['lunes', 'jueves']);
  assert.equal(result.days.lunes.length, 4);
  assert.equal(result.days.lunes[0].category, 'comida');
  assert.equal(result.days.lunes[1].category, 'estudio');
  assert.equal(result.days.lunes[2].category, 'entreno');
  assert.equal(result.dailyTopics.lunes, 14);
  assert.equal(result.dailyTopics.jueves, 22);
  assert.equal(result.days.jueves.length, 3);
  assert.equal(result.days.jueves[0].start, '10:00');
  assert.equal(result.days.jueves[0].title, 'Desayuno tardío especial');
});

test('parseWeeklyTrainingPdfText extracts running and strength sessions locally without AI', () => {
  const sample = `
RUTINA SEMANAL PREPARADOR FÍSICO

LUNES
Rodaje aeróbico largo 10 km en el Turia a ritmo 5:15/km
Calentamiento 10 min + 10 km suaves

MARTES
Fuerza Tren Superior CNP
Dominadas lastradas 5x4 (2 min descanso)
Press banca mancuernas 4x8 (90s)
Remo en polea baja 4x10 (75s)

MIÉRCOLES
Series rápidas 8x400m en pistas Burjassot a 4:10/km
`;

  const result = parseWeeklyTrainingPdfText(sample, RUN_PLANS, STRENGTH_WORKOUTS);
  assert.ok(result.runPlans.lunes);
  assert.equal(result.runPlans.lunes?.targetDistanceKm, 10);
  assert.ok(result.runPlans.miercoles);
  assert.equal(result.runPlans.miercoles?.isInterval, true);
  assert.equal(result.runPlans.miercoles?.intervalReps, 8);
  assert.equal(result.runPlans.miercoles?.intervalDistanceM, 400);
  assert.ok(result.strengthPlans.martes);
  assert.equal(result.strengthPlans.martes?.steps.length, 3);
  assert.equal(result.strengthPlans.martes?.steps[0].sets, 5);
  assert.equal(result.strengthPlans.martes?.steps[0].targetReps, 4);
});

test('parseWeeklyNutritionPdfText updates weekly menu meals and macros per day', () => {
  const sample = `
MENÚ SEMANAL PLAN DÉFICIT · Objetivo diario: 2100 kcal · 155g proteína

LUNES
Desayuno: Porridge de avena con proteína whey y arándanos (490 kcal, 34g proteína)
Comida: Salmón al horno con quinoa y brócoli (690 kcal, 52g P)
Merienda: Yogur griego 0% con nueces (250 kcal, 20g proteína)
Cena: Pechuga de pavo con ensalada completa (610 kcal, 55g P)

JUEVES
Desayuno: Tostadas de centeno con salmón ahumado y huevo (510 kcal, 32g proteína)
Comida: Ternera a la plancha con patata asada (680 kcal, 56g proteína)
`;

  const result = parseWeeklyNutritionPdfText(sample, WEEKLY_MENU);
  assert.deepEqual(result.updatedDayIds, ['lun', 'jue']);
  assert.equal(result.totalMeals, 6);
  assert.equal(result.detectedKcalGoal, 2100);
  assert.equal(result.detectedProtGoal, 155);

  const lun = result.menu.find((d) => d.id === 'lun')!;
  assert.match(lun.meals[0].options[0].name, /Porridge de avena/i);
  assert.equal(lun.meals[0].options[0].kcal, 490);
  assert.equal(lun.meals[0].options[0].prot, 34);
  assert.equal(lun.meals[0].options.length, 3);

  const jue = result.menu.find((d) => d.id === 'jue')!;
  assert.match(jue.meals[0].options[0].name, /Tostadas de centeno/i);
});

test('parseWeeklyStudyPlanPdfText maps daily BOE topics and exam cutoff from study plan PDF', () => {
  const sample = `
PLANIFICACIÓN SEMANAL DE ESTUDIO EDUPOL
Nota de corte objetivo: 7.35

Lunes: Tema 4 - La Unión Europea
Martes: T14 Seguridad Ciudadana y repaso T9
Miércoles: Tema 16 Derecho Penal I
Jueves: Tema 26 Protección de Datos
Viernes: Simulacro general + Tema 39 Redes
`;

  const result = parseWeeklyStudyPlanPdfText(sample);
  assert.equal(result.detectedCutoff, 7.35);
  assert.equal(result.dailyTopics.lunes, 4);
  assert.equal(result.dailyTopics.martes, 14);
  assert.deepEqual(result.allTopicsByDay.martes, [14, 9]);
  assert.equal(result.dailyTopics.miercoles, 16);
  assert.equal(result.dailyTopics.jueves, 26);
  assert.equal(result.dailyTopics.viernes, 39);
});

test('parseMasterWeeklyPdfText distributes hours, study topics, meals, and workouts from one weekly PDF', () => {
  const base = buildDefaultWeeklySchedule({
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
  });

  const combinedWeeklyPdf = `
PLAN SEMANAL COMPLETO OPOSICIÓN CNP

LUNES 7 DE DICIEMBRE
08:00 - 09:00 Desayuno: Tortilla francesa con avena y café (510 kcal, 35g proteína)
09:00 - 11:30 Estudio Tema 14 y T.9 Seguridad Ciudadana
12:00 - 13:00 Rodaje aeróbico 9 km en el Turia a 5:20/km
14:00 - 15:00 Comida: Arroz integral con pechuga de pollo (670 kcal, 56g P)

MARTES 8 DE DICIEMBRE
09:00 - 11:00 Estudio Tema 22 Derechos Humanos
18:00 - 19:15 Fuerza Tren Superior:
Dominadas estrictas 5x5 (2 min)
Press militar 4x8 (90s)
`;

  const dist = parseMasterWeeklyPdfText({
    text: combinedWeeklyPdf,
    currentDays: base.days,
    currentMenu: WEEKLY_MENU,
    currentRunPlans: RUN_PLANS,
    currentStrengthPlans: STRENGTH_WORKOUTS,
  });

  assert.equal(dist.hasAnyUpdate, true);
  assert.equal(dist.hasScheduleUpdate, true);
  assert.equal(dist.hasStudyUpdate, true);
  assert.equal(dist.hasNutritionUpdate, true);
  assert.equal(dist.hasTrainingUpdate, true);
  assert.equal(dist.mergedDailyTopics.lunes, 14);
  assert.equal(dist.mergedDailyTopics.martes, 22);
  assert.deepEqual(dist.mergedAllTopicsByDay.lunes, [14, 9]);
  assert.equal(dist.training.runPlans.lunes?.targetDistanceKm, 9);
  assert.equal(dist.training.strengthPlans.martes?.steps.length, 2);
  assert.ok(dist.highlights.length >= 4);
});

test('2-PDF master scopes isolate nutrition_only from schedule_study_training and slice monthly schedules by active week', () => {
  const base = buildDefaultWeeklySchedule({
    strengthPlans: STRENGTH_WORKOUTS,
    runPlans: RUN_PLANS,
  });

  const monthlySchedulePdf = `
PLANIFICACIÓN MENSUAL OPOSICIÓN CNP

SEMANA 1
LUNES
09:00 - 11:00 Estudio Tema 4 · Unión Europea
18:00 - 19:00 Rodaje aeróbico 7 km en el Turia a 5:30/km

SEMANA 2
LUNES
09:00 - 11:00 Estudio Tema 14 · Seguridad Ciudadana
18:00 - 19:00 Rodaje aeróbico 11 km en el Turia a 5:05/km
`;

  // 2026-12-10 is day 10 of month => Week 2
  const schedOnly = parseMasterWeeklyPdfText({
    text: monthlySchedulePdf,
    currentDays: base.days,
    currentMenu: WEEKLY_MENU,
    currentRunPlans: RUN_PLANS,
    currentStrengthPlans: STRENGTH_WORKOUTS,
    scope: 'schedule_study_training',
    referenceDateIso: '2026-12-10',
  });

  assert.equal(schedOnly.detectedPlanPeriod, 'mensual');
  assert.match(schedOnly.selectedWeekLabel || '', /SEMANA 2/i);
  assert.equal(schedOnly.mergedDailyTopics.lunes, 14);
  assert.equal(schedOnly.training.runPlans.lunes?.targetDistanceKm, 11);
  assert.equal(schedOnly.hasNutritionUpdate, false, 'Schedule PDF must not overwrite nutrition');

  const dietOnly = parseMasterWeeklyPdfText({
    text: `
MENÚ SEMANAL · Objetivo 2150 kcal · 160g proteína
LUNES
Desayuno: Avena con claras (480 kcal, 36g proteína)
Comida: Pollo con arroz (690 kcal, 55g proteína)
09:00 - 11:00 Estudio Tema 22
`,
    currentDays: base.days,
    currentMenu: WEEKLY_MENU,
    currentRunPlans: RUN_PLANS,
    currentStrengthPlans: STRENGTH_WORKOUTS,
    scope: 'nutrition_only',
  });

  assert.equal(dietOnly.hasNutritionUpdate, true);
  assert.equal(dietOnly.hasScheduleUpdate, false, 'Nutrition PDF must not overwrite schedule');
  assert.equal(dietOnly.hasTrainingUpdate, false, 'Nutrition PDF must not overwrite training');
  assert.equal(dietOnly.hasStudyUpdate, false, 'Nutrition PDF must not overwrite study topics');
});

