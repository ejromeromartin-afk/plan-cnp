import type {
  BodyStatus,
  DayKey,
  Modality,
  WorkoutLog,
  WorkoutSource,
} from '../types/training';

export function getTodayISO(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDayKeyFromDate(dateStr: string): DayKey {
  const parts = dateStr.split('-').map(Number);
  const d = parts.length === 3 ? new Date(parts[0], parts[1] - 1, parts[2]) : new Date();
  const map: DayKey[] = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  return map[d.getDay()] ?? 'lunes';
}

export function formatShortDateES(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

/**
 * Formats seconds per km into athletic pace notation, e.g. 330 -> 5'30"/km
 */
export function formatPace(secPerKm: number): string {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return '—';
  const rounded = Math.round(secPerKm);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}'${String(secs).padStart(2, '0')}"/km`;
}

/**
 * Formats total seconds into MM:SS or H:MM:SS
 */
export function formatClock(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '00:00';
  const rounded = Math.floor(totalSeconds);
  const h = Math.floor(rounded / 3600);
  const m = Math.floor((rounded % 3600) / 60);
  const s = rounded % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Parses "MM:SS" or "H:MM:SS" or raw minutes string into total seconds.
 * Returns null when invalid or empty.
 */
export function parseDurationToSeconds(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const mins = Number(trimmed);
    return mins > 0 ? Math.round(mins * 60) : null;
  }
  const parts = trimmed.split(':').map((p) => p.trim());
  if (parts.some((p) => !/^\d+$/.test(p))) return null;
  const nums = parts.map(Number);
  if (nums.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return null;
    const total = m * 60 + s;
    return total > 0 ? total : null;
  }
  if (nums.length === 3) {
    const [h, m, s] = nums;
    if (m >= 60 || s >= 60) return null;
    const total = h * 3600 + m * 60 + s;
    return total > 0 ? total : null;
  }
  return null;
}

/**
 * Computes pace in seconds/km from distance (km) and duration (seconds).
 */
export function calculatePaceSecPerKm(distanceKm: number, durationSec: number): number {
  if (!Number.isFinite(distanceKm) || !Number.isFinite(durationSec) || distanceKm <= 0 || durationSec <= 0) {
    return 0;
  }
  return Math.round(durationSec / distanceKm);
}

/**
 * Haversine distance in kilometers between two GPS coordinates.
 */
export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Estimates kcal burned for the real-time Nutrition sync bridge.
 * Running: ~1.03 kcal * weightKg * distanceKm
 * Strength: ~5.5 kcal/min scaled to athlete weight
 * Recovery (pool/sauna): ~3.8 kcal/min
 */
export function estimateWorkoutKcal(params: {
  modality: Modality;
  weightKg: number;
  durationMin: number;
  distanceKm?: number;
  explicitKcal?: number;
}): number {
  if (params.explicitKcal && params.explicitKcal > 0) {
    return Math.min(5000, Math.round(params.explicitKcal));
  }
  const safeWeight = Math.max(45, Math.min(160, params.weightKg || 88.5));
  const safeDur = Math.max(1, params.durationMin || 30);

  if (params.modality === 'run' && params.distanceKm && params.distanceKm > 0) {
    return Math.min(5000, Math.round(params.distanceKm * safeWeight * 1.03));
  }
  if (params.modality === 'strength') {
    return Math.min(5000, Math.round(safeDur * 5.6 * (safeWeight / 85)));
  }
  return Math.min(5000, Math.round(safeDur * 3.8));
}

/**
 * Projects an estimated 1.000m time (in seconds) using Riegel's formula from a recent run,
 * or returns the direct time if distance is ~1 km.
 */
export function project1000mSeconds(distanceKm: number, durationSec: number): number | null {
  if (!Number.isFinite(distanceKm) || !Number.isFinite(durationSec) || distanceKm < 0.8 || durationSec <= 0) {
    return null;
  }
  if (distanceKm >= 0.95 && distanceKm <= 1.05) {
    return Math.round(durationSec / distanceKm);
  }
  // Riegel exponent 1.06 for aerobic-to-1000m conversion
  const projected = durationSec * Math.pow(1 / distanceKm, 1.06);
  return Math.max(150, Math.min(480, Math.round(projected)));
}

/**
 * Sanitizes and bounds a WorkoutLog payload strictly to match firebase-blueprint.json & firestore.rules.
 */
export function sanitizeWorkoutLogPayload(
  raw: Omit<WorkoutLog, 'id' | 'createdAt' | 'updatedAt'>
): Omit<WorkoutLog, 'id' | 'createdAt' | 'updatedAt'> {
  const clamp = (v: number, min: number, max: number) =>
    Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));

  const validDays: DayKey[] = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
  const validModalities: Modality[] = ['strength', 'run', 'recovery'];
  const validStatuses: BodyStatus[] = ['ok', 'caution', 'pain'];
  const validSources: WorkoutSource[] = ['guided', 'gps', 'apple_watch_import', 'manual', 'seed'];

  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : getTodayISO();

  return {
    userId: String(raw.userId || 'local').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || 'local',
    date: safeDate,
    dayKey: validDays.includes(raw.dayKey) ? raw.dayKey : getDayKeyFromDate(safeDate),
    modality: validModalities.includes(raw.modality) ? raw.modality : 'run',
    title: String(raw.title || 'Sesión Plan CNP').trim().slice(0, 120) || 'Sesión Plan CNP',
    location: String(raw.location || '').trim().slice(0, 120),
    durationMin: Math.round(clamp(raw.durationMin, 0, 600)),
    estimatedKcalBurn: Math.round(clamp(raw.estimatedKcalBurn, 0, 5000)),
    distanceKm: Number(clamp(raw.distanceKm, 0, 100).toFixed(2)),
    avgPaceSecPerKm: Math.round(clamp(raw.avgPaceSecPerKm, 0, 1800)),
    cadenceSpm: Math.round(clamp(raw.cadenceSpm, 0, 260)),
    avgHr: Math.round(clamp(raw.avgHr, 0, 230)),
    splits: (Array.isArray(raw.splits) ? raw.splits : [])
      .map((s) => String(s).trim().slice(0, 40))
      .filter(Boolean)
      .slice(0, 30),
    pullupsTotal: Math.round(clamp(raw.pullupsTotal, 0, 500)),
    totalSets: Math.round(clamp(raw.totalSets, 0, 200)),
    effortRpe: Math.round(clamp(raw.effortRpe || 7, 1, 10)),
    shoulderStatus: validStatuses.includes(raw.shoulderStatus) ? raw.shoulderStatus : 'ok',
    lumbarStatus: validStatuses.includes(raw.lumbarStatus) ? raw.lumbarStatus : 'ok',
    sensations: (Array.isArray(raw.sensations) ? raw.sensations : [])
      .map((s) => String(s).trim().slice(0, 40))
      .filter(Boolean)
      .slice(0, 10),
    notes: String(raw.notes || '').trim().slice(0, 600),
    source: validSources.includes(raw.source) ? raw.source : 'manual',
  };
}

/**
 * Generates clean text summary for clipboard export / tracking sheet.
 */
export function buildWorkoutSummaryText(log: WorkoutLog): string {
  const headerIcon = log.modality === 'run' ? 'CARRERA' : log.modality === 'strength' ? 'FUERZA' : 'RECUPERACION';
  const lines: string[] = [
    `[${headerIcon}] ${log.title} (${formatShortDateES(log.date)}) · ${log.durationMin} min · ~${log.estimatedKcalBurn} kcal`,
  ];

  if (log.modality === 'run') {
    const pace = formatPace(log.avgPaceSecPerKm);
    const metaParts = [`${log.distanceKm.toFixed(2)} km`, `Ritmo: ${pace}`];
    if (log.cadenceSpm > 0) metaParts.push(`Cadencia: ${log.cadenceSpm} ppm`);
    if (log.avgHr > 0) metaParts.push(`FC media: ${log.avgHr} lpm`);
    lines.push(`• ${metaParts.join(' · ')}`);
    if (log.splits.length > 0) {
      lines.push(`• Parciales: ${log.splits.join(' – ')}`);
    }
  } else if (log.modality === 'strength') {
    lines.push(`• Series completadas: ${log.totalSets} · Dominadas limpias: ${log.pullupsTotal}`);
  }

  lines.push(`• Esfuerzo: ${log.effortRpe}/10 · Hombro der.: ${log.shoulderStatus.toUpperCase()} · Lumbar: ${log.lumbarStatus.toUpperCase()}`);
  if (log.sensations.length > 0) {
    lines.push(`• Sensaciones: ${log.sensations.join(', ')}`);
  }
  if (log.notes) {
    lines.push(`• Notas: ${log.notes}`);
  }
  return lines.join('\n');
}
