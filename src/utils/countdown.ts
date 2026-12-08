export type CountdownTone = 'ready' | 'count' | 'go';

export interface CountdownStepSpec {
  id: 'ready' | 'three' | 'two' | 'one' | 'go';
  label: string;
  sublabel: string;
  speech: string;
  durationMs: number;
  beepHz: number;
  beepDurationSec: number;
  vibratePattern: number[];
  tone: CountdownTone;
}

export const WORKOUT_COUNTDOWN_STEPS: readonly CountdownStepSpec[] = [
  {
    id: 'ready',
    label: 'PREPARADO',
    sublabel: 'Colócate en posición',
    speech: 'Preparado',
    durationMs: 1100,
    beepHz: 520,
    beepDurationSec: 0.12,
    vibratePattern: [60],
    tone: 'ready',
  },
  {
    id: 'three',
    label: '3',
    sublabel: 'Respira y enfoca',
    speech: 'Tres',
    durationMs: 900,
    beepHz: 660,
    beepDurationSec: 0.1,
    vibratePattern: [45],
    tone: 'count',
  },
  {
    id: 'two',
    label: '2',
    sublabel: 'Tensión activa',
    speech: 'Dos',
    durationMs: 900,
    beepHz: 740,
    beepDurationSec: 0.1,
    vibratePattern: [45],
    tone: 'count',
  },
  {
    id: 'one',
    label: '1',
    sublabel: 'Listo para salir',
    speech: 'Uno',
    durationMs: 900,
    beepHz: 840,
    beepDurationSec: 0.12,
    vibratePattern: [55],
    tone: 'count',
  },
  {
    id: 'go',
    label: '¡YA!',
    sublabel: '¡A por ello!',
    speech: '¡Ya!',
    durationMs: 650,
    beepHz: 1120,
    beepDurationSec: 0.28,
    vibratePattern: [120, 60, 140],
    tone: 'go',
  },
] as const;

export function getCountdownTotalDurationMs(
  steps: readonly CountdownStepSpec[] = WORKOUT_COUNTDOWN_STEPS
): number {
  return steps.reduce((sum, step) => sum + step.durationMs, 0);
}

export type GpsSignalQuality = 'searching' | 'excellent' | 'good' | 'fair' | 'weak';

export interface GpsSignalBadge {
  quality: GpsSignalQuality;
  label: string;
  bars: 0 | 1 | 2 | 3 | 4;
  detail: string;
}

export function classifyGpsAccuracy(
  accuracyM: number | null,
  gpsActive: boolean
): GpsSignalBadge {
  if (accuracyM === null || !Number.isFinite(accuracyM) || accuracyM <= 0) {
    return {
      quality: 'searching',
      label: gpsActive ? 'Buscando satélite...' : 'GPS listo',
      bars: 0,
      detail: gpsActive ? 'Esperando señal estable' : 'Se activará al iniciar',
    };
  }
  const rounded = Math.round(accuracyM);
  if (rounded <= 10) {
    return {
      quality: 'excellent',
      label: 'Señal excelente',
      bars: 4,
      detail: `±${rounded} m`,
    };
  }
  if (rounded <= 20) {
    return {
      quality: 'good',
      label: 'Señal buena',
      bars: 3,
      detail: `±${rounded} m`,
    };
  }
  if (rounded <= 35) {
    return {
      quality: 'fair',
      label: 'Señal media',
      bars: 2,
      detail: `±${rounded} m`,
    };
  }
  return {
    quality: 'weak',
    label: 'Señal débil',
    bars: 1,
    detail: `±${rounded} m (filtrado)`,
  };
}

export function computeSpeedKmh(distanceKm: number, elapsedSec: number): number {
  if (distanceKm <= 0 || elapsedSec <= 0) return 0;
  const kmh = distanceKm / (elapsedSec / 3600);
  if (!Number.isFinite(kmh) || kmh <= 0) return 0;
  return Math.min(45, Number(kmh.toFixed(1)));
}

export function computeTargetProgressPct(
  distanceKm: number,
  targetDistanceKm: number
): number {
  if (targetDistanceKm <= 0 || distanceKm <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((distanceKm / targetDistanceKm) * 100)));
}

export type SplitPaceStatus = 'faster' | 'steady' | 'slower';

export function evaluateSplitStatus(
  splitSec: number,
  referencePaceSec: number
): SplitPaceStatus {
  if (splitSec <= 0 || referencePaceSec <= 0) return 'steady';
  const diff = splitSec - referencePaceSec;
  if (diff <= -5) return 'faster';
  if (diff >= 5) return 'slower';
  return 'steady';
}

export function formatSplitSeconds(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}'${String(s).padStart(2, '0')}"`;
}

export interface GpsSplitEntry {
  kmNumber: number;
  splitSec: number;
  label: string;
  cumulativeKm: number;
  status: SplitPaceStatus;
}
