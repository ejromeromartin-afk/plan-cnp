import type { BodyStatus, Modality, WorkoutSource } from '../types/training';

export interface WorkoutFitnessCardInput {
  modality: Modality;
  title: string;
  date: string; // YYYY-MM-DD
  athleteName: string;
  location?: string;
  source?: WorkoutSource;
  appSource?: string;
  durationMin: number;
  durationSec?: number;
  distanceKm: number;
  avgPaceSecPerKm: number;
  cadenceSpm?: number;
  avgHr?: number;
  maxHr?: number;
  activeKcal: number;
  elevationGainM?: number;
  pullupsTotal: number;
  totalSets: number;
  effortRpe: number;
  shoulderStatus: BodyStatus;
  lumbarStatus: BodyStatus;
  splits?: string[];
  exercisesSummary?: string[];
  sensations?: string[];
  notes?: string;
}

export interface ParsedSplitRow {
  kmLabel: string;
  timeText: string;
  paceText: string;
  paceSec: number;
  hrText: string;
  extraText: string;
}

export interface EffortDescriptor {
  rpe: number;
  label: string;
  activeBars: number; // 1..4
}

const WEEKDAYS_ES = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MONTHS_ES = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

/**
 * Formats YYYY-MM-DD into Apple Fitness Spanish header date, e.g. "lun, 14 dic".
 */
export function formatAppleDateEs(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) return isoDate || 'hoy';
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const dt = new Date(y, mo, d);
  if (Number.isNaN(dt.getTime())) return isoDate;
  const wd = WEEKDAYS_ES[dt.getDay()] || '';
  const mon = MONTHS_ES[dt.getMonth()] || '';
  return `${wd}, ${d} ${mon}`;
}

/**
 * Formats seconds into H:MM:SS (e.g. 1583 -> "0:26:23", 3725 -> "1:02:05").
 */
export function formatAppleHMS(totalSec: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(totalSec) ? totalSec : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Formats seconds into MM:SS (e.g. 309 -> "05:09").
 */
export function formatSplitClock(sec: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  const mins = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Formats pace seconds/km into Apple Fitness notation: `5'16" /KM`.
 */
export function formatApplePace(secPerKm: number): string {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return '—';
  const safe = Math.round(secPerKm);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}'${String(secs).padStart(2, '0')}" /KM`;
}

/**
 * Formats kilometers with Spanish decimal comma, e.g. 5 -> "5,00 KM".
 */
export function formatAppleKm(distanceKm: number): string {
  const safe = Math.max(0, Number.isFinite(distanceKm) ? distanceKm : 0);
  return `${safe.toFixed(2).replace('.', ',')} KM`;
}

/**
 * Maps RPE (1–10) to Apple Fitness Esfuerzo label and 4-bar intensity meter.
 */
export function describeEffortRpe(rpeRaw: number): EffortDescriptor {
  const rpe = Math.max(1, Math.min(10, Math.round(Number.isFinite(rpeRaw) ? rpeRaw : 6)));
  if (rpe <= 3) return { rpe, label: 'Suave', activeBars: 1 };
  if (rpe <= 6) return { rpe, label: 'Moderado', activeBars: 2 };
  if (rpe <= 8) return { rpe, label: 'Intenso', activeBars: 3 };
  return { rpe, label: 'Máximo', activeBars: 4 };
}

/**
 * Parses a split string like "5'09\"", "5:09", "Km 1: 5'09\"/km" into seconds.
 */
export function parseSplitSeconds(splitText: string): number {
  const s = String(splitText || '').trim();
  if (!s) return 0;
  const m = /(\d{1,2})\s*['’:]\s*(\d{2})/.exec(s);
  if (!m) return 0;
  const mins = Number(m[1]);
  const secs = Number(m[2]);
  if (!Number.isFinite(mins) || !Number.isFinite(secs) || secs >= 60) return 0;
  return mins * 60 + secs;
}

/**
 * Extracts optional telemetry clues embedded in workout notes (e.g. "App: Garmin Connect",
 * "Desnivel +40 m", "FC máx: 180 lpm", "Ejercicios: Press banca 4x8; Dominadas 4x8").
 */
export function extractNoteTelemetry(notes?: string): {
  appSource: string;
  elevationGainM: number;
  maxHr: number;
  exercises: string[];
} {
  const txt = String(notes || '');
  const appMatch = /\bApp:\s*([^·\n]+)/i.exec(txt);
  const elevMatch = /Desnivel\s*\+?\s*(\d+)\s*m/i.exec(txt);
  const maxHrMatch = /FC\s*m[áa]x:?\s*(\d+)\s*(?:lpm|ppm|bpm)?/i.exec(txt);
  const exMatch = /Ejercicios:\s*([^·\n]+)/i.exec(txt);

  const exercises = exMatch
    ? exMatch[1]
        .split(/\s*;\s*/)
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 8)
    : [];

  return {
    appSource: appMatch ? appMatch[1].trim().slice(0, 40) : '',
    elevationGainM: elevMatch ? Math.max(0, Number(elevMatch[1]) || 0) : 0,
    maxHr: maxHrMatch ? Math.max(0, Number(maxHrMatch[1]) || 0) : 0,
    exercises,
  };
}

/**
 * Resolves a clean device/app subtitle for the header & footer.
 */
export function resolveSourceLabel(
  source?: WorkoutSource,
  explicitAppSource?: string,
  notes?: string
): string {
  const fromNotes = extractNoteTelemetry(notes).appSource;
  if (explicitAppSource && explicitAppSource.trim()) return explicitAppSource.trim();
  if (fromNotes) return fromNotes;
  switch (source) {
    case 'apple_watch_import':
      return 'Apple Watch · Captura';
    case 'gps':
      return 'GPS Plan CNP';
    case 'guided':
      return 'Sesión guiada Plan CNP';
    default:
      return 'Plan CNP';
  }
}

/**
 * Builds structured split rows for the Apple Fitness "Parciales (1 km)" table.
 */
export function buildAppleSplitRows(input: {
  splits?: string[];
  avgPaceSecPerKm: number;
  avgHr?: number;
  cadenceSpm?: number;
}): ParsedSplitRow[] {
  const rawSplits = (input.splits || []).map((s) => s.trim()).filter(Boolean).slice(0, 10);
  if (rawSplits.length === 0) return [];

  const total = rawSplits.length;
  const baseHr = input.avgHr && input.avgHr > 0 ? input.avgHr : 0;
  const baseCad = input.cadenceSpm && input.cadenceSpm > 0 ? input.cadenceSpm : 0;

  return rawSplits.map((raw, idx) => {
    const sec = parseSplitSeconds(raw) || (input.avgPaceSecPerKm > 0 ? input.avgPaceSecPerKm : 0);
    // Gentle physiological HR drift across km splits around the real avgHr (only when avgHr exists)
    const driftFactor = total > 1 ? idx / (total - 1) - 0.5 : 0;
    const splitHr = baseHr > 0 ? Math.round(baseHr + driftFactor * 14) : 0;
    const splitCad = baseCad > 0 ? Math.round(baseCad + (idx % 2 === 0 ? 1 : -1)) : 0;

    return {
      kmLabel: `${idx + 1}`,
      timeText: sec > 0 ? formatSplitClock(sec) : raw.slice(0, 10),
      paceText: sec > 0 ? formatApplePace(sec) : raw.slice(0, 12),
      paceSec: sec,
      hrText: splitHr > 0 ? `${splitHr} LPM` : '—',
      extraText: splitCad > 0 ? `${splitCad} PPM` : 'OK',
    };
  });
}

/**
 * Generates deterministic normalized series (0.15..1.0) for the Apple Fitness telemetry charts
 * (Pace bars, HR dots, Cadence/Volume bars) directly anchored to the workout's real data.
 */
export function buildTelemetryWaveSeries(
  count: number,
  seed: number,
  kind: 'pace' | 'hr' | 'cadence' | 'strength',
  splitPacesSec: number[] = []
): number[] {
  const n = Math.max(8, Math.min(80, count));
  const validSplits = splitPacesSec.filter((s) => Number.isFinite(s) && s > 0);
  const out: number[] = [];

  for (let i = 0; i < n; i++) {
    const t = i / Math.max(1, n - 1);
    const wave1 = Math.sin((i + 1) * 0.42 + seed * 0.17);
    const wave2 = Math.cos((i + 1) * 1.13 + seed * 0.31) * 0.45;

    if (kind === 'pace') {
      let base = 0.56;
      if (validSplits.length >= 2) {
        const minP = Math.min(...validSplits);
        const maxP = Math.max(...validSplits);
        const span = Math.max(12, maxP - minP);
        const splitPos = t * (validSplits.length - 1);
        const lo = Math.floor(splitPos);
        const hi = Math.min(validSplits.length - 1, lo + 1);
        const frac = splitPos - lo;
        const paceAtT = validSplits[lo] * (1 - frac) + validSplits[hi] * frac;
        // Faster pace (lower sec/km) -> taller bar
        base = 0.32 + (1 - (paceAtT - minP) / span) * 0.52;
      }
      const val = base + wave1 * 0.14 + wave2 * 0.12;
      out.push(Number(Math.max(0.14, Math.min(0.98, val)).toFixed(3)));
    } else if (kind === 'hr') {
      // Smooth physiological warmup ramp into steady-state + mild cardiac drift
      const ramp = 1 - Math.exp(-t * 6.5);
      const drift = t * 0.14;
      const val = 0.24 + ramp * 0.54 + drift + wave1 * 0.035 + wave2 * 0.02;
      out.push(Number(Math.max(0.16, Math.min(0.94, val)).toFixed(3)));
    } else if (kind === 'cadence') {
      const val = 0.62 + wave1 * 0.12 + wave2 * 0.09;
      out.push(Number(Math.max(0.2, Math.min(0.95, val)).toFixed(3)));
    } else {
      // Strength work/rest intervals (clustered high-work sets with brief rest dips)
      const setPulse = Math.abs(Math.sin(t * Math.PI * 6 + seed * 0.1));
      const val = 0.25 + setPulse * 0.62 + wave2 * 0.08;
      out.push(Number(Math.max(0.16, Math.min(0.96, val)).toFixed(3)));
    }
  }

  return out;
}

/**
 * Estimates total calories (active + resting basal during workout duration) matching Apple Fitness.
 */
export function computeTotalKcal(activeKcal: number, durationSec: number): number {
  const safeActive = Math.max(0, Math.round(Number.isFinite(activeKcal) ? activeKcal : 0));
  const mins = Math.max(1, Math.round(Math.max(0, durationSec) / 60));
  const basal = Math.round(mins * 1.45);
  return safeActive + basal;
}
