import type { ScheduleBlock } from '../types/schedule';
import type {
  DayKey,
  RunDayId,
  RunWorkoutPlan,
  StrengthDayId,
  StrengthStep,
  StrengthWorkoutPlan,
  WeeklyTrainingDayPlan,
  WeeklyTrainingExercise,
  WeeklyTrainingPlan,
  WeeklyTrainingType,
} from '../types/training';

export const DAY_KEYS_ORDER: DayKey[] = [
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
  'domingo',
];

export const DAY_SHORT_LABELS: Record<DayKey, string> = {
  lunes: 'Lun',
  martes: 'Mar',
  miercoles: 'Mié',
  jueves: 'Jue',
  viernes: 'Vie',
  sabado: 'Sáb',
  domingo: 'Dom',
};

export const DAY_FULL_LABELS: Record<DayKey, string> = {
  lunes: 'Lunes',
  martes: 'Martes',
  miercoles: 'Miércoles',
  jueves: 'Jueves',
  viernes: 'Viernes',
  sabado: 'Sábado',
  domingo: 'Domingo',
};

const VALID_TYPES: WeeklyTrainingType[] = ['Carrera', 'Fuerza', 'Recuperacion', 'Descanso'];

export function getNextDayKey(dayKey: DayKey): DayKey {
  const idx = DAY_KEYS_ORDER.indexOf(dayKey);
  if (idx === -1) return 'lunes';
  return DAY_KEYS_ORDER[(idx + 1) % DAY_KEYS_ORDER.length];
}

function clampString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function stripDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function normalizeWeeklyTrainingType(
  rawType: unknown,
  hintText = ''
): WeeklyTrainingType {
  if (typeof rawType === 'string') {
    const clean = stripDiacritics(rawType.trim());
    if (clean === 'carrera' || clean.includes('run') || clean.includes('series') || clean.includes('rodaje') || clean.includes('tirada') || clean.includes('pista')) {
      return 'Carrera';
    }
    if (clean === 'fuerza' || clean.includes('gym') || clean.includes('gimnasio') || clean.includes('dominad') || clean.includes('pesas')) {
      return 'Fuerza';
    }
    if (clean === 'recuperacion' || clean.includes('recup') || clean.includes('sauna') || clean.includes('piscina') || clean.includes('movilidad') || clean.includes('descarga')) {
      return 'Recuperacion';
    }
    if (clean === 'descanso' || clean.includes('rest') || clean.includes('libre') || clean.includes('off')) {
      return 'Descanso';
    }
  }

  const hint = stripDiacritics(hintText);
  if (/(descanso total|descanso deportivo|dia libre|sin entreno|rest day|descanso absoluto)/.test(hint)) {
    return 'Descanso';
  }
  if (/(carrera|rodaje|tirada|series|fartlek|\d+(?:[.,]\d+)?\s*km|pista|turia|paterna|1000\s*m|400\s*m|200\s*m)/.test(hint)) {
    return 'Carrera';
  }
  if (/(fuerza|dominad|press|remo|sentadilla|peso muerto|gimnasio|gym|hipertrofia|circuito|activacion|rack)/.test(hint)) {
    return 'Fuerza';
  }
  if (/(sauna|piscina|contraste|recuperacion activa|movilidad|natacion suave)/.test(hint)) {
    return 'Recuperacion';
  }
  return 'Descanso';
}

export function normalizeWeeklyExercise(raw: unknown): WeeklyTrainingExercise | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const bloque = clampString(obj.bloque ?? obj.phase ?? obj.seccion, 80) || 'Principal';
  const ejercicio = clampString(obj.ejercicio ?? obj.name ?? obj.nombre ?? obj.title, 180);
  const seriesReps = clampString(obj.seriesReps ?? obj.series_reps ?? obj.series ?? obj.reps, 100);
  const descanso = clampString(obj.descanso ?? obj.rest, 80);
  const claveTecnica = clampString(obj.claveTecnica ?? obj.clave_tecnica ?? obj.cue ?? obj.notas ?? obj.tecnica, 360);

  if (!ejercicio) return null;
  return {
    bloque,
    ejercicio,
    seriesReps,
    descanso,
    claveTecnica,
  };
}

function buildExerciseFromStrengthStep(step: StrengthStep): WeeklyTrainingExercise {
  const seriesParts: string[] = [];
  if (step.type === 'sets') {
    if (step.sets && step.targetReps) seriesParts.push(`${step.sets}×${step.targetReps}`);
    else if (step.sets) seriesParts.push(`${step.sets} series`);
  } else if (step.type === 'timed' && step.duration) {
    seriesParts.push(`${step.duration}s`);
  } else if (step.type === 'timed_sides' && step.duration) {
    seriesParts.push(`${step.duration}s/lado`);
  } else if (step.type === 'circuit' && step.rounds) {
    seriesParts.push(`${step.rounds} vueltas`);
  } else if (step.metrics?.[0]) {
    seriesParts.push(step.metrics[0][1]);
  }

  const restLabel =
    step.rest && step.rest > 0
      ? step.rest >= 60
        ? `${Math.floor(step.rest / 60)}'${String(step.rest % 60).padStart(2, '0')}"`
        : `${step.rest}"`
      : step.metrics?.find(([k]) => /descanso|rec/i.test(k))?.[1] || '—';

  return {
    bloque: clampString(step.phase || 'Principal', 80),
    ejercicio: clampString(step.title, 180),
    seriesReps: clampString(seriesParts.join(' · ') || step.subtitle, 100),
    descanso: clampString(restLabel, 80),
    claveTecnica: clampString([step.cue, step.safety].filter(Boolean).join(' · '), 360),
  };
}

export function buildDefaultWeeklyTrainingPlan(
  runPlans: Record<RunDayId, RunWorkoutPlan>,
  strengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>
): WeeklyTrainingPlan {
  const makeRunDay = (plan: RunWorkoutPlan, horario: string, shortFallback: string): WeeklyTrainingDayPlan => ({
    tituloCorto: clampString(plan.title || shortFallback, 80),
    tipo: 'Carrera',
    horario,
    ubicacion: clampString(plan.location || 'Turia', 80),
    subtituloRitmo: clampString(
      `${plan.targetDistanceKm ? `${plan.targetDistanceKm} km · ` : ''}${plan.targetPaceLabel || plan.subtitle}`,
      140
    ),
    descripcion: clampString(
      [plan.subtitle, ...plan.structure, ...(plan.cues.length ? [`Claves: ${plan.cues.join(' · ')}`] : [])]
        .filter(Boolean)
        .join('\n'),
      2600
    ),
    ejercicios: [],
  });

  const makeStrengthDay = (plan: StrengthWorkoutPlan, horario: string): WeeklyTrainingDayPlan => ({
    tituloCorto: clampString(plan.shortName || plan.name, 80),
    tipo: 'Fuerza',
    horario,
    ubicacion: clampString(plan.location || 'Gym', 80),
    subtituloRitmo: clampString(
      [plan.duration, plan.focus].filter(Boolean).join(' · ') || plan.subtitle,
      140
    ),
    descripcion: clampString(
      [plan.name, plan.subtitle, ...(plan.highlights.length ? [`Objetivos: ${plan.highlights.join(' · ')}`] : [])]
        .filter(Boolean)
        .join('\n'),
      2600
    ),
    ejercicios: plan.steps.slice(0, 32).map(buildExerciseFromStrengthStep),
  });

  return {
    lunes: makeRunDay(runPlans.lunes, '16:00-17:00', 'Rodaje'),
    martes: makeStrengthDay(strengthPlans.martes, '16:00-17:15'),
    miercoles: makeRunDay(runPlans.miercoles, '16:00-17:00', 'Series'),
    jueves: makeStrengthDay(strengthPlans.jueves, '16:00-17:15'),
    viernes: makeRunDay(runPlans.viernes, '16:00-17:00', 'Tirada'),
    sabado: {
      tituloCorto: 'Piscina y Sauna',
      tipo: 'Recuperacion',
      horario: '11:00-12:00',
      ubicacion: 'Activa Club Nou Mestalla',
      subtituloRitmo: '40–45 min · Sin impacto · Contrastes',
      descripcion:
        'Descarga articular, natación suave y contraste frío/calor para llegar fresco a la semana siguiente.',
      ejercicios: [],
    },
    domingo: {
      tituloCorto: 'Descanso total',
      tipo: 'Descanso',
      horario: '',
      ubicacion: 'Casa',
      subtituloRitmo: 'Día libre de carga física',
      descripcion:
        'Asimilación muscular y recuperación del sistema nervioso. Hidratación, descanso nocturno y preparación de la semana.',
      ejercicios: [],
    },
  };
}

function getScheduleTrainingFallback(
  dayKey: DayKey,
  scheduleDays?: Partial<Record<DayKey, ScheduleBlock[]>>
): { horario: string; title: string; detail: string } {
  const blocks = scheduleDays?.[dayKey];
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return { horario: '', title: '', detail: '' };
  }
  const entrenoBlock = blocks.find((b) => b.category === 'entreno');
  if (!entrenoBlock) {
    return { horario: '', title: '', detail: '' };
  }
  const horario =
    entrenoBlock.start && entrenoBlock.end ? `${entrenoBlock.start}-${entrenoBlock.end}` : '';
  return {
    horario,
    title: clampString(entrenoBlock.title, 80),
    detail: clampString(entrenoBlock.note, 400),
  };
}

export function normalizeWeeklyTrainingDay(
  dayKey: DayKey,
  rawDay: unknown,
  scheduleDays?: Partial<Record<DayKey, ScheduleBlock[]>>
): WeeklyTrainingDayPlan {
  const obj = rawDay && typeof rawDay === 'object' ? (rawDay as Record<string, unknown>) : {};
  const sched = getScheduleTrainingFallback(dayKey, scheduleDays);

  const rawEjercicios = Array.isArray(obj.ejercicios)
    ? obj.ejercicios.map(normalizeWeeklyExercise).filter((e): e is WeeklyTrainingExercise => Boolean(e)).slice(0, 40)
    : [];

  const rawTitulo = clampString(obj.tituloCorto ?? obj.titulo_corto ?? obj.title ?? obj.titulo, 80);
  const rawHorario = clampString(obj.horario ?? obj.timeWindow ?? obj.hora, 40);
  const rawUbicacion = clampString(obj.ubicacion ?? obj.location ?? obj.lugar, 80);
  const rawSubtitulo = clampString(obj.subtituloRitmo ?? obj.subtitulo_ritmo ?? obj.ritmo ?? obj.subtitle, 140);
  const rawDescripcion = clampString(obj.descripcion ?? obj.description ?? obj.detalle, 2600);

  const combinedHint = `${rawTitulo} ${rawSubtitulo} ${rawDescripcion} ${sched.title} ${sched.detail}`;
  let tipo = normalizeWeeklyTrainingType(obj.tipo ?? obj.type, combinedHint);
  if (rawEjercicios.length >= 2 && tipo === 'Descanso') {
    tipo = 'Fuerza';
  }

  const tituloCorto =
    rawTitulo ||
    sched.title ||
    (tipo === 'Descanso'
      ? 'Descanso total'
      : tipo === 'Recuperacion'
      ? 'Recuperación activa'
      : tipo === 'Fuerza'
      ? `Fuerza ${DAY_FULL_LABELS[dayKey]}`
      : `Carrera ${DAY_FULL_LABELS[dayKey]}`);

  const horario = rawHorario || sched.horario;
  const ubicacion =
    rawUbicacion ||
    (tipo === 'Descanso'
      ? 'Casa'
      : tipo === 'Fuerza'
      ? 'Gimnasio'
      : tipo === 'Recuperacion'
      ? 'Piscina / Sauna'
      : 'Turia / Pistas');

  const descripcion =
    rawDescripcion ||
    sched.detail ||
    (tipo === 'Descanso'
      ? 'Día de descanso completo para asimilación muscular y recuperación.'
      : '');

  return {
    tituloCorto,
    tipo: VALID_TYPES.includes(tipo) ? tipo : 'Descanso',
    horario,
    ubicacion,
    subtituloRitmo: rawSubtitulo,
    descripcion,
    ejercicios: rawEjercicios,
  };
}

export interface NormalizedWeeklyTrainingResult {
  plan: WeeklyTrainingPlan;
  hasTrainingPlanDetail: boolean;
  activeTrainingDaysCount: number;
  totalExercisesCount: number;
}

export function normalizeParsedWeeklyTrainingPlan(
  raw: unknown,
  scheduleDays?: Partial<Record<DayKey, ScheduleBlock[]>>
): NormalizedWeeklyTrainingResult {
  const sourceObj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  // Build normalized 7-day plan
  const plan = {} as WeeklyTrainingPlan;
  let populatedRawDays = 0;
  let activeTrainingDaysCount = 0;
  let totalExercisesCount = 0;

  for (const dayKey of DAY_KEYS_ORDER) {
    const rawDay = sourceObj[dayKey];
    if (rawDay && typeof rawDay === 'object') {
      const r = rawDay as Record<string, unknown>;
      const hasAnyField = Boolean(
        clampString(r.tituloCorto ?? r.title ?? r.titulo, 80) ||
          clampString(r.descripcion ?? r.description ?? r.detalle, 100) ||
          clampString(r.subtituloRitmo ?? r.subtitle, 80) ||
          (Array.isArray(r.ejercicios) && r.ejercicios.length > 0)
      );
      if (hasAnyField) populatedRawDays += 1;
    }

    const normalizedDay = normalizeWeeklyTrainingDay(dayKey, rawDay, scheduleDays);
    plan[dayKey] = normalizedDay;
    if (normalizedDay.tipo !== 'Descanso') {
      activeTrainingDaysCount += 1;
    }
    totalExercisesCount += normalizedDay.ejercicios.length;
  }

  // Detail is considered present if Gemini returned structured days (at least 2 days populated or any exercises/descriptions)
  const hasRichContent = DAY_KEYS_ORDER.some((k) => {
    const d = plan[k];
    return d.ejercicios.length > 0 || d.descripcion.length >= 25 || d.subtituloRitmo.length >= 5;
  });

  const hasTrainingPlanDetail = populatedRawDays >= 2 || (populatedRawDays >= 1 && hasRichContent);

  return {
    plan,
    hasTrainingPlanDetail,
    activeTrainingDaysCount,
    totalExercisesCount,
  };
}

// ---------- Converters to existing Guided Workout Players (RunningWorkspace / StrengthWorkspace / FocusWorkoutModal) ----------

function parseDistanceKm(text: string): number {
  // Match ranges like "7.5-8 km" or "7,5–8 km" or single "5 km" / "6.5km"
  const rangeMatch = text.match(/(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)\s*km/i);
  if (rangeMatch) {
    const a = parseFloat(rangeMatch[1].replace(',', '.'));
    const b = parseFloat(rangeMatch[2].replace(',', '.'));
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return Number(((a + b) / 2).toFixed(1));
    }
  }
  const singleMatch = text.match(/(\d+(?:[.,]\d+)?)\s*km/i);
  if (singleMatch) {
    const val = parseFloat(singleMatch[1].replace(',', '.'));
    if (Number.isFinite(val) && val > 0 && val <= 60) return val;
  }
  // If intervals like "6x200m" or "6×400m", estimate total km including warmup/cooldown
  const intervalMatch = text.match(/(\d+)\s*[x×]\s*(\d{2,4})\s*m/i);
  if (intervalMatch) {
    const reps = parseInt(intervalMatch[1], 10);
    const meters = parseInt(intervalMatch[2], 10);
    if (Number.isFinite(reps) && Number.isFinite(meters) && reps > 0 && meters > 0) {
      const workKm = (reps * meters) / 1000;
      return Number((workKm + 2.5).toFixed(1));
    }
  }
  return 5;
}

function parseIntervalMeta(text: string): {
  isInterval: boolean;
  intervalReps?: number;
  intervalDistanceM?: number;
  intervalTargetSecMin?: number;
  intervalTargetSecMax?: number;
  intervalRestSec?: number;
} {
  const allMatches = Array.from(text.matchAll(/(\d+)\s*[x×]\s*(\d{2,4})\s*m\b/gi));
  allMatches.sort((a, b) => parseInt(b[2], 10) - parseInt(a[2], 10));
  const intervalMatch = allMatches[0] ?? null;
  if (!intervalMatch && !/\b(series|intervalos|repeticiones|fartlek)\b/i.test(text)) {
    return { isInterval: false };
  }
  const intervalReps = intervalMatch ? parseInt(intervalMatch[1], 10) : 6;
  const intervalDistanceM = intervalMatch ? parseInt(intervalMatch[2], 10) : 400;

  // Parse target seconds range e.g. 50"-54" or 1'35"-1'40" or 50s-54s
  let minSec: number | undefined;
  let maxSec: number | undefined;

  const minSecRange = text.match(/(\d+)'(\d{2})"?\s*[-–]\s*(\d+)'(\d{2})"?/);
  if (minSecRange) {
    minSec = parseInt(minSecRange[1], 10) * 60 + parseInt(minSecRange[2], 10);
    maxSec = parseInt(minSecRange[3], 10) * 60 + parseInt(minSecRange[4], 10);
  } else {
    const secRange = text.match(/(\d{2,3})\s*(?:"|''|s)\s*[-–]\s*(\d{2,3})\s*(?:"|''|s)/);
    if (secRange) {
      minSec = parseInt(secRange[1], 10);
      maxSec = parseInt(secRange[2], 10);
    }
  }

  // Parse rest e.g. Rec. 2'00" or Descanso 90" or Rec 1'30"
  let restSec: number | undefined;
  const restMinMatch = text.match(/(?:rec\.?|descanso|pausa)\s*:?\s*(\d+)'(\d{2})"?/i);
  if (restMinMatch) {
    restSec = parseInt(restMinMatch[1], 10) * 60 + parseInt(restMinMatch[2], 10);
  } else {
    const restSecMatch = text.match(/(?:rec\.?|descanso|pausa)\s*:?\s*(\d{2,3})\s*(?:"|''|s)/i);
    if (restSecMatch) {
      restSec = parseInt(restSecMatch[1], 10);
    }
  }

  return {
    isInterval: true,
    intervalReps: Math.min(Math.max(intervalReps || 6, 1), 30),
    intervalDistanceM: Math.min(Math.max(intervalDistanceM || 200, 50), 5000),
    intervalTargetSecMin: minSec,
    intervalTargetSecMax: maxSec,
    intervalRestSec: restSec ?? 120,
  };
}

export function weeklyDayToRunWorkoutPlan(
  dayKey: DayKey,
  dayPlan: WeeklyTrainingDayPlan
): RunWorkoutPlan {
  const combined = `${dayPlan.tituloCorto} ${dayPlan.subtituloRitmo} ${dayPlan.descripcion}`;
  const targetDistanceKm = parseDistanceKm(combined);
  const intervalMeta = parseIntervalMeta(combined);

  const lines = dayPlan.descripcion
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const structure =
    lines.length > 0
      ? lines
      : [
          dayPlan.subtituloRitmo || 'Calentamiento progresivo + bloque principal + vuelta a la calma.',
        ];

  const cues: string[] = [];
  if (dayPlan.horario) cues.push(`Horario previsto: ${dayPlan.horario}`);
  if (dayPlan.ubicacion) cues.push(`Lugar: ${dayPlan.ubicacion}`);
  if (dayPlan.subtituloRitmo) cues.push(`Objetivo: ${dayPlan.subtituloRitmo}`);
  if (cues.length === 0) {
    cues.push('Mantén técnica limpia y cadencia estable durante toda la sesión.');
  }

  return {
    id: dayKey,
    dayLabel: DAY_FULL_LABELS[dayKey],
    title: dayPlan.tituloCorto || `Carrera ${DAY_FULL_LABELS[dayKey]}`,
    subtitle: dayPlan.subtituloRitmo || dayPlan.ubicacion || 'Sesión de carrera',
    location: dayPlan.ubicacion || 'Turia / Pistas',
    targetDistanceKm,
    targetPaceLabel: dayPlan.subtituloRitmo || 'Ritmo según plan semanal',
    structure,
    ...intervalMeta,
    cues,
  };
}

function inferPhaseTone(bloque: string): 'amber' | 'sky' | 'emerald' {
  const b = stripDiacritics(bloque);
  if (/(calent|activ|movil|prep)/.test(b)) return 'amber';
  if (/(circuito|core|descarga|estir|vuelta|abdom|finisher)/.test(b)) return 'emerald';
  return 'sky';
}

function inferExerciseSvg(name: string, bloque: string): string {
  const n = stripDiacritics(`${name} ${bloque}`);
  if (/(dominad|pull.?up|jalon|colgad)/.test(n)) return 'pullups';
  if (/(remo|row|face.?pull|tir[oó]n)/.test(n)) return 'row';
  if (/(press|banca|pecho|flexion|push.?up|fondos)/.test(n)) return 'press';
  if (/(sentadilla|zancada|bulgara|prensa|pierna|gemelo|peso muerto|hip thrust|puente)/.test(n)) return 'legs';
  if (/(plancha|core|dead bug|pallof|hollow|bird dog|abdom)/.test(n)) return 'core';
  if (/(hombro|manguito|rotaci|escapul|band|goma|movil|calent)/.test(n)) return 'warmup';
  return 'strength';
}

function parseRestSeconds(descanso: string): number {
  if (!descanso) return 90;
  const minSec = descanso.match(/(\d+)\s*['’m]\s*(\d{1,2})?/i);
  if (minSec) {
    const mins = parseInt(minSec[1], 10);
    const secs = minSec[2] ? parseInt(minSec[2], 10) : 0;
    if (mins <= 10) return mins * 60 + secs;
  }
  const secMatch = descanso.match(/(\d{2,3})\s*(?:s|"|''|seg)/i);
  if (secMatch) {
    return parseInt(secMatch[1], 10);
  }
  return 90;
}

function parseSetsAndReps(seriesReps: string): {
  sets: number;
  targetReps: number;
  durationSec?: number;
  isTimed: boolean;
} {
  const clean = seriesReps || '';
  const srMatch = clean.match(/(\d+)\s*[x×]\s*(\d+)/i);
  if (srMatch) {
    const sets = Math.min(Math.max(parseInt(srMatch[1], 10), 1), 12);
    const secondNum = parseInt(srMatch[2], 10);
    // Check if the second number is seconds (e.g. 3×30s or 3×45")
    const isSecAfter = new RegExp(`${srMatch[1]}\\s*[x×]\\s*${srMatch[2]}\\s*(?:s|"|''|seg)`, 'i').test(clean);
    if (isSecAfter) {
      return { sets, targetReps: secondNum, durationSec: secondNum, isTimed: false };
    }
    return { sets, targetReps: Math.min(Math.max(secondNum, 1), 60), isTimed: false };
  }
  const durMinMatch = clean.match(/(\d+)\s*min/i);
  if (durMinMatch) {
    return { sets: 1, targetReps: 1, durationSec: parseInt(durMinMatch[1], 10) * 60, isTimed: true };
  }
  const durSecMatch = clean.match(/(\d{2,3})\s*(?:s|"|''|seg)/i);
  if (durSecMatch) {
    return { sets: 1, targetReps: 1, durationSec: parseInt(durSecMatch[1], 10), isTimed: true };
  }
  return { sets: 3, targetReps: 10, isTimed: false };
}

export function weeklyDayToStrengthWorkoutPlan(
  dayKey: DayKey,
  dayPlan: WeeklyTrainingDayPlan
): StrengthWorkoutPlan {
  const exercises = dayPlan.ejercicios || [];
  const steps: StrengthStep[] =
    exercises.length > 0
      ? exercises.map((ex, index) => {
          const parsed = parseSetsAndReps(ex.seriesReps);
          const restSec = parseRestSeconds(ex.descanso);
          const phaseTone = inferPhaseTone(ex.bloque);
          const isPullup = /dominad|pull.?up/i.test(ex.ejercicio);
          const isTimedOnly = parsed.isTimed && phaseTone !== 'sky';

          return {
            id: `${dayKey}_ex_${index + 1}`,
            phase: ex.bloque || 'Principal',
            phaseTone,
            type: isTimedOnly ? 'timed' : 'sets',
            title: ex.ejercicio,
            subtitle: [ex.seriesReps, ex.descanso ? `Desc. ${ex.descanso}` : '']
              .filter(Boolean)
              .join(' · ') || ex.bloque,
            svg: inferExerciseSvg(ex.ejercicio, ex.bloque),
            metrics: [
              ['Series / Reps', ex.seriesReps || `${parsed.sets}×${parsed.targetReps}`],
              ['Descanso', ex.descanso || `${restSec}"`],
            ],
            cue: ex.claveTecnica || 'Ejecución controlada y rango completo.',
            duration: parsed.durationSec,
            timerLabel: parsed.durationSec ? `Temporizador · ${ex.seriesReps}` : undefined,
            sets: isTimedOnly ? undefined : parsed.sets,
            targetReps: isTimedOnly ? undefined : parsed.targetReps,
            defaultWeight: 0,
            rest: restSec,
            useWeight: !isPullup && phaseTone === 'sky',
            isPullup,
          };
        })
      : [
          {
            id: `${dayKey}_general_1`,
            phase: 'Sesión',
            phaseTone: 'sky',
            type: 'drill',
            title: dayPlan.tituloCorto || `Fuerza ${DAY_FULL_LABELS[dayKey]}`,
            subtitle: dayPlan.subtituloRitmo || 'Sesión de fuerza',
            svg: 'strength',
            metrics: [
              ['Horario', dayPlan.horario || 'Flexible'],
              ['Lugar', dayPlan.ubicacion || 'Gimnasio'],
            ],
            cue: dayPlan.descripcion || 'Completa la rutina siguiendo las indicaciones del plan semanal.',
          },
        ];

  const uniqueBloques = Array.from(new Set(exercises.map((e) => e.bloque).filter(Boolean)));
  const highlights =
    uniqueBloques.length > 0
      ? uniqueBloques.slice(0, 4)
      : [dayPlan.subtituloRitmo || 'Rutina de fuerza'];

  return {
    id: dayKey,
    badge: `${DAY_SHORT_LABELS[dayKey].toUpperCase()} · FUERZA`,
    name: dayPlan.tituloCorto || `Fuerza ${DAY_FULL_LABELS[dayKey]}`,
    shortName: dayPlan.tituloCorto || `Fuerza ${DAY_SHORT_LABELS[dayKey]}`,
    subtitle: dayPlan.subtituloRitmo || dayPlan.descripcion.split('\n')[0] || 'Plan de fuerza semanal',
    location: dayPlan.ubicacion || 'Gimnasio',
    duration: dayPlan.horario || '60-75 min',
    focus: dayPlan.subtituloRitmo || 'Fuerza aplicada CNP',
    highlights,
    steps,
  };
}

// ---------- Firestore Serialization / Deserialization ----------

export function serializeWeeklyTrainingPlanForFirestore(
  userId: string,
  days: WeeklyTrainingPlan,
  sourceLabel = ''
): {
  userId: string;
  days: WeeklyTrainingPlan;
  sourceLabel: string;
} {
  const cleanDays = {} as WeeklyTrainingPlan;
  for (const dayKey of DAY_KEYS_ORDER) {
    cleanDays[dayKey] = normalizeWeeklyTrainingDay(dayKey, days[dayKey]);
  }
  return {
    userId: String(userId || '').trim().slice(0, 128),
    days: cleanDays,
    sourceLabel: clampString(sourceLabel, 200),
  };
}

export function deserializeWeeklyTrainingPlanFromFirestore(
  raw: unknown
): { days: WeeklyTrainingPlan; sourceLabel: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!obj.days || typeof obj.days !== 'object') return null;
  const normalized = normalizeParsedWeeklyTrainingPlan(obj.days);
  return {
    days: normalized.plan,
    sourceLabel: clampString(obj.sourceLabel, 200),
  };
}
