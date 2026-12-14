import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatPsicoWhatsAppMessage,
  formatStudyWhatsAppMessage,
  formatTopicReadWhatsAppMessage,
  formatWorkoutWhatsAppMessage,
} from './whatsappShare';

test('formatWorkoutWhatsAppMessage addresses Raúl with real metrics, splits, HR, cadence, sensations, and PNG chartCard', () => {
  const payload = formatWorkoutWhatsAppMessage('Eduardo', {
    modality: 'run',
    title: 'Series 6 × 400 m',
    location: 'Pista Río Turia',
    date: '2026-12-04',
    durationMin: 42,
    distanceKm: 7.4,
    avgPaceSecPerKm: 255,
    cadenceSpm: 178,
    avgHr: 164,
    splits: ['400m: 1:18', '400m: 1:17', '400m: 1:16'],
    pullupsTotal: 0,
    totalSets: 6,
    effortRpe: 8,
    shoulderStatus: 'caution',
    lumbarStatus: 'ok',
    sensations: ['Piernas fuertes', 'Buena respiración'],
    notes: 'Última serie muy fuerte con técnica limpia',
    estimatedKcalBurn: 620,
  });

  assert.match(payload.message, /Hola Raúl/);
  assert.match(payload.message, /Pista Río Turia/);
  assert.match(payload.message, /7\.40 km/);
  assert.match(payload.message, /620 kcal/);
  assert.match(payload.message, /FC media 164 ppm/);
  assert.match(payload.message, /Cadencia 178 spm/);
  assert.match(payload.message, /Parciales: 400m: 1:18 \| 400m: 1:17 \| 400m: 1:16/);
  assert.match(payload.message, /Etiquetas: Piernas fuertes, Buena respiración/);
  assert.match(payload.message, /Hombro: Molestia leve/);
  assert.match(payload.message, /Zona lumbar: OK/);
  assert.equal(payload.chartCard.kind, 'workout');
  assert.equal(payload.chartCard.joints?.shoulder, 'caution');
  assert.equal(payload.chartCard.joints?.lumbar, 'ok');
  assert.ok(payload.chartCard.fileName.endsWith('.png'));
});

test('formatStudyWhatsAppMessage includes full breakdown with fallos, dudosas, time, BOE blocks, and wrong topics', () => {
  const payload = formatStudyWhatsAppMessage(
    'Eduardo',
    {
      label: 'Simulacro General',
      mode: 'simulacro',
      score: 6.45,
      correct: 71,
      wrong: 13,
      blank: 16,
      total: 100,
      timeSpent: 2145,
      dudaCount: 8,
      dudaRight: 5,
      dudaWrong: 3,
      scoreNoDudas: 6.1,
      blockStats: {
        A: { c: 42, w: 8, b: 10, t: 60 },
        B: { c: 15, w: 2, b: 3, t: 20 },
        C: { c: 14, w: 3, b: 3, t: 20 },
      },
      date: '2026-12-04T10:00:00Z',
    },
    5,
    undefined,
    {
      wrongTopicsSummary: [
        { tema: 14, count: 4 },
        { tema: 38, count: 2 },
      ],
      questions: [
        {
          id: 'q1',
          bloque: 'TEORIA',
          tema: 14,
          enunciado: 'Pregunta 1',
          opciones: [
            { texto: 'Correcta', esCorrecta: true },
            { texto: 'Falsa B', esCorrecta: false },
            { texto: 'Falsa C', esCorrecta: false },
          ],
          permitirBarajado: true,
          retroalimentacion: 'Exp 1',
          actualizadaBOE: true,
          origen: 'Drive',
        },
        {
          id: 'q2',
          bloque: 'TEORIA',
          tema: 14,
          enunciado: 'Pregunta 2',
          opciones: [
            { texto: 'Falsa A', esCorrecta: false },
            { texto: 'Correcta B', esCorrecta: true },
            { texto: 'Falsa C', esCorrecta: false },
          ],
          permitirBarajado: true,
          retroalimentacion: 'Exp 2',
          actualizadaBOE: true,
          origen: 'Drive',
        },
      ],
      answers: [0, 2],
      dudas: [false, true],
    }
  );

  assert.match(payload.message, /Hola Raúl/);
  assert.match(payload.message, /6\.45 \/ 10/);
  assert.match(payload.message, /35m 45s/);
  assert.match(payload.message, /71 aciertos · 13 fallos \(−0,5\) · 16 en blanco/);
  assert.match(payload.message, /Dudosas \(8\): 5 acertadas · 3 falladas · Nota sin arriesgar: 6\.10 \(\+0\.35 pts\)/);
  assert.match(payload.message, /Bloques BOE: BA: 42\/60 \(8F, 10B · 70%\)/);
  assert.match(payload.message, /Temas con fallos: T14 \(4F\), T38 \(2F\)/);
  assert.match(payload.message, /Respuestas \(2 preg\.\): 1:A✓ 2:C✗\(B\)\?/);
  assert.match(payload.message, /PDF completo del test con todas las preguntas y mis respuestas/);
  assert.ok(payload.studyQuizDetail, 'Must attach full studyQuizDetail for PDF generation');
  assert.doesNotMatch(payload.message, /Corte|APTO|BAJO CORTE/i);
  assert.equal(payload.chartCard.headlineValue, '6.45');
  assert.ok((payload.chartCard.bars?.length ?? 0) >= 4);
});

test('formatTopicReadWhatsAppMessage and formatPsicoWhatsAppMessage produce complete Raúl payloads', () => {
  const topicPayload = formatTopicReadWhatsAppMessage('Eduardo', 12, 'Derecho Penal General', '2026-12-04');
  assert.match(topicPayload.message, /Hola Raúl/);
  assert.match(topicPayload.message, /Tema 12/);
  assert.equal(topicPayload.chartCard.kind, 'topic_read');

  const psicoPayload = formatPsicoWhatsAppMessage(
    'Eduardo',
    {
      id: 'p1',
      date: '2026-12-04',
      label: 'Ómnibus Oficial',
      category: 'omnibus',
      score: 7.33,
      correct: 12,
      wrong: 3,
      blank: 0,
      total: 15,
      timeSpentSec: 325,
    },
    5.0
  );
  assert.match(psicoPayload.message, /Hola Raúl/);
  assert.match(psicoPayload.message, /7\.33 \/ 10/);
  assert.match(psicoPayload.message, /5m 25s/);
  assert.equal(psicoPayload.chartCard.kind, 'psicos');
});

test('formatWeightWhatsAppMessage includes full chronological weigh-in progress in text and PNG lineChart', async () => {
  const { formatWeightWhatsAppMessage, formatWeeklySummaryWhatsAppMessage, formatMonthlySummaryWhatsAppMessage } =
    await import('./whatsappShare');
  const { buildDefaultWeeklySchedule } = await import('./scheduleUtils');
  const { computeScheduleMetrics } = await import('./scheduleMetrics');

  const weights = [
    { date: '2026-11-10', weightKg: 92.4 },
    { date: '2026-11-20', weightKg: 91.0 },
    { date: '2026-12-01', weightKg: 89.6 },
  ];

  const payload = formatWeightWhatsAppMessage(
    'Eduardo',
    88.8,
    80.0,
    '2026-12-04',
    'En ayunas',
    'https://example.com/?coach=1',
    weights
  );

  assert.match(payload.message, /88\.8 kg/);
  assert.match(payload.message, /-3\.6 kg desde inicio/);
  assert.match(payload.message, /4 pesajes/);
  assert.ok(payload.chartCard.lineChart, 'Weight report PNG must carry a chronological lineChart');
  assert.equal(payload.chartCard.lineChart?.points.length, 4);
  assert.equal(payload.chartCard.lineChart?.points[0].value, 92.4);
  assert.equal(payload.chartCard.lineChart?.points[3].value, 88.8);
  assert.equal(payload.chartCard.lineChart?.targetValue, 80);

  const sched = buildDefaultWeeklySchedule();
  const schedMetrics = computeScheduleMetrics(sched, '2026-12-04', 'viernes', '12:00');
  const commonPeriod = {
    athleteName: 'Eduardo',
    dateIso: '2026-12-04',
    workoutsCount: 5,
    runKm: 28.5,
    strengthSessions: 2,
    pullupsTotal: 48,
    totalMinutes: 260,
    projected1000mSec: 255,
    target1000mSec: 215,
    currentWeightKg: 88.8,
    targetWeightKg: 80,
    allWeights: [...weights, { date: '2026-12-04', weightKg: 88.8 }],
    studyAvgScore: 7.42,
    studyCutoff: 7.05,
    studySimulacrosCount: 3,
    periodSimulacrosCount: 2,
    scheduleMetrics: schedMetrics,
    coachUrl: 'https://example.com/?coach=1',
  };

  const weekly = formatWeeklySummaryWhatsAppMessage(commonPeriod);
  assert.equal(weekly.kind, 'weekly_summary');
  assert.match(weekly.message, /SEMANAL/);
  assert.match(weekly.message, /28\.5 km/);
  assert.equal(weekly.chartCard.lineChart?.points.length, 4);

  const monthly = formatMonthlySummaryWhatsAppMessage(commonPeriod);
  assert.equal(monthly.kind, 'monthly_summary');
  assert.match(monthly.message, /MENSUAL/);
  assert.equal(monthly.chartCard.kind, 'monthly_summary');
});

