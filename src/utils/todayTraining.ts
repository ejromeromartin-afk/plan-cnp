import type { WeeklyScheduleData } from '../types/schedule';
import type {
  DayKey,
  Modality,
  RunDayId,
  RunWorkoutPlan,
  StrengthDayId,
  StrengthWorkoutPlan,
  WeeklyTrainingPlan,
  WorkoutLog,
} from '../types/training';
import { DAY_LABELS_ES } from './scheduleUtils';
import { DAY_KEYS_ORDER, getNextDayKey } from './weeklyTrainingPlan';

export type TrainingSubTab = 'fuerza' | 'carrera';

const MONTHS_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

export interface TodayTrainingRecommendation {
  dayKey: DayKey;
  dayLabel: string;
  formattedDate: string;
  modality: Modality | 'rest';
  modalityLabel: string;
  headlinePrefix: string;
  title: string;
  subtitle: string;
  location: string;
  targetLine: string;
  recommendedDayKey: DayKey;
  recommendedSubTab: TrainingSubTab;
  recommendedStrengthDay: StrengthDayId;
  recommendedRunDay: RunDayId;
  scheduledTimeWindow: string | null;
  completedToday: boolean;
  nextWorkoutHint: string | null;
}

export function formatTodayDateEs(dayKey: DayKey, todayIso: string): string {
  const parts = todayIso.split('-').map((n) => parseInt(n, 10));
  const dayLabel = DAY_LABELS_ES[dayKey] || 'Hoy';
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return dayLabel;
  }
  const [, month1, day] = parts;
  const monthName = MONTHS_ES[(month1 - 1 + 12) % 12] || '';
  return `${dayLabel}, ${day} de ${monthName}`;
}

function buildTomorrowHint(dayKey: DayKey, plan: WeeklyTrainingPlan): string {
  const tomorrowKey = getNextDayKey(dayKey);
  const tomorrowPlan = plan[tomorrowKey];
  const tomorrowLabelLower = (DAY_LABELS_ES[tomorrowKey] || tomorrowKey).toLowerCase();
  if (tomorrowPlan && tomorrowPlan.tipo !== 'Descanso') {
    return `Mañana ${tomorrowLabelLower} toca: ${tomorrowPlan.tituloCorto}`;
  }
  // Find next non-rest day
  const startIdx = DAY_KEYS_ORDER.indexOf(dayKey);
  for (let offset = 2; offset <= 7; offset += 1) {
    const k = DAY_KEYS_ORDER[(startIdx + offset) % DAY_KEYS_ORDER.length];
    const candidate = plan[k];
    if (candidate && candidate.tipo !== 'Descanso') {
      return `Próximo entreno: ${DAY_LABELS_ES[k]} · ${candidate.tituloCorto}`;
    }
  }
  return `Mañana ${tomorrowLabelLower} toca: ${tomorrowPlan?.tituloCorto || 'Descanso total'}`;
}

export function resolveTodayTraining(params: {
  dayKey: DayKey;
  todayIso: string;
  strengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>;
  runPlans: Record<RunDayId, RunWorkoutPlan>;
  weeklyTrainingPlan?: WeeklyTrainingPlan;
  weeklySchedule?: WeeklyScheduleData;
  logs?: WorkoutLog[];
}): TodayTrainingRecommendation {
  const {
    dayKey,
    todayIso,
    strengthPlans,
    runPlans,
    weeklyTrainingPlan,
    weeklySchedule,
    logs = [],
  } = params;
  const dayLabel = DAY_LABELS_ES[dayKey];
  const formattedDate = formatTodayDateEs(dayKey, todayIso);

  // Extract today's scheduled workout block time window if present in Horario automático
  const dayBlocks = weeklySchedule?.days?.[dayKey] || [];
  const trainingBlock = dayBlocks.find((b) => b.category === 'entreno');
  const scheduleTimeWindow = trainingBlock
    ? `${trainingBlock.start} – ${trainingBlock.end}`
    : null;

  const completedToday = logs.some((l) => l.date === todayIso);

  // Dynamic path driven 100% by weeklyTrainingPlan (synced from PDF + manual edits)
  if (weeklyTrainingPlan && weeklyTrainingPlan[dayKey]) {
    const dp = weeklyTrainingPlan[dayKey];
    const scheduledTimeWindow = dp.horario
      ? dp.horario.replace(/\s*[-–]\s*/, ' – ')
      : scheduleTimeWindow;

    const firstDescLine =
      dp.descripcion
        .split(/\n+/)
        .map((l) => l.trim())
        .filter(Boolean)[0] || '';

    if (dp.tipo === 'Carrera') {
      const isSeries = /series|interval|\d+\s*[x×]\s*\d+m/i.test(`${dp.tituloCorto} ${dp.subtituloRitmo}`);
      return {
        dayKey,
        dayLabel,
        formattedDate,
        modality: 'run',
        modalityLabel: isSeries
          ? `Series · ${dp.ubicacion || 'Pistas'}`
          : `Carrera · ${dp.ubicacion || 'Turia'}`,
        headlinePrefix: 'Hoy te toca Carrera',
        title: dp.tituloCorto,
        subtitle: firstDescLine || dp.subtituloRitmo || 'Sesión de carrera del plan semanal.',
        location: dp.ubicacion || 'Turia / Pistas',
        targetLine: dp.subtituloRitmo || dp.tituloCorto,
        recommendedDayKey: dayKey,
        recommendedSubTab: 'carrera',
        recommendedStrengthDay: dayKey === 'viernes' ? 'jueves' : 'martes',
        recommendedRunDay:
          dayKey === 'lunes' || dayKey === 'miercoles' || dayKey === 'viernes' ? dayKey : 'lunes',
        scheduledTimeWindow,
        completedToday,
        nextWorkoutHint: buildTomorrowHint(dayKey, weeklyTrainingPlan),
      };
    }

    if (dp.tipo === 'Fuerza') {
      const exerciseCountLabel =
        dp.ejercicios.length > 0 ? `${dp.ejercicios.length} ejercicios` : '';
      const targetParts = [dp.subtituloRitmo, exerciseCountLabel].filter(Boolean);
      return {
        dayKey,
        dayLabel,
        formattedDate,
        modality: 'strength',
        modalityLabel: `Fuerza · ${dp.ubicacion || 'Gimnasio'}`,
        headlinePrefix: 'Hoy te toca Fuerza',
        title: dp.tituloCorto,
        subtitle: firstDescLine || dp.subtituloRitmo || 'Sesión de fuerza del plan semanal.',
        location: dp.ubicacion || 'Gimnasio',
        targetLine: targetParts.join(' · ') || dp.tituloCorto,
        recommendedDayKey: dayKey,
        recommendedSubTab: 'fuerza',
        recommendedStrengthDay: dayKey === 'jueves' ? 'jueves' : 'martes',
        recommendedRunDay: dayKey === 'martes' ? 'miercoles' : 'viernes',
        scheduledTimeWindow,
        completedToday,
        nextWorkoutHint: buildTomorrowHint(dayKey, weeklyTrainingPlan),
      };
    }

    if (dp.tipo === 'Recuperacion') {
      return {
        dayKey,
        dayLabel,
        formattedDate,
        modality: 'recovery',
        modalityLabel: 'Recuperación activa',
        headlinePrefix: 'Hoy te toca Recuperación',
        title: dp.tituloCorto,
        subtitle:
          firstDescLine ||
          dp.subtituloRitmo ||
          'Sesión de recuperación y descarga articular del plan semanal.',
        location: dp.ubicacion || 'Piscina / Sauna',
        targetLine: dp.subtituloRitmo || 'Recuperación sin impacto',
        recommendedDayKey: dayKey,
        recommendedSubTab: 'fuerza',
        recommendedStrengthDay: 'martes',
        recommendedRunDay: 'lunes',
        scheduledTimeWindow,
        completedToday,
        nextWorkoutHint: buildTomorrowHint(dayKey, weeklyTrainingPlan),
      };
    }

    // Descanso
    return {
      dayKey,
      dayLabel,
      formattedDate,
      modality: 'rest',
      modalityLabel: 'Descanso total',
      headlinePrefix: 'Hoy toca Descanso',
      title: dp.tituloCorto || 'Descanso total',
      subtitle:
        firstDescLine ||
        'Asimilación muscular y recuperación del sistema nervioso. Puedes consultar cualquier día de la semana abajo.',
      location: dp.ubicacion || 'Casa · Recuperación',
      targetLine: dp.subtituloRitmo || 'Día libre de carga física',
      recommendedDayKey: dayKey,
      recommendedSubTab: 'carrera',
      recommendedStrengthDay: 'martes',
      recommendedRunDay: 'lunes',
      scheduledTimeWindow,
      completedToday,
      nextWorkoutHint: buildTomorrowHint(dayKey, weeklyTrainingPlan),
    };
  }

  // Legacy fallback when weeklyTrainingPlan is not provided
  const scheduledTimeWindow = scheduleTimeWindow;

  if (dayKey === 'lunes' || dayKey === 'miercoles' || dayKey === 'viernes') {
    const plan = runPlans[dayKey];
    return {
      dayKey,
      dayLabel,
      formattedDate,
      modality: 'run',
      modalityLabel: plan.isInterval ? 'Series · Pistas Turia / Burjassot' : 'Carrera · Turia',
      headlinePrefix: 'Hoy te toca Carrera',
      title: plan.title,
      subtitle: plan.subtitle,
      location: plan.location,
      targetLine: `${plan.targetDistanceKm} km · ${plan.targetPaceLabel}`,
      recommendedDayKey: dayKey,
      recommendedSubTab: 'carrera',
      recommendedStrengthDay: dayKey === 'viernes' ? 'jueves' : 'martes',
      recommendedRunDay: dayKey,
      scheduledTimeWindow,
      completedToday,
      nextWorkoutHint: null,
    };
  }

  if (dayKey === 'martes' || dayKey === 'jueves') {
    const plan = strengthPlans[dayKey];
    return {
      dayKey,
      dayLabel,
      formattedDate,
      modality: 'strength',
      modalityLabel: 'Fuerza · Nou Mestalla',
      headlinePrefix: 'Hoy te toca Fuerza',
      title: plan.name,
      subtitle: plan.subtitle,
      location: plan.location,
      targetLine:
        plan.highlights.slice(0, 3).join(' · ') || `${plan.duration} · ${plan.steps.length} fases`,
      recommendedDayKey: dayKey,
      recommendedSubTab: 'fuerza',
      recommendedStrengthDay: dayKey,
      recommendedRunDay: dayKey === 'martes' ? 'miercoles' : 'viernes',
      scheduledTimeWindow,
      completedToday,
      nextWorkoutHint: null,
    };
  }

  if (dayKey === 'sabado') {
    return {
      dayKey,
      dayLabel,
      formattedDate,
      modality: 'recovery',
      modalityLabel: 'Recuperación activa',
      headlinePrefix: 'Hoy te toca Recuperación',
      title: 'Piscina, Sauna y Contrastes',
      subtitle: 'Descarga articular, natación suave y contraste frío/calor para llegar fresco al lunes.',
      location: 'Activa Club Nou Mestalla',
      targetLine: '40–45 min · Opcional · Sin impacto',
      recommendedDayKey: dayKey,
      recommendedSubTab: 'fuerza',
      recommendedStrengthDay: 'martes',
      recommendedRunDay: 'lunes',
      scheduledTimeWindow,
      completedToday,
      nextWorkoutHint: `Próximo entreno fuerte: Lunes · ${runPlans.lunes.title}`,
    };
  }

  // domingo
  return {
    dayKey,
    dayLabel,
    formattedDate,
    modality: 'rest',
    modalityLabel: 'Descanso total',
    headlinePrefix: 'Hoy toca Descanso',
    title: 'Descanso Total',
    subtitle: 'Asimilación muscular y recuperación del sistema nervioso. Si quieres adelantar o revisar sesiones, elige Fuerza o Carrera abajo.',
    location: 'Casa · Recuperación',
    targetLine: 'Día libre de carga física',
    recommendedDayKey: dayKey,
    recommendedSubTab: 'carrera',
    recommendedStrengthDay: 'martes',
    recommendedRunDay: 'lunes',
    scheduledTimeWindow,
    completedToday,
    nextWorkoutHint: `Mañana lunes toca: ${runPlans.lunes.title}`,
  };
}
