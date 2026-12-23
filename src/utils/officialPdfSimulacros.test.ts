import assert from 'node:assert/strict';
import test from 'node:test';
import type { WeeklyScheduleData } from '../types/schedule';
import type { PaperSimulacroPack } from './paperSimulacroBuilder';
import { computeResizedDimensions } from './examPhotoCompressor';
import {
  buildMailtoReportUrl,
  buildOfficialPdfSimulacroRecordFromPack,
  buildWhatsAppDirectUrl,
  computeOfficialSimulacroNota,
  formatOfficialSimulacroRaulMessage,
  reconstructPaperSimulacroPack,
  resolveTodayCorrectionTime,
  shouldTriggerCorrectionReminder,
  validateAndComputeSimulacroCorrection,
} from './officialPdfSimulacros';

test('computes official CNP simulacro score accurately and clamps at 0', () => {
  assert.equal(computeOfficialSimulacroNota(78, 12, 100), 7.2);
  assert.equal(computeOfficialSimulacroNota(60, 20, 100), 5);
  assert.equal(computeOfficialSimulacroNota(10, 40, 100), 0);
  assert.equal(computeOfficialSimulacroNota(100, 0, 100), 10);
});

test('validates correction counts and autocompletes blancas', () => {
  const ok = validateAndComputeSimulacroCorrection({
    aciertos: 75,
    fallos: 15,
    totalQuestions: 100,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.blancas, 10);
  assert.equal(ok.nota, 6.75);

  const overflow = validateAndComputeSimulacroCorrection({
    aciertos: 80,
    fallos: 25,
    blancas: 0,
    totalQuestions: 100,
  });
  assert.equal(overflow.valid, false);
  assert.ok(overflow.error);
});

test('compact serialization round-trips exact PaperSimulacroPack cleanly', () => {
  const pack: PaperSimulacroPack = {
    examCode: 'Edupol sim-4',
    modelo: 'B',
    scopeLabel: 'Simulacro Oficial CNP (60/20/20 · T1–T45)',
    totalQuestions: 2,
    uniqueQuestionsCount: 2,
    cycledCount: 0,
    timeMinutes: 50,
    cutoff: 5,
    candidateName: 'Opositor',
    blockCounts: { A: 1, B: 1, C: 0 },
    topicDistribution: {
      distinctTopicsCount: 2,
      totalOfficialTopics: 45,
      maxPerTopic: 1,
      maxTopicNumber: 1,
      armasCount: 0,
      perTopicCounts: { 1: 1, 28: 1 },
      excludedNonTeoriaCount: 0,
      availableTeoriaCount: 2,
      exceededOfficialCap: false,
      insufficientTeoriaPool: true,
      warningMessage: null,
    },
    questions: [
      {
        number: 1,
        id: 'q_001',
        bloque: 'TEORIA',
        boeBlock: 'A',
        tema: 1,
        enunciado: '¿Cuál es la forma política del Estado español según la Constitución?',
        opciones: [
          { texto: 'Monarquía parlamentaria', esCorrecta: true },
          { texto: 'República federal', esCorrecta: false },
          { texto: 'Estado confederal', esCorrecta: false },
        ],
        permitirBarajado: true,
        correctIndex: 0,
        correctLetter: 'A',
        retroalimentacion: 'Art. 1.3 CE.',
        actualizadaBOE: true,
        origen: 'Edupol',
      },
      {
        number: 2,
        id: 'q_002',
        bloque: 'TEORIA',
        boeBlock: 'B',
        tema: 28,
        enunciado: '¿Qué concepto define el proceso de interiorización de normas sociales?',
        opciones: [
          { texto: 'Anomia', esCorrecta: false },
          { texto: 'Socialización', esCorrecta: true },
          { texto: 'Estratificación', esCorrecta: false },
        ],
        permitirBarajado: true,
        correctIndex: 1,
        correctLetter: 'B',
        retroalimentacion: 'Tema 28 Sociología.',
        actualizadaBOE: true,
        origen: 'Edupol',
      },
    ],
  };

  const record = buildOfficialPdfSimulacroRecordFromPack({
    pack,
    simNumber: 4,
    userId: 'uid_123',
    createdAtIso: '2026-12-22T10:00:00.000Z',
  });
  assert.equal(record.number, 4);
  assert.equal(record.title, 'Simulacro Oficial #4');
  assert.equal(record.model, 'B');
  assert.equal(record.status, 'pendiente');

  const rebuilt = reconstructPaperSimulacroPack(record);
  assert.ok(rebuilt);
  assert.equal(rebuilt.examCode, 'Edupol sim-4');
  assert.equal(rebuilt.modelo, 'B');
  assert.equal(rebuilt.questions.length, 2);
  assert.equal(rebuilt.questions[0].correctLetter, 'A');
  assert.equal(rebuilt.questions[1].correctLetter, 'B');
});

test('resolves correction time from active schedule (dedicated correction, simulacro end, or default)', () => {
  const schedule: WeeklyScheduleData = {
    aiSummary: '',
    dailyHistory: {},
    days: {
      lunes: [],
      martes: [
        {
          id: 'b1',
          start: '17:00',
          end: '18:00',
          title: 'Corrección simulacro semanal',
          category: 'estudio',
          note: '',
          done: false,
        },
      ],
      miercoles: [
        {
          id: 'b2',
          start: '18:00',
          end: '19:30',
          title: 'Simulacro + Corrección CNP',
          category: 'estudio',
          note: '',
          done: false,
        },
      ],
      jueves: [],
      viernes: [],
      sabado: [
        {
          id: 'b3',
          start: '12:00',
          end: '13:00',
          title: 'Estudio Bloque 1 · Simulacro Oficial',
          category: 'estudio',
          note: 'Examen 100 preguntas',
          done: false,
        },
      ],
      domingo: [],
    },
  };

  // Tuesday 2026-12-22 -> dedicated Corrección starts at 17:00
  const tue = resolveTodayCorrectionTime(schedule, '2026-12-22', '20:00');
  assert.equal(tue.timeHHMM, '17:00');
  assert.equal(tue.source, 'schedule_correction');

  // Wednesday 2026-12-23 -> Simulacro + Corrección ends at 19:30
  const wed = resolveTodayCorrectionTime(schedule, '2026-12-23', '20:00');
  assert.equal(wed.timeHHMM, '19:30');
  assert.equal(wed.source, 'schedule_simulacro_end');

  // Saturday 2026-12-26 -> Simulacro Oficial ends at 13:00
  const sat = resolveTodayCorrectionTime(schedule, '2026-12-26', '20:00');
  assert.equal(sat.timeHHMM, '13:00');
  assert.equal(sat.source, 'schedule_simulacro_end');

  // Thursday 2026-12-24 -> no simulacro block -> editable default 20:30
  const thu = resolveTodayCorrectionTime(schedule, '2026-12-24', '20:30');
  assert.equal(thu.timeHHMM, '20:30');
  assert.equal(thu.source, 'default');
});

test('triggers correction reminder only when enabled, time reached, pending exists, and not dismissed today', () => {
  assert.equal(
    shouldTriggerCorrectionReminder({
      alarmEnabled: true,
      nowMinutesOfDay: 20 * 60 + 5,
      targetMinutesOfDay: 20 * 60,
      todayIso: '2026-12-22',
      hasPendingSimulacro: true,
      lastDismissedDate: null,
    }),
    true
  );

  // Dismissed today -> suppressed
  assert.equal(
    shouldTriggerCorrectionReminder({
      alarmEnabled: true,
      nowMinutesOfDay: 20 * 60 + 5,
      targetMinutesOfDay: 20 * 60,
      todayIso: '2026-12-22',
      hasPendingSimulacro: true,
      lastDismissedDate: '2026-12-22',
    }),
    false
  );

  // Before time -> suppressed
  assert.equal(
    shouldTriggerCorrectionReminder({
      alarmEnabled: true,
      nowMinutesOfDay: 19 * 60 + 59,
      targetMinutesOfDay: 20 * 60,
      todayIso: '2026-12-22',
      hasPendingSimulacro: true,
      lastDismissedDate: null,
    }),
    false
  );
});

test('formats Raúl message with zero cutoff references and builds WhatsApp/mailto URLs', () => {
  const msg = formatOfficialSimulacroRaulMessage({
    title: 'Simulacro Oficial #2',
    date: '2026-12-22T18:30:00.000Z',
    aciertos: 78,
    fallos: 12,
    blancas: 10,
    nota: 7.2,
    notes: 'Repasar Tema 18 y Tema 26',
    errorsByTopic: [
      { tema: 18, label: 'T18 · Derecho Penal Especial', count: 4, questionNumbers: [4, 12, 31, 48] },
      { tema: 26, label: 'T26 · Derechos Humanos', count: 2, questionNumbers: [19, 65] },
    ],
    reportUrl: 'https://app.example/?report=rep_0123456789abcdef01234567',
  });

  assert.ok(msg.includes('📋 Simulacro Oficial CNP — Simulacro Oficial #2 (22/12/2026)'));
  assert.ok(msg.includes('✅ Aciertos: 78 | ❌ Fallos: 12 | ⬜ Blancas: 10'));
  assert.ok(msg.includes('🎯 Nota: 7.20 / 10'));
  assert.ok(msg.includes('📌 Temas con más fallos: T18 (4), T26 (2)'));
  assert.ok(msg.includes('📝 Observaciones: Repasar Tema 18 y Tema 26'));
  assert.ok(
    msg.includes('📸 Hoja A9 y detalle de fallos: https://app.example/?report=rep_0123456789abcdef01234567')
  );
  assert.equal(/corte/i.test(msg), false);

  const wa = buildWhatsAppDirectUrl('+34 612 345 678', msg);
  assert.ok(wa.startsWith('https://wa.me/34612345678?text='));

  const mail = buildMailtoReportUrl('raul@academia.es', 'Simulacro Oficial #2', msg);
  assert.ok(mail.startsWith('mailto:raul%40academia.es?subject='));
});

test('computes compressed photo dimensions keeping max edge <= 1000px', () => {
  assert.deepEqual(computeResizedDimensions(4000, 3000, 1000), { width: 1000, height: 750 });
  assert.deepEqual(computeResizedDimensions(1500, 3000, 1000), { width: 500, height: 1000 });
  assert.deepEqual(computeResizedDimensions(800, 600, 1000), { width: 800, height: 600 });
});
