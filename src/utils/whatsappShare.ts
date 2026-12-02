import type { StudyHistoryRecord } from '../types/study';
import type { WorkoutLog } from '../types/training';
import type { ScheduleAdherenceMetrics } from './scheduleMetrics';
import { formatClock, formatPace } from './trainingMath';

export interface WhatsAppSharePayload {
  kind: 'workout' | 'study' | 'weight' | 'daily_summary';
  title: string;
  message: string;
  whatsappUrl: string;
}

export function buildWhatsAppUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function formatWorkoutWhatsAppMessage(
  athleteName: string,
  log: Pick<
    WorkoutLog,
    | 'modality'
    | 'title'
    | 'date'
    | 'durationMin'
    | 'distanceKm'
    | 'avgPaceSecPerKm'
    | 'pullupsTotal'
    | 'totalSets'
    | 'effortRpe'
    | 'shoulderStatus'
    | 'lumbarStatus'
    | 'notes'
  >,
  coachUrl?: string
): WhatsAppSharePayload {
  const lines: string[] = [
    `Plan CNP · Entreno completado (${athleteName})`,
    `Sesión: ${log.title} (${log.date})`,
  ];

  if (log.modality === 'run') {
    const pace = log.avgPaceSecPerKm > 0 ? formatPace(log.avgPaceSecPerKm) : '—';
    lines.push(`Distancia: ${log.distanceKm.toFixed(2)} km · Ritmo medio: ${pace} · ${log.durationMin} min`);
  } else if (log.modality === 'strength') {
    lines.push(
      `Fuerza: ${log.durationMin} min · ${log.totalSets} series · ${log.pullupsTotal} dominadas`
    );
  } else {
    lines.push(`Recuperación activa: ${log.durationMin} min`);
  }

  lines.push(
    `Esfuerzo RPE ${log.effortRpe}/10 · Hombro: ${log.shoulderStatus.toUpperCase()} · Lumbar: ${log.lumbarStatus.toUpperCase()}`
  );
  if (log.notes.trim()) {
    lines.push(`Notas: ${log.notes.trim().slice(0, 180)}`);
  }
  if (coachUrl) {
    lines.push(`Panel preparador en vivo: ${coachUrl}`);
  }

  const message = lines.join('\n');
  return {
    kind: 'workout',
    title: 'Entreno listo para el grupo WhatsApp',
    message,
    whatsappUrl: buildWhatsAppUrl(message),
  };
}

export function formatStudyWhatsAppMessage(
  athleteName: string,
  rec: Pick<
    StudyHistoryRecord,
    'label' | 'mode' | 'score' | 'correct' | 'wrong' | 'blank' | 'total' | 'date'
  >,
  cutoff: number,
  coachUrl?: string
): WhatsAppSharePayload {
  const apto = rec.score >= cutoff ? 'APTO' : 'POR DEBAJO DEL CORTE';
  const lines = [
    `Plan CNP · Test Edupol completado (${athleteName})`,
    `${rec.label} (${rec.mode === 'simulacro' ? 'Simulacro oficial' : 'Estudio'})`,
    `Nota: ${rec.score.toFixed(2)} / 10 (Corte ${cutoff.toFixed(2)}) · ${apto}`,
    `Aciertos: ${rec.correct}/${rec.total} · Fallos: ${rec.wrong} · Blancos: ${rec.blank}`,
  ];
  if (coachUrl) {
    lines.push(`Panel preparador en vivo: ${coachUrl}`);
  }
  const message = lines.join('\n');
  return {
    kind: 'study',
    title: 'Resultado del test listo para WhatsApp',
    message,
    whatsappUrl: buildWhatsAppUrl(message),
  };
}

export function formatWeightWhatsAppMessage(
  athleteName: string,
  weightKg: number,
  targetWeightKg: number,
  dateIso: string,
  note?: string,
  coachUrl?: string
): WhatsAppSharePayload {
  const delta = Number((weightKg - targetWeightKg).toFixed(1));
  const deltaLabel = delta > 0 ? `+${delta} kg sobre objetivo` : `${delta} kg respecto al objetivo`;
  const lines = [
    `Plan CNP · Pesaje registrado (${athleteName})`,
    `Peso en ayunas (${dateIso}): ${weightKg.toFixed(1)} kg (Objetivo ${targetWeightKg.toFixed(1)} kg · ${deltaLabel})`,
  ];
  if (note?.trim()) {
    lines.push(`Nota: ${note.trim().slice(0, 140)}`);
  }
  if (coachUrl) {
    lines.push(`Panel preparador en vivo: ${coachUrl}`);
  }
  const message = lines.join('\n');
  return {
    kind: 'weight',
    title: 'Pesaje listo para el grupo WhatsApp',
    message,
    whatsappUrl: buildWhatsAppUrl(message),
  };
}

export function formatDailySummaryWhatsAppMessage(input: {
  athleteName: string;
  dateIso: string;
  projected1000mSec: number;
  target1000mSec: number;
  currentPullupsMax: number;
  targetPullups: number;
  currentWeightKg: number;
  targetWeightKg: number;
  todayKcal: number;
  targetKcal: number;
  todayProt: number;
  targetProt: number;
  studyAvgScore: number;
  studyCutoff: number;
  studyTestsCount: number;
  scheduleMetrics: ScheduleAdherenceMetrics;
  coachUrl?: string;
}): WhatsAppSharePayload {
  const lines = [
    `Plan CNP · Resumen de progreso (${input.athleteName} · ${input.dateIso})`,
    `Horario cumplido: Hoy ${input.scheduleMetrics.daily.pct}% (${input.scheduleMetrics.daily.done}/${input.scheduleMetrics.daily.total}) · 7d ${input.scheduleMetrics.weekly.pct}% · 30d ${input.scheduleMetrics.monthly.pct}%`,
    `Físico: 1.000 m proy. ${formatClock(input.projected1000mSec)} (Obj ${formatClock(input.target1000mSec)}) · Dominadas ${input.currentPullupsMax}/${input.targetPullups}`,
    `Peso & Dieta: ${input.currentWeightKg.toFixed(1)} kg (Obj ${input.targetWeightKg.toFixed(1)} kg) · Hoy ${input.todayKcal}/${input.targetKcal} kcal · ${input.todayProt}/${input.targetProt} g prot`,
    `Estudio Edupol: ${
      input.studyTestsCount > 0
        ? `Media ${input.studyAvgScore.toFixed(2)} / corte ${input.studyCutoff.toFixed(2)} (${input.studyTestsCount} tests)`
        : 'Sin simulacros aún'
    }`,
  ];
  if (input.coachUrl) {
    lines.push(`Panel preparador en vivo: ${input.coachUrl}`);
  }
  const message = lines.join('\n');
  return {
    kind: 'daily_summary',
    title: 'Resumen diario listo para WhatsApp',
    message,
    whatsappUrl: buildWhatsAppUrl(message),
  };
}
