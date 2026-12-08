export type DayKey =
  | 'lunes'
  | 'martes'
  | 'miercoles'
  | 'jueves'
  | 'viernes'
  | 'sabado'
  | 'domingo';

export type StrengthDayId = 'martes' | 'jueves';
export type RunDayId = 'lunes' | 'miercoles' | 'viernes';
export type Modality = 'strength' | 'run' | 'recovery';
export type BodyStatus = 'ok' | 'caution' | 'pain';
export type WorkoutSource = 'guided' | 'gps' | 'apple_watch_import' | 'manual' | 'seed';

export interface AthleteProfile {
  userId: string;
  displayName: string;
  target1000mSec: number; // 200s = 3:20
  targetPullups: number; // 20
  currentPullupsMax: number; // 8
  currentWeightKg: number; // 90.5
  targetWeightKg: number; // 75.0
  targetKcal: number; // 2150
  targetProteinG: number; // 150
  updatedAt?: unknown;
}

export interface WorkoutLog {
  id: string;
  userId: string;
  date: string; // YYYY-MM-DD
  dayKey: DayKey;
  modality: Modality;
  title: string;
  location: string;
  durationMin: number;
  estimatedKcalBurn: number;
  distanceKm: number;
  avgPaceSecPerKm: number;
  cadenceSpm: number;
  avgHr: number;
  splits: string[];
  pullupsTotal: number;
  totalSets: number;
  effortRpe: number;
  shoulderStatus: BodyStatus;
  lumbarStatus: BodyStatus;
  sensations: string[];
  notes: string;
  source: WorkoutSource;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StrengthExerciseRecord {
  userId: string;
  exerciseId: string;
  lastWeightKg: number;
  lastReps: number;
  bestWeightKg: number;
  bestReps: number;
  updatedAt?: unknown;
}

export interface BodyWeightEntry {
  id: string;
  userId: string;
  date: string; // YYYY-MM-DD
  weightKg: number;
  note: string;
  createdAt?: unknown;
}

export interface CircuitExerciseItem {
  code: string;
  name: string;
  desc: string;
}

export interface StrengthStep {
  id: string;
  phase: string;
  phaseTone: 'amber' | 'sky' | 'emerald';
  type: 'drill' | 'timed' | 'timed_sides' | 'sets' | 'circuit';
  title: string;
  subtitle: string;
  svg: string;
  metrics: [string, string][];
  cue: string;
  safety?: string;
  duration?: number;
  timerLabel?: string;
  sets?: number;
  targetReps?: number;
  defaultWeight?: number;
  rest?: number;
  useWeight?: boolean;
  isPullup?: boolean;
  rounds?: number;
  plankSec?: number;
  timerCustomLabel?: string;
  items?: CircuitExerciseItem[];
}

export interface StrengthWorkoutPlan {
  id: DayKey;
  badge: string;
  name: string;
  shortName: string;
  subtitle: string;
  location: string;
  duration: string;
  focus: string;
  highlights: string[];
  steps: StrengthStep[];
}

export interface RunWorkoutPlan {
  id: DayKey;
  dayLabel: string;
  title: string;
  subtitle: string;
  location: string;
  targetDistanceKm: number;
  targetPaceLabel: string;
  structure: string[];
  isInterval?: boolean;
  intervalReps?: number;
  intervalDistanceM?: number;
  intervalTargetSecMin?: number;
  intervalTargetSecMax?: number;
  intervalRestSec?: number;
  cues: string[];
}

export type WeeklyTrainingType = 'Carrera' | 'Fuerza' | 'Recuperacion' | 'Descanso';

export interface WeeklyTrainingExercise {
  bloque: string;
  ejercicio: string;
  seriesReps: string;
  descanso: string;
  claveTecnica: string;
}

export interface WeeklyTrainingDayPlan {
  tituloCorto: string;
  tipo: WeeklyTrainingType;
  horario: string;
  ubicacion: string;
  subtituloRitmo: string;
  descripcion: string;
  ejercicios: WeeklyTrainingExercise[];
}

export type WeeklyTrainingPlan = Record<DayKey, WeeklyTrainingDayPlan>;

export interface WeeklyTrainingPlanDoc {
  userId: string;
  days: WeeklyTrainingPlan;
  sourceLabel: string;
  updatedAt?: unknown;
}

export interface WeeklyDaySchedule {
  dayKey: DayKey;
  short: string;
  label: string;
  modality: Modality | 'rest';
  title: string;
  subtitle: string;
  location: string;
  targetLine: string;
  actionTarget: 'strength_martes' | 'strength_jueves' | 'run_lunes' | 'run_miercoles' | 'run_viernes' | 'recovery' | 'rest';
}

export interface SetLogRow {
  weight: number | '';
  reps: number | '';
  done: boolean;
}

export interface ActiveStrengthSession {
  stepIdx: number;
  startedAt: number | null;
  completedSteps: Record<string, boolean>;
  logs: Record<string, SetLogRow[]>;
  sideLogs: Record<string, { izq?: boolean; der?: boolean }>;
  circuit: Record<string, Record<string, boolean>>;
  sensations: string[];
  shoulderStatus: BodyStatus;
  lumbarStatus: BodyStatus;
}

export interface ParsedAppleRun {
  date: string;
  title: string;
  distanceKm: number;
  durationSec: number;
  avgPaceSecPerKm: number;
  cadenceSpm: number;
  avgHr: number;
  activeKcal: number;
  splits: string[];
  summaryNote: string;
}
