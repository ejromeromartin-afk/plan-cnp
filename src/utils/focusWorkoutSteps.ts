import type {
  CircuitExerciseItem,
  RunWorkoutPlan,
  StrengthStep,
  StrengthWorkoutPlan,
} from '../types/training';
import { buildRunGuidedSteps } from './runGuidedSteps';

export type FocusWorkoutKind =
  | 'timed'
  | 'timed_sides'
  | 'sets'
  | 'drill'
  | 'circuit'
  | 'main_run';

export interface FocusWorkoutStep {
  id: string;
  index: number;
  total: number;
  phaseShort: string;
  phaseTone: 'amber' | 'sky' | 'emerald';
  title: string;
  headlineTarget: string;
  shortCue: string;
  svg: string;
  kind: FocusWorkoutKind;
  durationSec?: number;
  timerLabel?: string;
  sets?: number;
  targetReps?: number;
  defaultWeight?: number;
  useWeight?: boolean;
  restSec?: number;
  isPullup?: boolean;
  rounds?: number;
  plankSec?: number;
  timerCustomLabel?: string;
  circuitItems?: CircuitExerciseItem[];
  structureLines?: string[];
  isIntervalRun?: boolean;
  nextTitle: string | null;
}

function cleanStepTitle(raw: string): string {
  return raw.replace(/^\d+\.º\s*/, '').replace(/^\d+\.\s*/, '').trim() || raw.trim();
}

function extractShortPhase(
  phaseLabel: string,
  tone: 'amber' | 'sky' | 'emerald',
  kind?: FocusWorkoutKind
): string {
  const lower = phaseLabel.toLowerCase();
  if (kind === 'circuit' || lower.includes('circuito') || lower.includes('metab')) return 'Circuito';
  if (lower.includes('calentamiento') || lower.includes('activaci')) return 'Calentamiento';
  if (lower.includes('estiramiento') && !lower.includes('enfriamiento')) return 'Movilidad';
  if (lower.includes('enfriamiento') || lower.includes('vuelta a la calma')) return 'Enfriamiento';
  if (kind === 'sets' || lower.includes('fuerza')) return 'Fuerza';
  if (kind === 'main_run' || lower.includes('principal') || lower.includes('carrera')) return 'Carrera';
  return tone === 'amber' ? 'Calentamiento' : tone === 'emerald' ? 'Enfriamiento' : 'Principal';
}

function formatStrengthHeadline(step: StrengthStep): string {
  if (step.type === 'sets') {
    const sets = step.sets || 3;
    const reps = step.targetReps || 8;
    const restPart = step.rest ? ` · Descanso ${step.rest}s` : '';
    const weightPart =
      step.useWeight && step.defaultWeight ? ` · ${step.defaultWeight} kg` : '';
    return `${sets} series × ${reps} reps${weightPart}${restPart}`;
  }
  if (step.type === 'timed_sides') {
    return `${step.duration || 30} segundos por lado`;
  }
  if (step.type === 'timed') {
    return `${step.duration || 30} segundos · ${step.timerLabel || 'Mantener'}`;
  }
  if (step.type === 'circuit') {
    const rounds = step.rounds || 3;
    const itemsCount = step.items?.length || 3;
    return `${rounds} vueltas · ${itemsCount} ejercicios seguidos`;
  }
  const primaryVal = step.metrics?.[0]?.[0];
  const primaryUnit = step.metrics?.[0]?.[1];
  if (primaryVal && primaryUnit) {
    return `${primaryVal} ${primaryUnit.toLowerCase()}`;
  }
  return primaryVal || step.subtitle;
}

export function buildFocusStepsFromStrength(plan: StrengthWorkoutPlan): FocusWorkoutStep[] {
  const raw = plan.steps || [];
  const total = raw.length;
  return raw.map((st, idx) => {
    const nextStep = raw[idx + 1];
    return {
      id: st.id,
      index: idx,
      total,
      phaseShort: extractShortPhase(st.phase, st.phaseTone, st.type),
      phaseTone: st.phaseTone,
      title: cleanStepTitle(st.title),
      headlineTarget: formatStrengthHeadline(st),
      shortCue: st.cue || st.subtitle,
      svg: st.svg,
      kind: st.type,
      durationSec: st.duration,
      timerLabel: st.timerLabel,
      sets: st.sets,
      targetReps: st.targetReps,
      defaultWeight: st.defaultWeight,
      useWeight: st.useWeight,
      restSec: st.rest,
      isPullup: st.isPullup,
      rounds: st.rounds,
      plankSec: st.plankSec,
      timerCustomLabel: st.timerCustomLabel,
      circuitItems: st.items,
      nextTitle: nextStep ? cleanStepTitle(nextStep.title) : null,
    };
  });
}

export function buildFocusStepsFromRun(plan: RunWorkoutPlan): FocusWorkoutStep[] {
  const guided = buildRunGuidedSteps(plan);
  const total = guided.length;
  return guided.map((st, idx) => {
    const nextStep = guided[idx + 1];
    let headlineTarget = st.subtitle;
    if (st.type === 'timed_sides') {
      headlineTarget = `${st.duration || 30} segundos por lado`;
    } else if (st.type === 'timed') {
      const dur = st.duration || 30;
      headlineTarget =
        dur >= 60 ? `${Math.round(dur / 60)} min · ${st.timerLabel || 'Ritmo suave'}` : `${dur} segundos`;
    } else if (st.type === 'drill') {
      headlineTarget = `${st.targetReps || 10} repeticiones controladas`;
    } else if (st.type === 'main_run') {
      headlineTarget = `${plan.targetDistanceKm} km · ${plan.targetPaceLabel}`;
    }

    return {
      id: st.id,
      index: idx,
      total,
      phaseShort: extractShortPhase(st.phaseLabel, st.phaseTone, st.type),
      phaseTone: st.phaseTone,
      title: cleanStepTitle(st.title),
      headlineTarget,
      shortCue: st.cue || st.subtitle,
      svg: st.svg,
      kind: st.type,
      durationSec: st.duration,
      timerLabel: st.timerLabel,
      targetReps: st.targetReps,
      structureLines: st.type === 'main_run' ? plan.structure : undefined,
      isIntervalRun: st.type === 'main_run' ? Boolean(plan.isInterval) : undefined,
      nextTitle: nextStep ? cleanStepTitle(nextStep.title) : null,
    };
  });
}

export function computeFocusProgressPct(stepIdx: number, totalSteps: number): number {
  if (totalSteps <= 0) return 0;
  const clamped = Math.max(0, Math.min(stepIdx, totalSteps - 1));
  return Math.round(((clamped + 1) / totalSteps) * 100);
}

export function getNextFocusStepIndex(
  currentIdx: number,
  totalSteps: number
): { nextIdx: number; isComplete: boolean } {
  if (totalSteps <= 0 || currentIdx >= totalSteps - 1) {
    return { nextIdx: Math.max(0, totalSteps - 1), isComplete: true };
  }
  return { nextIdx: currentIdx + 1, isComplete: false };
}

export function getPrevFocusStepIndex(currentIdx: number): number {
  return Math.max(0, currentIdx - 1);
}
