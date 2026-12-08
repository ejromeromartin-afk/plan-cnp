import type {
  CircuitExerciseItem,
  DayKey,
  RunDayId,
  RunWorkoutPlan,
  StrengthDayId,
  StrengthStep,
  StrengthWorkoutPlan,
} from '../types/training';

export interface SvgOption {
  id: string;
  label: string;
}

export const EXERCISE_SVG_OPTIONS: SvgOption[] = [
  { id: 'pullup', label: 'Dominadas / Barra' },
  { id: 'ohp', label: 'Press vertical / Hombro' },
  { id: 'bench', label: 'Press horizontal / Pecho' },
  { id: 'dbrow', label: 'Remo con mancuerna' },
  { id: 'cablerow', label: 'Remo en polea / Jalón' },
  { id: 'rdl', label: 'Bisagra de cadera / RDL' },
  { id: 'bulgarian', label: 'Pierna unilateral / Zancada' },
  { id: 'circuit1', label: 'Circuito / Core y Plancha' },
  { id: 'circuit2', label: 'Agarre / Granjero / Face Pull' },
  { id: 'scapular', label: 'Hombro / Infraespinoso' },
  { id: 'catcamel', label: 'Movilidad columna' },
  { id: 'psoas', label: 'Estiramiento cadera / Psoas' },
  { id: 'deadbug', label: 'Core Dead Bug' },
  { id: 'birddog', label: 'Core Bird-Dog' },
  { id: 'glutebridge', label: 'Puente de glúteo' },
  { id: 'childpose', label: 'Descarga niño / dorsal' },
  { id: 'figure4', label: 'Descarga glúteo / piramidal' },
  { id: 'kneeschest', label: 'Descarga lumbar' },
];

export interface PhaseOption {
  label: string;
  tone: 'amber' | 'sky' | 'emerald';
}

export const PHASE_OPTIONS: PhaseOption[] = [
  { label: 'Fase 1 · Calentamiento & Prevención', tone: 'amber' },
  { label: 'Fase 2 · Fuerza Principal', tone: 'sky' },
  { label: 'Fase 3 · Bloque Metabólico', tone: 'amber' },
  { label: 'Fase 4 · Descarga Lumbar Obligatoria', tone: 'emerald' },
];

export interface StrengthPresetTemplate {
  label: string;
  step: Omit<StrengthStep, 'id'>;
}

export const STRENGTH_EXERCISE_PRESETS: StrengthPresetTemplate[] = [
  {
    label: 'Dominadas lastradas',
    step: {
      phase: 'Fase 2 · Fuerza Principal',
      phaseTone: 'sky',
      type: 'sets',
      title: 'Dominadas Estrictas Lastradas',
      subtitle: 'Fuerza máxima de tracción vertical para disparar el techo de dominadas CNP.',
      svg: 'pullup',
      sets: 5,
      targetReps: 3,
      defaultWeight: 5,
      rest: 150,
      useWeight: true,
      isPullup: true,
      metrics: [
        ['5 × 3', 'Series×Reps'],
        ["2'30\"", 'Descanso'],
        ['Lastre', 'Progresión'],
      ],
      cue: 'Cinturón estable, subida explosiva pasando barbilla y bajada controlada sin balanceo.',
      safety: 'Mantener activación previa de infraespinoso; frenar si hay molestia > 2/10.',
    },
  },
  {
    label: 'Fondos en paralelas',
    step: {
      phase: 'Fase 2 · Fuerza Principal',
      phaseTone: 'sky',
      type: 'sets',
      title: 'Fondos en Paralelas Controlados',
      subtitle: 'Empuje de tren superior con escápulas deprimidas y control de hombro.',
      svg: 'bench',
      sets: 3,
      targetReps: 8,
      defaultWeight: 0,
      rest: 90,
      useWeight: true,
      metrics: [
        ['3 × 8', 'Series×Reps'],
        ["1'30\"", 'Descanso'],
        ['Controlado', 'Rango seguro'],
      ],
      cue: 'Baja solo hasta 90° de codo manteniendo hombros lejos de las orejas.',
      safety: 'No sobreestirar al fondo para proteger la cápsula anterior e infraespinoso derecho.',
    },
  },
  {
    label: 'Jalón al pecho prono',
    step: {
      phase: 'Fase 2 · Fuerza Principal',
      phaseTone: 'sky',
      type: 'sets',
      title: 'Jalón al Pecho Agarre Prono',
      subtitle: 'Volumen extra de dorsal ancho con técnica idéntica a la dominada CNP.',
      svg: 'cablerow',
      sets: 4,
      targetReps: 10,
      defaultWeight: 50,
      rest: 90,
      useWeight: true,
      metrics: [
        ['4 × 10', 'Series×Reps'],
        ["1'30\"", 'Descanso'],
        ['Dorsal', 'Tracción'],
      ],
      cue: 'Inicia bajando escápulas antes de doblar codos y lleva la barra hacia la clavícula.',
    },
  },
  {
    label: 'Hip Thrust con barra',
    step: {
      phase: 'Fase 2 · Fuerza Principal',
      phaseTone: 'sky',
      type: 'sets',
      title: 'Hip Thrust en Banco',
      subtitle: 'Potencia de extensión de cadera y zancada para el 1.000 m sin carga axial.',
      svg: 'glutebridge',
      sets: 3,
      targetReps: 10,
      defaultWeight: 40,
      rest: 90,
      useWeight: true,
      metrics: [
        ['3 × 10', 'Series×Reps'],
        ["1'30\"", 'Descanso'],
        ['Glúteo', 'Propulsión'],
      ],
      cue: 'Mentón recogido, costillas abajo y empuje completo de cadera con 1" de pausa arriba.',
    },
  },
  {
    label: 'Zancada caminando',
    step: {
      phase: 'Fase 2 · Fuerza Principal',
      phaseTone: 'sky',
      type: 'sets',
      title: 'Zancada Caminando con Mancuernas',
      subtitle: 'Estabilidad de pelvis y fuerza específica para carrera en el Turia.',
      svg: 'bulgarian',
      sets: 3,
      targetReps: 10,
      defaultWeight: 10,
      rest: 90,
      useWeight: true,
      metrics: [
        ['3 × 10', 'Por pierna'],
        ["1'30\"", 'Descanso'],
        ['Estabilidad', 'Carrera'],
      ],
      cue: 'Paso firme y controlado, rodilla alineada con puntera y tronco erguido.',
    },
  },
  {
    label: 'Face Pull en polea',
    step: {
      phase: 'Fase 1 · Calentamiento & Prevención',
      phaseTone: 'amber',
      type: 'sets',
      title: 'Face Pull en Polea Alta',
      subtitle: 'Refuerzo de rotadores externos y salud escapular para hombro derecho.',
      svg: 'scapular',
      sets: 3,
      targetReps: 15,
      defaultWeight: 15,
      rest: 60,
      useWeight: true,
      metrics: [
        ['3 × 15', 'Series×Reps'],
        ["1'00\"", 'Descanso'],
        ['Preventivo', 'Hombro'],
      ],
      cue: 'Tira de la cuerda hacia la frente separando las manos y rotando externamente los hombros.',
    },
  },
  {
    label: 'Plancha lateral McGill',
    step: {
      phase: 'Fase 1 · Calentamiento & Prevención',
      phaseTone: 'amber',
      type: 'timed_sides',
      title: 'Plancha Lateral McGill',
      subtitle: 'Estabilidad lateral del cuadrado lumbar sin comprimir discos.',
      svg: 'circuit1',
      duration: 30,
      timerLabel: 'Mantén firme por lado',
      metrics: [
        ['30s / lado', 'Duración'],
        ['2 lados', 'Izq y Der'],
        ['McGill', 'Core lateral'],
      ],
      cue: 'Codo bajo el hombro, cadera alineada y abdomen en bloque evitando rotar el tronco.',
    },
  },
  {
    label: 'Elevación de gemelo',
    step: {
      phase: 'Fase 2 · Fuerza Principal',
      phaseTone: 'sky',
      type: 'sets',
      title: 'Elevación de Gemelo y Sóleo',
      subtitle: 'Resistencia de tendón de Aquiles y reactividad para series de 400 m.',
      svg: 'bulgarian',
      sets: 3,
      targetReps: 15,
      defaultWeight: 12,
      rest: 60,
      useWeight: true,
      metrics: [
        ['3 × 15', 'Series×Reps'],
        ["1'00\"", 'Descanso'],
        ['Reactividad', 'Carrera'],
      ],
      cue: 'Sube explosivo hasta puntillas, aguanta 1 segundo arriba y baja lento en 3 segundos.',
    },
  },
];

export function formatShortRest(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m === 0) return `${rem}s`;
  return `${m}'${String(rem).padStart(2, '0')}"`;
}

export function buildAutoMetrics(step: StrengthStep): [string, string][] {
  if (step.type === 'sets') {
    const sets = Math.max(1, step.sets || 3);
    const reps = Math.max(1, step.targetReps || 8);
    const rest = formatShortRest(step.rest ?? 90);
    const thirdLabel: [string, string] = step.isPullup
      ? ['CNP', 'Dominadas']
      : step.useWeight
      ? [`${step.defaultWeight || 0} kg`, 'Base']
      : ['Corporal', 'Carga'];
    return [
      [`${sets} × ${reps}`, 'Series×Reps'],
      [rest, 'Descanso'],
      thirdLabel,
    ];
  }
  if (step.type === 'timed') {
    const dur = Math.max(5, step.duration || 30);
    return [
      [`${dur}s`, 'Duración'],
      ['Continuo', 'Ritmo'],
      ['Control', 'Técnica'],
    ];
  }
  if (step.type === 'timed_sides') {
    const dur = Math.max(5, step.duration || 30);
    return [
      [`${dur}s / lado`, 'Duración'],
      ['Izq + Der', 'Ambos lados'],
      ['Control', 'Estabilidad'],
    ];
  }
  if (step.type === 'circuit') {
    const rounds = Math.max(1, step.rounds || 3);
    const rest = formatShortRest(step.rest ?? 90);
    const plank = Math.max(10, step.plankSec || 30);
    return [
      [`${rounds} Vueltas`, 'Circuito'],
      [rest, 'Descanso'],
      [`${plank}s`, step.timerCustomLabel || 'Tiempo'],
    ];
  }
  return step.metrics && step.metrics.length > 0
    ? step.metrics.slice(0, 3)
    : [
        ['Activación', 'Bloque'],
        ['Controlado', 'Ritmo'],
        ['Sin dolor', 'Regla'],
      ];
}

export function deriveStrengthHighlights(steps: StrengthStep[]): string[] {
  const highlights: string[] = [];
  for (const st of steps) {
    if (st.type === 'sets' || st.type === 'circuit') {
      const cleanTitle = st.title.replace(/^\d+\.º?\s*/, '').trim();
      if (cleanTitle) {
        highlights.push(cleanTitle.slice(0, 48));
      }
    }
    if (highlights.length >= 4) break;
  }
  if (highlights.length === 0 && steps[0]) {
    highlights.push(steps[0].title.slice(0, 48));
  }
  return highlights;
}

export function reorderSteps(steps: StrengthStep[], fromIdx: number, toIdx: number): StrengthStep[] {
  if (
    fromIdx === toIdx ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= steps.length ||
    toIdx >= steps.length
  ) {
    return steps;
  }
  const next = [...steps];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function removeStepSafe(steps: StrengthStep[], idx: number): StrengthStep[] {
  if (steps.length <= 1 || idx < 0 || idx >= steps.length) {
    return steps;
  }
  return steps.filter((_, i) => i !== idx);
}

export function makeCustomStepId(dayId: DayKey): string {
  const prefix = dayId === 'martes' ? 'm_custom_' : 'j_custom_';
  return `${prefix}${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

// Firestore does NOT support nested arrays (like [string, string][]).
// We convert metrics tuples into native { value, label } maps when writing to Firestore.
export interface FirestoreMetricItem {
  value: string;
  label: string;
}

export interface FirestoreStrengthStep {
  id: string;
  phase: string;
  phaseTone: 'amber' | 'sky' | 'emerald';
  type: 'drill' | 'timed' | 'timed_sides' | 'sets' | 'circuit';
  title: string;
  subtitle: string;
  svg: string;
  metrics: FirestoreMetricItem[];
  cue: string;
  safety: string;
  duration: number;
  timerLabel: string;
  sets: number;
  targetReps: number;
  defaultWeight: number;
  rest: number;
  useWeight: boolean;
  isPullup: boolean;
  rounds: number;
  plankSec: number;
  timerCustomLabel: string;
  items: CircuitExerciseItem[];
}

export interface FirestoreStrengthPlanPayload {
  userId: string;
  dayId: StrengthDayId;
  name: string;
  shortName: string;
  subtitle: string;
  location: string;
  duration: string;
  highlights: string[];
  steps: FirestoreStrengthStep[];
}

const VALID_STEP_TYPES = new Set<StrengthStep['type']>([
  'drill',
  'timed',
  'timed_sides',
  'sets',
  'circuit',
]);

const VALID_TONES = new Set<StrengthStep['phaseTone']>(['amber', 'sky', 'emerald']);

export function serializeStrengthPlanForFirestore(
  plan: StrengthWorkoutPlan,
  userId: string
): FirestoreStrengthPlanPayload {
  const safeSteps: FirestoreStrengthStep[] = plan.steps.slice(0, 25).map((st, idx) => {
    const cleanId =
      String(st.id || `step_${idx + 1}`)
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64) || `step_${idx + 1}`;
    const safeType: StrengthStep['type'] = VALID_STEP_TYPES.has(st.type) ? st.type : 'sets';
    const safeTone: StrengthStep['phaseTone'] = VALID_TONES.has(st.phaseTone) ? st.phaseTone : 'sky';
    const metricsSource = st.metrics && st.metrics.length > 0 ? st.metrics : buildAutoMetrics(st);
    const metrics: FirestoreMetricItem[] = metricsSource.slice(0, 3).map(([v, l]) => ({
      value: String(v ?? '').trim().slice(0, 32),
      label: String(l ?? '').trim().slice(0, 32),
    }));
    const items: CircuitExerciseItem[] = Array.isArray(st.items)
      ? st.items.slice(0, 8).map((it, i) => ({
          code: String(it.code || `${i + 1}`).trim().slice(0, 8),
          name: String(it.name || 'Ejercicio').trim().slice(0, 80),
          desc: String(it.desc || '').trim().slice(0, 140),
        }))
      : [];

    return {
      id: cleanId,
      phase: String(st.phase || 'Fase 2 · Fuerza Principal').trim().slice(0, 80),
      phaseTone: safeTone,
      type: safeType,
      title: String(st.title || 'Ejercicio').trim().slice(0, 120) || 'Ejercicio',
      subtitle: String(st.subtitle || '').trim().slice(0, 200),
      svg: String(st.svg || 'pullup').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'pullup',
      metrics,
      cue: String(st.cue || '').trim().slice(0, 320),
      safety: String(st.safety || '').trim().slice(0, 240),
      duration: Math.max(0, Math.min(600, Math.round(st.duration || 0))),
      timerLabel: String(st.timerLabel || '').trim().slice(0, 60),
      sets: Math.max(0, Math.min(20, Math.round(st.sets || 0))),
      targetReps: Math.max(0, Math.min(100, Math.round(st.targetReps || 0))),
      defaultWeight: Math.max(0, Math.min(500, Number((st.defaultWeight || 0).toFixed(1)))),
      rest: Math.max(0, Math.min(600, Math.round(st.rest || 0))),
      useWeight: Boolean(st.useWeight),
      isPullup: Boolean(st.isPullup),
      rounds: Math.max(0, Math.min(12, Math.round(st.rounds || 0))),
      plankSec: Math.max(0, Math.min(300, Math.round(st.plankSec || 0))),
      timerCustomLabel: String(st.timerCustomLabel || '').trim().slice(0, 60),
      items,
    };
  });

  const highlights = (plan.highlights.length > 0 ? plan.highlights : deriveStrengthHighlights(plan.steps))
    .map((h) => String(h).trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 6);

  return {
    userId: userId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || 'local',
    dayId: plan.id === 'jueves' ? 'jueves' : 'martes',
    name: String(plan.name || 'Sesión de Fuerza').trim().slice(0, 100) || 'Sesión de Fuerza',
    shortName: String(plan.shortName || 'Fuerza').trim().slice(0, 60) || 'Fuerza',
    subtitle: String(plan.subtitle || '').trim().slice(0, 240),
    location: String(plan.location || 'Activa Club Nou Mestalla').trim().slice(0, 120),
    duration: String(plan.duration || '60 min').trim().slice(0, 40),
    highlights,
    steps: safeSteps,
  };
}

export function deserializeStrengthPlanFromFirestore(
  raw: Partial<FirestoreStrengthPlanPayload>,
  fallback: StrengthWorkoutPlan
): StrengthWorkoutPlan {
  if (!raw || !Array.isArray(raw.steps) || raw.steps.length === 0) {
    return fallback;
  }

  const steps: StrengthStep[] = raw.steps.slice(0, 25).map((st, idx) => {
    const metrics: [string, string][] = Array.isArray(st.metrics)
      ? st.metrics.slice(0, 3).map((m) => {
          if (Array.isArray(m)) {
            return [String(m[0] ?? ''), String(m[1] ?? '')];
          }
          const obj = m as FirestoreMetricItem;
          return [String(obj?.value ?? ''), String(obj?.label ?? '')];
        })
      : [];

    const step: StrengthStep = {
      id: String(st.id || `step_${idx + 1}`),
      phase: String(st.phase || 'Fase 2 · Fuerza Principal'),
      phaseTone: VALID_TONES.has(st.phaseTone) ? st.phaseTone : 'sky',
      type: VALID_STEP_TYPES.has(st.type) ? st.type : 'sets',
      title: String(st.title || 'Ejercicio'),
      subtitle: String(st.subtitle || ''),
      svg: String(st.svg || 'pullup'),
      metrics,
      cue: String(st.cue || ''),
      ...(st.safety ? { safety: String(st.safety) } : {}),
      ...(st.duration ? { duration: Number(st.duration) } : {}),
      ...(st.timerLabel ? { timerLabel: String(st.timerLabel) } : {}),
      ...(st.sets ? { sets: Number(st.sets) } : {}),
      ...(st.targetReps ? { targetReps: Number(st.targetReps) } : {}),
      ...(typeof st.defaultWeight === 'number' ? { defaultWeight: Number(st.defaultWeight) } : {}),
      ...(typeof st.rest === 'number' ? { rest: Number(st.rest) } : {}),
      ...(typeof st.useWeight === 'boolean' ? { useWeight: st.useWeight } : {}),
      ...(typeof st.isPullup === 'boolean' ? { isPullup: st.isPullup } : {}),
      ...(st.rounds ? { rounds: Number(st.rounds) } : {}),
      ...(st.plankSec ? { plankSec: Number(st.plankSec) } : {}),
      ...(st.timerCustomLabel ? { timerCustomLabel: String(st.timerCustomLabel) } : {}),
      ...(Array.isArray(st.items) && st.items.length > 0 ? { items: st.items } : {}),
    };

    if (step.metrics.length === 0) {
      step.metrics = buildAutoMetrics(step);
    }
    return step;
  });

  return {
    ...fallback,
    name: String(raw.name || fallback.name).slice(0, 100),
    shortName: String(raw.shortName || fallback.shortName).slice(0, 60),
    subtitle: String(raw.subtitle ?? fallback.subtitle).slice(0, 240),
    location: String(raw.location ?? fallback.location).slice(0, 120),
    duration: String(raw.duration ?? fallback.duration).slice(0, 40),
    highlights:
      Array.isArray(raw.highlights) && raw.highlights.length > 0
        ? raw.highlights.map((h) => String(h)).slice(0, 6)
        : deriveStrengthHighlights(steps),
    steps,
  };
}

export interface FirestoreRunPlanPayload {
  userId: string;
  dayId: RunDayId;
  title: string;
  subtitle: string;
  location: string;
  targetDistanceKm: number;
  targetPaceLabel: string;
  structure: string[];
  cues: string[];
  isInterval: boolean;
  intervalReps: number;
  intervalDistanceM: number;
  intervalTargetSecMin: number;
  intervalTargetSecMax: number;
  intervalRestSec: number;
}

export function serializeRunPlanForFirestore(
  plan: RunWorkoutPlan,
  userId: string
): FirestoreRunPlanPayload {
  const structure = plan.structure
    .map((s) => String(s).trim().slice(0, 240))
    .filter(Boolean)
    .slice(0, 10);

  const cues = plan.cues
    .map((c) => String(c).trim().slice(0, 240))
    .filter(Boolean)
    .slice(0, 10);

  const minSec = Math.max(0, Math.min(3600, Math.round(plan.intervalTargetSecMin || 0)));
  const maxSec = Math.max(minSec, Math.min(3600, Math.round(plan.intervalTargetSecMax || minSec)));

  return {
    userId: userId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || 'local',
    dayId:
      plan.id === 'miercoles' || plan.id === 'viernes' || plan.id === 'lunes'
        ? plan.id
        : 'lunes',
    title: String(plan.title || 'Sesión de Carrera').trim().slice(0, 100) || 'Sesión de Carrera',
    subtitle: String(plan.subtitle || '').trim().slice(0, 240),
    location: String(plan.location || 'Antiguo Cauce del Río Turia').trim().slice(0, 120),
    targetDistanceKm: Math.max(0.2, Math.min(50, Number((plan.targetDistanceKm || 5).toFixed(2)))),
    targetPaceLabel: String(plan.targetPaceLabel || '').trim().slice(0, 60),
    structure: structure.length > 0 ? structure : ['Rodaje aeróbico controlado'],
    cues,
    isInterval: Boolean(plan.isInterval),
    intervalReps: Math.max(0, Math.min(30, Math.round(plan.intervalReps || 0))),
    intervalDistanceM: Math.max(0, Math.min(5000, Math.round(plan.intervalDistanceM || 0))),
    intervalTargetSecMin: minSec,
    intervalTargetSecMax: maxSec,
    intervalRestSec: Math.max(0, Math.min(600, Math.round(plan.intervalRestSec || 0))),
  };
}

export function deserializeRunPlanFromFirestore(
  raw: Partial<FirestoreRunPlanPayload>,
  fallback: RunWorkoutPlan
): RunWorkoutPlan {
  if (!raw || !raw.title) return fallback;
  return {
    ...fallback,
    title: String(raw.title).slice(0, 100),
    subtitle: String(raw.subtitle ?? fallback.subtitle).slice(0, 240),
    location: String(raw.location ?? fallback.location).slice(0, 120),
    targetDistanceKm:
      typeof raw.targetDistanceKm === 'number' && raw.targetDistanceKm > 0
        ? raw.targetDistanceKm
        : fallback.targetDistanceKm,
    targetPaceLabel: String(raw.targetPaceLabel ?? fallback.targetPaceLabel).slice(0, 60),
    structure:
      Array.isArray(raw.structure) && raw.structure.length > 0
        ? raw.structure.map((s) => String(s)).slice(0, 10)
        : fallback.structure,
    cues: Array.isArray(raw.cues) ? raw.cues.map((c) => String(c)).slice(0, 10) : fallback.cues,
    isInterval: typeof raw.isInterval === 'boolean' ? raw.isInterval : fallback.isInterval,
    intervalReps:
      typeof raw.intervalReps === 'number' && raw.intervalReps > 0
        ? raw.intervalReps
        : fallback.intervalReps,
    intervalDistanceM:
      typeof raw.intervalDistanceM === 'number' && raw.intervalDistanceM > 0
        ? raw.intervalDistanceM
        : fallback.intervalDistanceM,
    intervalTargetSecMin:
      typeof raw.intervalTargetSecMin === 'number' && raw.intervalTargetSecMin > 0
        ? raw.intervalTargetSecMin
        : fallback.intervalTargetSecMin,
    intervalTargetSecMax:
      typeof raw.intervalTargetSecMax === 'number' && raw.intervalTargetSecMax > 0
        ? raw.intervalTargetSecMax
        : fallback.intervalTargetSecMax,
    intervalRestSec:
      typeof raw.intervalRestSec === 'number' && raw.intervalRestSec > 0
        ? raw.intervalRestSec
        : fallback.intervalRestSec,
  };
}

/**
 * Upgrades untouched legacy default running plans stored in localStorage so users
 * automatically receive the updated Wednesday (Pistas Turia / Burjassot) and Friday
 * (Tirada Larga Intensa) defaults without overwriting custom edits.
 */
export function migrateLegacyDefaultRunPlans(
  saved: Partial<Record<RunDayId, RunWorkoutPlan>> | undefined,
  defaults: Record<RunDayId, RunWorkoutPlan>
): Record<RunDayId, RunWorkoutPlan> {
  const lunes = saved?.lunes?.title ? saved.lunes : defaults.lunes;

  const isLegacyMiercoles =
    saved?.miercoles?.title === 'Series 6 × 400 m (Ritmo Vivo)' &&
    saved?.miercoles?.location === 'Antiguo Cauce del Río Turia';
  const miercoles =
    !saved?.miercoles?.title || isLegacyMiercoles ? defaults.miercoles : saved.miercoles;

  const isLegacyViernes =
    saved?.viernes?.title === '5 km Progresivos' &&
    saved?.viernes?.targetDistanceKm === 5;
  const viernes =
    !saved?.viernes?.title || isLegacyViernes ? defaults.viernes : saved.viernes;

  return { lunes, miercoles, viernes };
}

export interface ParsedTrainingPdfSessionRun {
  dayId: RunDayId;
  title: string;
  subtitle: string;
  location: string;
  targetDistanceKm: number;
  targetPaceLabel: string;
  structure: string[];
  cues: string[];
  isInterval?: boolean;
  intervalReps?: number;
  intervalDistanceM?: number;
  intervalTargetSecMin?: number;
  intervalTargetSecMax?: number;
  intervalRestSec?: number;
}

export interface ParsedTrainingPdfSessionStrength {
  dayId: StrengthDayId;
  name: string;
  subtitle: string;
  location: string;
  duration: string;
  exercises: Array<{
    title: string;
    sets: number;
    targetReps: number;
    restSec: number;
    cue: string;
    phase?: string;
  }>;
}

export interface ParsedTrainingPdfResult {
  summary: string;
  runPlans: Partial<Record<RunDayId, RunWorkoutPlan>>;
  strengthPlans: Partial<Record<StrengthDayId, StrengthWorkoutPlan>>;
}

export function sanitizeParsedTrainingPdf(
  raw: {
    summary?: string;
    runSessions?: Array<Partial<ParsedTrainingPdfSessionRun>>;
    strengthSessions?: Array<Partial<ParsedTrainingPdfSessionStrength>>;
  },
  currentRunPlans: Record<RunDayId, RunWorkoutPlan>,
  currentStrengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>
): ParsedTrainingPdfResult {
  const runPlans: Partial<Record<RunDayId, RunWorkoutPlan>> = {};
  const strengthPlans: Partial<Record<StrengthDayId, StrengthWorkoutPlan>> = {};

  if (Array.isArray(raw.runSessions)) {
    for (const s of raw.runSessions) {
      const dayId = String(s?.dayId || '').toLowerCase().trim() as RunDayId;
      if (dayId !== 'lunes' && dayId !== 'miercoles' && dayId !== 'viernes') continue;
      if (!s.title || !String(s.title).trim()) continue;
      const base = currentRunPlans[dayId];
      runPlans[dayId] = deserializeRunPlanFromFirestore(
        {
          dayId,
          title: String(s.title).trim().slice(0, 100),
          subtitle: String(s.subtitle || base.subtitle).trim().slice(0, 240),
          location: String(s.location || base.location).trim().slice(0, 120),
          targetDistanceKm:
            typeof s.targetDistanceKm === 'number' && s.targetDistanceKm > 0
              ? Math.min(50, Number(s.targetDistanceKm.toFixed(2)))
              : base.targetDistanceKm,
          targetPaceLabel: String(s.targetPaceLabel || base.targetPaceLabel).trim().slice(0, 60),
          structure:
            Array.isArray(s.structure) && s.structure.length > 0
              ? s.structure.map((line) => String(line).trim().slice(0, 240)).filter(Boolean).slice(0, 10)
              : base.structure,
          cues:
            Array.isArray(s.cues) && s.cues.length > 0
              ? s.cues.map((line) => String(line).trim().slice(0, 240)).filter(Boolean).slice(0, 8)
              : base.cues,
          isInterval: typeof s.isInterval === 'boolean' ? s.isInterval : base.isInterval,
          intervalReps:
            typeof s.intervalReps === 'number' && s.intervalReps > 0
              ? Math.min(30, Math.round(s.intervalReps))
              : base.intervalReps,
          intervalDistanceM:
            typeof s.intervalDistanceM === 'number' && s.intervalDistanceM > 0
              ? Math.min(5000, Math.round(s.intervalDistanceM))
              : base.intervalDistanceM,
          intervalTargetSecMin:
            typeof s.intervalTargetSecMin === 'number' && s.intervalTargetSecMin > 0
              ? Math.min(3600, Math.round(s.intervalTargetSecMin))
              : base.intervalTargetSecMin,
          intervalTargetSecMax:
            typeof s.intervalTargetSecMax === 'number' && s.intervalTargetSecMax > 0
              ? Math.min(3600, Math.round(s.intervalTargetSecMax))
              : base.intervalTargetSecMax,
          intervalRestSec:
            typeof s.intervalRestSec === 'number' && s.intervalRestSec > 0
              ? Math.min(600, Math.round(s.intervalRestSec))
              : base.intervalRestSec,
        },
        base
      );
    }
  }

  if (Array.isArray(raw.strengthSessions)) {
    for (const s of raw.strengthSessions) {
      const dayId = String(s?.dayId || '').toLowerCase().trim() as StrengthDayId;
      if (dayId !== 'martes' && dayId !== 'jueves') continue;
      if (!Array.isArray(s.exercises) || s.exercises.length === 0) continue;
      const base = currentStrengthPlans[dayId];
      const mappedSteps: StrengthStep[] = s.exercises
        .filter((ex) => ex && typeof ex.title === 'string' && ex.title.trim().length > 0)
        .slice(0, 20)
        .map((ex, idx) => {
          const title = String(ex.title).trim().slice(0, 120);
          const lower = title.toLowerCase();
          const isPullup = lower.includes('dominada');
          const sets = Math.max(1, Math.min(15, Math.round(Number(ex.sets) || 4)));
          const targetReps = Math.max(1, Math.min(100, Math.round(Number(ex.targetReps) || 8)));
          const rest = Math.max(20, Math.min(300, Math.round(Number(ex.restSec) || 90)));
          const phase = String(ex.phase || 'Fase 2 · Fuerza Principal').trim().slice(0, 80);
          const phaseTone: StrengthStep['phaseTone'] = phase.toLowerCase().includes('calent')
            ? 'amber'
            : phase.toLowerCase().includes('descarga') || phase.toLowerCase().includes('estir')
            ? 'emerald'
            : 'sky';
          const step: StrengthStep = {
            id: `${dayId}_pdf_${idx + 1}`,
            phase,
            phaseTone,
            type: 'sets',
            title: `${idx + 1}.º ${title}`,
            subtitle: String(ex.cue || 'Importado desde PDF de entrenamiento').trim().slice(0, 200),
            svg: isPullup
              ? 'pullup'
              : lower.includes('press') && lower.includes('banca')
              ? 'bench'
              : lower.includes('press')
              ? 'ohp'
              : lower.includes('remo')
              ? 'dbrow'
              : lower.includes('peso muerto') || lower.includes('rdl')
              ? 'rdl'
              : lower.includes('zancada') || lower.includes('sentadilla') || lower.includes('búlgara')
              ? 'bulgarian'
              : 'cablerow',
            sets,
            targetReps,
            rest,
            useWeight: !isPullup,
            isPullup,
            metrics: [],
            cue: String(ex.cue || 'Ejecución controlada cuidando hombro derecho y lumbar.').trim().slice(0, 320),
          };
          step.metrics = buildAutoMetrics(step);
          return step;
        });

      if (mappedSteps.length > 0) {
        strengthPlans[dayId] = {
          ...base,
          name: String(s.name || base.name).trim().slice(0, 100),
          subtitle: String(s.subtitle || base.subtitle).trim().slice(0, 240),
          location: String(s.location || base.location).trim().slice(0, 120),
          duration: String(s.duration || base.duration).trim().slice(0, 40),
          highlights: deriveStrengthHighlights(mappedSteps),
          steps: mappedSteps,
        };
      }
    }
  }

  return {
    summary:
      String(raw.summary || 'Plan de entrenamiento extraído del PDF.').trim().slice(0, 500),
    runPlans,
    strengthPlans,
  };
}
