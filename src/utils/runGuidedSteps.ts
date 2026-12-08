import type { RunWorkoutPlan, StrengthStep } from '../types/training';
import { formatShortRest } from './planUtils';

export type GuidedPhaseKey = 'calentamiento' | 'estiramiento' | 'entrene' | 'enfriamiento';

export interface RunGuidedStep {
  id: string;
  phaseKey: GuidedPhaseKey;
  phaseLabel: string;
  phaseTone: 'amber' | 'sky' | 'emerald';
  type: 'drill' | 'timed' | 'timed_sides' | 'main_run';
  title: string;
  subtitle: string;
  svg: string;
  duration?: number;
  timerLabel?: string;
  targetReps?: number;
  metrics: [string, string][];
  cue: string;
}

export interface PhaseGroup<T> {
  key: GuidedPhaseKey;
  label: string;
  tone: 'amber' | 'sky' | 'emerald';
  items: Array<{ step: T; index: number }>;
}

export function buildRunGuidedSteps(plan: RunWorkoutPlan): RunGuidedStep[] {
  const isInterval = Boolean(plan.isInterval);
  const warmupRunMin = isInterval ? 12 : 5;
  const repsCount = plan.intervalReps || 6;
  const distM = plan.intervalDistanceM || 400;
  const restLabel = formatShortRest(plan.intervalRestSec || 90);

  const mainTitle = isInterval
    ? `Series ${repsCount} × ${distM} m en Pista`
    : plan.title;

  const mainMetrics: [string, string][] = isInterval
    ? [
        [`${repsCount} × ${distM} m`, 'Series'],
        [plan.targetPaceLabel, 'Objetivo'],
        [restLabel, 'Descanso'],
      ]
    : [
        [`${plan.targetDistanceKm} km`, 'Distancia'],
        [plan.targetPaceLabel, 'Ritmo'],
        ['170 ppm', 'Cadencia'],
      ];

  return [
    {
      id: `${plan.id}_w1`,
      phaseKey: 'calentamiento',
      phaseLabel: 'Fase 1 · Calentamiento',
      phaseTone: 'amber',
      type: 'drill',
      title: '1. Movilidad de Tobillo y Cadera',
      subtitle: 'Lubrica tobillos, rodillas y cadera antes de empezar a impactar.',
      svg: 'ankle_hip_mob',
      targetReps: 10,
      metrics: [
        ['10 / lado', 'Círculos'],
        ['Suave', 'Ritmo'],
        ['2 min', 'Duración'],
      ],
      cue: 'Realiza 10 círculos amplios por tobillo y 10 rotaciones de cadera (abrir/cerrar valla) por cada pierna sin prisas.',
    },
    {
      id: `${plan.id}_w2`,
      phaseKey: 'calentamiento',
      phaseLabel: 'Fase 1 · Calentamiento',
      phaseTone: 'amber',
      type: 'drill',
      title: '2. Skipping Bajo y Talones al Glúteo',
      subtitle: 'Eleva pulsaciones y activa la reactividad del pie y la cadera.',
      svg: 'skipping_drills',
      targetReps: 20,
      metrics: [
        ['2 × 20', 'Reps'],
        ['Reactivo', 'Apoyo'],
        ['30"', 'Descanso'],
      ],
      cue: 'Mantén el torso erguido y apoya de metatarso con zancada rápida y ligera. Alterna 20 reps de skipping bajo + 20 talones al glúteo.',
    },
    {
      id: `${plan.id}_w3`,
      phaseKey: 'calentamiento',
      phaseLabel: 'Fase 1 · Calentamiento',
      phaseTone: 'amber',
      type: 'timed',
      title: isInterval
        ? '3. Trote Suave + 3 Progresivos (60 m)'
        : '3. Trote Suave de Activación',
      subtitle: isInterval
        ? 'Prepara sistema cardiovascular y fibras rápidas antes de las series en pista.'
        : 'Entra en calor de forma progresiva antes de fijar el ritmo de la tirada.',
      svg: 'run_easy',
      duration: warmupRunMin * 60,
      timerLabel: `Trote ${warmupRunMin} min`,
      metrics: [
        [`${warmupRunMin} min`, 'Trote Z1-Z2'],
        [isInterval ? '3 × 60 m' : 'Progresivo', 'Activación'],
        ['Suave', 'Respiración'],
      ],
      cue: isInterval
        ? 'Trota muy suave 10–12 minutos y remata con 3 rectas progresivas de 60 metros acelerando sin llegar al sprint máximo.'
        : 'Comienza los primeros 5 minutos muy suave dejando que articulaciones y respiración entren en ritmo cómodo.',
    },
    {
      id: `${plan.id}_s1`,
      phaseKey: 'estiramiento',
      phaseLabel: 'Fase 2 · Estiramiento Dinámico',
      phaseTone: 'amber',
      type: 'drill',
      title: '4. Balanceos de Pierna (Frontal y Lateral)',
      subtitle: 'Activa isquiotibiales y aductores en rango dinámico sin perder tensión elástica.',
      svg: 'leg_swings',
      targetReps: 10,
      metrics: [
        ['10 / lado', 'Frontal'],
        ['10 / lado', 'Lateral'],
        ['Dinámico', 'Sin forzar'],
      ],
      cue: 'Apoya una mano en una valla o árbol y balancea la pierna suelta hacia delante/atrás (10 reps) y de lado a lado (10 reps) por cada pierna.',
    },
    {
      id: `${plan.id}_s2`,
      phaseKey: 'estiramiento',
      phaseLabel: 'Fase 2 · Estiramiento Dinámico',
      phaseTone: 'amber',
      type: 'timed_sides',
      title: '5. Estiramiento Dinámico de Psoas',
      subtitle: 'Libera el flexor de cadera para alargar la zancada y proteger la zona lumbar.',
      svg: 'psoas',
      duration: 30,
      metrics: [
        ['30s', 'Cada lado'],
        ['Glúteo', 'Activado'],
        ['1×', 'Por pierna'],
      ],
      cue: 'En posición de zancada, aprieta el glúteo trasero (retroversión pélvica) y adelanta suavemente la cadera sin arquear la espalda baja.',
    },
    {
      id: `${plan.id}_main`,
      phaseKey: 'entrene',
      phaseLabel: 'Fase 3 · Entrenamiento Principal',
      phaseTone: 'sky',
      type: 'main_run',
      title: `6. ${mainTitle}`,
      subtitle: plan.subtitle,
      svg: isInterval ? 'run_intervals' : 'run_tempo',
      metrics: mainMetrics,
      cue: plan.cues.join(' '),
    },
    {
      id: `${plan.id}_c1`,
      phaseKey: 'enfriamiento',
      phaseLabel: 'Fase 4 · Enfriamiento y Estiramiento',
      phaseTone: 'emerald',
      type: 'timed',
      title: '7. Vuelta a la Calma (Caminata Suave)',
      subtitle: 'Baja pulsaciones progresivamente y facilita el retorno venoso.',
      svg: 'run_easy',
      duration: 300,
      timerLabel: 'Caminata suave',
      metrics: [
        ['5 min', 'Caminata'],
        ['Lenta', 'Respiración'],
        ['Descarga', 'Pulso'],
      ],
      cue: 'Camina tranquilo 5 minutos soltando brazos y hombros, inhalando por la nariz y exhalando largo por la boca.',
    },
    {
      id: `${plan.id}_c2`,
      phaseKey: 'enfriamiento',
      phaseLabel: 'Fase 4 · Enfriamiento y Estiramiento',
      phaseTone: 'emerald',
      type: 'timed_sides',
      title: '8. Estiramiento de Gemelo e Isquios',
      subtitle: 'Libera la tensión acumulada en gemelos, sóleo y cadena posterior.',
      svg: 'calf_hamstring_stretch',
      duration: 35,
      metrics: [
        ['35s', 'Cada lado'],
        ['Suave', 'Sin rebote'],
        ['Cadena', 'Posterior'],
      ],
      cue: 'Mantén la espalda recta, talón apoyado y lleva el pecho suavemente hacia delante hasta notar un estiramiento cómodo (sin dolor).',
    },
    {
      id: `${plan.id}_c3`,
      phaseKey: 'enfriamiento',
      phaseLabel: 'Fase 4 · Enfriamiento y Estiramiento',
      phaseTone: 'emerald',
      type: 'timed_sides',
      title: '9. Figura 4 (Glúteo y Piramidal)',
      subtitle: 'Descarga la cadera y protege el nervio ciático y la zona lumbar tras correr.',
      svg: 'figure4',
      duration: 35,
      metrics: [
        ['35s', 'Cada lado'],
        ['Espalda', 'Apoyada'],
        ['Descarga', 'Glúteo'],
      ],
      cue: 'Tumbado boca arriba, cruza un tobillo sobre la rodilla opuesta y acerca la pierna suavemente hacia el pecho manteniendo el sacro apoyado.',
    },
    {
      id: `${plan.id}_c4`,
      phaseKey: 'enfriamiento',
      phaseLabel: 'Fase 4 · Enfriamiento y Estiramiento',
      phaseTone: 'emerald',
      type: 'timed',
      title: "10. Posición del Niño (Child's Pose)",
      subtitle: 'Descomprime la zona lumbar para cerrar la sesión completamente descargado.',
      svg: 'childpose',
      duration: 40,
      timerLabel: 'Respira y relaja',
      metrics: [
        ['40s', 'Duración'],
        ['Profunda', 'Respiración'],
        ['Fin', 'Sesión'],
      ],
      cue: 'Lleva glúteos hacia los talones y estira brazos lejos hacia delante. Exhala lento soltando cualquier tensión en espalda baja.',
    },
  ];
}

export function classifyStrengthStepPhase(step: StrengthStep): GuidedPhaseKey {
  const lower = `${step.phase} ${step.title}`.toLowerCase();
  if (lower.includes('descarga') || lower.includes('enfriamiento') || lower.includes('fase 4')) {
    return 'enfriamiento';
  }
  if (lower.includes('estiramiento') && (lower.includes('fase 1') || lower.includes('calentamiento'))) {
    return 'estiramiento';
  }
  if (
    lower.includes('calentamiento') ||
    lower.includes('activación') ||
    lower.includes('activacion') ||
    lower.includes('fase 1')
  ) {
    return 'calentamiento';
  }
  return 'entrene';
}

export function groupStrengthStepsByPhase(steps: StrengthStep[]): PhaseGroup<StrengthStep>[] {
  const defs: Array<{ key: GuidedPhaseKey; label: string; tone: 'amber' | 'sky' | 'emerald' }> = [
    { key: 'calentamiento', label: '1. Calentamiento y Activación', tone: 'amber' },
    { key: 'estiramiento', label: '2. Estiramiento Dinámico', tone: 'amber' },
    { key: 'entrene', label: '3. Entrenamiento Principal y Circuito', tone: 'sky' },
    { key: 'enfriamiento', label: '4. Estiramiento y Enfriamiento', tone: 'emerald' },
  ];

  const buckets: Record<GuidedPhaseKey, Array<{ step: StrengthStep; index: number }>> = {
    calentamiento: [],
    estiramiento: [],
    entrene: [],
    enfriamiento: [],
  };

  steps.forEach((step, index) => {
    const key = classifyStrengthStepPhase(step);
    buckets[key].push({ step, index });
  });

  return defs
    .map((d) => ({ ...d, items: buckets[d.key] }))
    .filter((g) => g.items.length > 0);
}

export function groupRunStepsByPhase(steps: RunGuidedStep[]): PhaseGroup<RunGuidedStep>[] {
  const defs: Array<{ key: GuidedPhaseKey; label: string; tone: 'amber' | 'sky' | 'emerald' }> = [
    { key: 'calentamiento', label: '1. Calentamiento', tone: 'amber' },
    { key: 'estiramiento', label: '2. Estiramiento Dinámico', tone: 'amber' },
    { key: 'entrene', label: '3. Entrenamiento Principal', tone: 'sky' },
    { key: 'enfriamiento', label: '4. Enfriamiento y Estiramiento', tone: 'emerald' },
  ];

  const buckets: Record<GuidedPhaseKey, Array<{ step: RunGuidedStep; index: number }>> = {
    calentamiento: [],
    estiramiento: [],
    entrene: [],
    enfriamiento: [],
  };

  steps.forEach((step, index) => {
    buckets[step.phaseKey].push({ step, index });
  });

  return defs
    .map((d) => ({ ...d, items: buckets[d.key] }))
    .filter((g) => g.items.length > 0);
}
