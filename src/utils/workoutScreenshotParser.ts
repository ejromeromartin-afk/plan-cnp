import type { Modality, WorkoutLog } from '../types/training';
import {
  calculatePaceSecPerKm,
  estimateWorkoutKcal,
  getDayKeyFromDate,
  getTodayISO,
} from './trainingMath.ts';

export interface ParsedUniversalWorkout {
  modality: Modality;
  appSource: string;
  activityType: string;
  date: string;
  title: string;
  location: string;
  durationSec: number;
  distanceKm: number;
  avgPaceSecPerKm: number;
  cadenceSpm: number;
  avgHr: number;
  maxHr: number;
  activeKcal: number;
  elevationGainM: number;
  pullupsTotal: number;
  totalSets: number;
  exercisesSummary: string[];
  splits: string[];
  effortRpe?: number;
  summaryNote: string;
}

export interface SafeApiResponse<T = Record<string, unknown>> {
  ok: boolean;
  data: T | null;
  error: string | null;
}

const ALLOWED_VISION_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/gif',
]);

/**
 * Infers a clean Gemini-compatible image MIME type from file name and/or browser-reported MIME.
 * Handles empty MIME types (common on Android/iOS gallery pickers) and aliases like image/jpg.
 */
export function inferSafeImageMimeType(fileName?: string, rawMime?: string): string {
  const normalizedMime = String(rawMime || '')
    .trim()
    .toLowerCase()
    .split(';')[0];

  if (normalizedMime === 'image/jpg' || normalizedMime === 'image/pjpeg') {
    return 'image/jpeg';
  }
  if (ALLOWED_VISION_MIMES.has(normalizedMime)) {
    return normalizedMime;
  }

  const ext = String(fileName || '')
    .trim()
    .toLowerCase()
    .split('.')
    .pop();

  switch (ext) {
    case 'jpg':
    case 'jpeg':
    case 'jfif':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'heic':
      return 'image/heic';
    case 'heif':
      return 'image/heif';
    case 'gif':
      return 'image/gif';
    default:
      return 'image/jpeg';
  }
}

/**
 * Strips any `data:...;base64,` prefix and whitespace/newlines from a base64 payload.
 */
export function normalizeBase64ImagePayload(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const commaIdx = trimmed.indexOf(',');
  const payload =
    trimmed.startsWith('data:') && commaIdx >= 0 ? trimmed.slice(commaIdx + 1) : trimmed;
  return payload.replace(/\s+/g, '');
}

/**
 * Safely parses an HTTP response body text without ever throwing Safari's
 * `SyntaxError: The string did not match the expected pattern.` on HTML / empty / proxy errors.
 */
export function parseApiJsonSafely<T = Record<string, unknown>>(
  rawBodyText: string,
  httpStatus: number,
  fallbackError = 'No se pudo procesar la respuesta del servidor.'
): SafeApiResponse<T> {
  const trimmed = String(rawBodyText || '').trim();

  if (!trimmed) {
    if (httpStatus === 413) {
      return {
        ok: false,
        data: null,
        error: 'La imagen pesa demasiado. Prueba con otra captura o recórtala un poco.',
      };
    }
    if (httpStatus === 404) {
      return {
        ok: false,
        data: null,
        error: 'El servicio de lectura de capturas no respondió (404). Recarga la app e inténtalo de nuevo.',
      };
    }
    if (httpStatus >= 500) {
      return {
        ok: false,
        data: null,
        error: 'El servidor tardó demasiado o no estuvo disponible. Inténtalo de nuevo en unos segundos.',
      };
    }
    return { ok: false, data: null, error: fallbackError };
  }

  try {
    const parsed = JSON.parse(trimmed) as T & { error?: unknown };
    if (parsed && typeof parsed === 'object') {
      const serverErr =
        typeof (parsed as { error?: unknown }).error === 'string'
          ? String((parsed as { error?: unknown }).error).trim()
          : null;
      return {
        ok: httpStatus >= 200 && httpStatus < 300,
        data: parsed,
        error: serverErr,
      };
    }
  } catch {
    // Non-JSON payload (e.g. HTML 404/413/502/504 from proxy or Vercel)
  }

  if (httpStatus === 413 || /payload too large|entity too large/i.test(trimmed)) {
    return {
      ok: false,
      data: null,
      error: 'La captura es demasiado pesada para enviarla. Intenta subirla de nuevo o más recortada.',
    };
  }
  if (httpStatus === 404 || /<!doctype html|<html/i.test(trimmed)) {
    return {
      ok: false,
      data: null,
      error:
        httpStatus >= 500
          ? 'El servicio de análisis de capturas está temporalmente ocupado. Pulsa Reintentar en unos segundos.'
          : 'No se pudo conectar con el servicio de lectura de capturas. Recarga la página e inténtalo de nuevo.',
    };
  }

  return {
    ok: false,
    data: null,
    error: fallbackError,
  };
}

/**
 * Extracts a JSON object from Gemini text output even if wrapped in ```json fences or stray text.
 */
export function extractJsonFromModelText(rawText: string): Record<string, unknown> {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    throw new Error('EMPTY_MODEL_JSON');
  }

  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const tryParse = (candidate: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      try {
        const cleaned = candidate.replace(/,\s*([}\]])/g, '$1');
        const parsed = JSON.parse(cleaned) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
    return null;
  };

  const direct = tryParse(unfenced);
  if (direct) return direct;

  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = tryParse(unfenced.slice(firstBrace, lastBrace + 1));
    if (sliced) return sliced;
  }

  throw new Error('INVALID_MODEL_JSON');
}

function toFiniteNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(',', '.').replace(/[^0-9.-]/g, '');
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function normalizeModality(rawModality: unknown, activityType: string, distanceKm: number, totalSets: number, pullupsTotal: number): Modality {
  const m = String(rawModality || '').trim().toLowerCase();
  if (m === 'run' || m === 'carrera' || m === 'running') return 'run';
  if (m === 'strength' || m === 'fuerza' || m === 'gym' || m === 'gimnasio') return 'strength';
  if (m === 'recovery' || m === 'recuperacion' || m === 'recuperación' || m === 'piscina' || m === 'natacion' || m === 'movilidad') {
    return 'recovery';
  }

  const act = activityType.toLowerCase();
  if (/fuerza|pesa|gym|gimnasio|calistenia|dominada|hiit|crossfit|funcional|core|halterofilia|hevy|strong/i.test(act)) {
    return 'strength';
  }
  if (/nataci|piscina|swim|sauna|estiramiento|yoga|pilates|movilidad|recupera|caminat|paseo|walk|bici|ciclismo|eliptica|remo/i.test(act)) {
    return /bici|ciclismo|running|carrera|trail|trote|sprint|series/i.test(act) ? 'run' : 'recovery';
  }
  if (totalSets > 0 || pullupsTotal > 0) return 'strength';
  if (distanceKm > 0.2) return 'run';
  return 'strength';
}

function normalizeIsoDate(rawDate: unknown, fallbackDateIso: string): string {
  const s = String(rawDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    if (y >= 2020 && y <= 2035 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return s;
    }
  }
  return fallbackDateIso;
}

/**
 * Sanitizes and normalizes raw Gemini output for ANY workout screenshot into a reliable struct.
 */
export function sanitizeParsedWorkout(
  raw: Record<string, unknown>,
  fallbackDateIso: string = getTodayISO()
): ParsedUniversalWorkout {
  const appSource = String(raw.appSource || raw.sourceApp || '').trim().slice(0, 60);
  const activityType = String(raw.activityType || raw.sport || '').trim().slice(0, 60);
  const distanceKm = Math.max(0, Math.min(100, Number(toFiniteNumber(raw.distanceKm, 0).toFixed(2))));
  const durationSecRaw = Math.round(Math.max(0, Math.min(36000, toFiniteNumber(raw.durationSec, 0))));
  const durationMinFallback = Math.round(Math.max(0, Math.min(600, toFiniteNumber(raw.durationMin, 0))));
  const durationSec = durationSecRaw > 0 ? durationSecRaw : durationMinFallback * 60;

  let avgPaceSecPerKm = Math.round(Math.max(0, Math.min(1800, toFiniteNumber(raw.avgPaceSecPerKm, 0))));
  if (avgPaceSecPerKm === 0 && distanceKm > 0.1 && durationSec > 0) {
    avgPaceSecPerKm = Math.min(1800, calculatePaceSecPerKm(distanceKm, durationSec));
  }

  const cadenceSpm = Math.round(Math.max(0, Math.min(260, toFiniteNumber(raw.cadenceSpm, 0))));
  const avgHr = Math.round(Math.max(0, Math.min(230, toFiniteNumber(raw.avgHr, 0))));
  const maxHr = Math.round(Math.max(0, Math.min(235, toFiniteNumber(raw.maxHr, 0))));
  const activeKcal = Math.round(Math.max(0, Math.min(5000, toFiniteNumber(raw.activeKcal, 0))));
  const elevationGainM = Math.round(Math.max(0, Math.min(5000, toFiniteNumber(raw.elevationGainM, 0))));
  const pullupsTotal = Math.round(Math.max(0, Math.min(500, toFiniteNumber(raw.pullupsTotal, 0))));
  const totalSets = Math.round(Math.max(0, Math.min(200, toFiniteNumber(raw.totalSets, 0))));

  const modality = normalizeModality(raw.modality, activityType, distanceKm, totalSets, pullupsTotal);

  const exercisesSummary = (Array.isArray(raw.exercisesSummary) ? raw.exercisesSummary : [])
    .map((item) => String(item || '').trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 12);

  const splits = (Array.isArray(raw.splits) ? raw.splits : [])
    .map((item) => String(item || '').trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, 30);

  const rawTitle = String(raw.title || '').trim().slice(0, 120);
  const fallbackTitle =
    activityType ||
    (modality === 'run'
      ? distanceKm > 0
        ? `Carrera ${distanceKm.toFixed(2)} km`
        : 'Sesión de carrera'
      : modality === 'strength'
        ? 'Sesión de fuerza'
        : 'Sesión de recuperación');

  const title = rawTitle || (appSource ? `${fallbackTitle} · ${appSource}` : fallbackTitle);
  const location = String(raw.location || '').trim().slice(0, 120);
  const rawRpe = toFiniteNumber(raw.effortRpe ?? raw.rpe, 0);
  const effortRpe = rawRpe >= 1 && rawRpe <= 10 ? Math.round(rawRpe) : undefined;
  const summaryNote = String(raw.summaryNote || raw.notes || '').trim().slice(0, 350);
  const date = normalizeIsoDate(raw.date, fallbackDateIso);

  return {
    modality,
    appSource,
    activityType,
    date,
    title,
    location,
    durationSec,
    distanceKm,
    avgPaceSecPerKm,
    cadenceSpm,
    avgHr,
    maxHr,
    activeKcal,
    elevationGainM,
    pullupsTotal,
    totalSets,
    exercisesSummary,
    splits,
    effortRpe,
    summaryNote,
  };
}

/**
 * Converts a ParsedUniversalWorkout into a Firestore/Store-ready WorkoutLog payload.
 * Uses `source: 'apple_watch_import'` to preserve full compatibility with existing Firestore rules.
 */
export function buildWorkoutLogFromParsed(
  parsed: ParsedUniversalWorkout,
  options: {
    currentWeightKg: number;
    fallbackDateIso?: string;
    fallbackLocation?: string;
    extraNote?: string;
  }
): Omit<WorkoutLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'> {
  const safeDate = normalizeIsoDate(parsed.date, options.fallbackDateIso || getTodayISO());
  const durationMin = Math.max(1, Math.round((parsed.durationSec || 0) / 60) || (parsed.modality === 'strength' ? 45 : 30));

  const estimatedKcalBurn = estimateWorkoutKcal({
    modality: parsed.modality,
    weightKg: options.currentWeightKg,
    durationMin,
    distanceKm: parsed.distanceKm,
    explicitKcal: parsed.activeKcal > 0 ? parsed.activeKcal : undefined,
  });

  const noteSegments: string[] = [];
  if (parsed.appSource) {
    noteSegments.push(`App: ${parsed.appSource}`);
  }
  if (parsed.activityType && !parsed.title.toLowerCase().includes(parsed.activityType.toLowerCase())) {
    noteSegments.push(parsed.activityType);
  }
  if (parsed.elevationGainM > 0) {
    noteSegments.push(`Desnivel +${parsed.elevationGainM} m`);
  }
  if (parsed.maxHr > 0) {
    noteSegments.push(`FC máx: ${parsed.maxHr} lpm`);
  }
  if (parsed.exercisesSummary.length > 0) {
    noteSegments.push(`Ejercicios: ${parsed.exercisesSummary.join('; ')}`);
  }
  if (parsed.summaryNote) {
    noteSegments.push(parsed.summaryNote);
  }
  if (options.extraNote && options.extraNote.trim()) {
    noteSegments.push(options.extraNote.trim());
  }

  const sensations: string[] = [];
  if (parsed.appSource) {
    sensations.push(`Captura ${parsed.appSource}`.slice(0, 40));
  } else {
    sensations.push('Captura importada');
  }
  if (parsed.activityType && parsed.activityType.length <= 36) {
    sensations.push(parsed.activityType);
  }

  const fallbackLoc =
    options.fallbackLocation ||
    (parsed.modality === 'run'
      ? 'Exterior'
      : parsed.modality === 'strength'
        ? 'Gimnasio'
        : 'Piscina / Recuperación');

  return {
    date: safeDate,
    dayKey: getDayKeyFromDate(safeDate),
    modality: parsed.modality,
    title: parsed.title.slice(0, 120),
    location: (parsed.location || parsed.appSource || fallbackLoc).slice(0, 120),
    durationMin,
    estimatedKcalBurn,
    distanceKm: parsed.distanceKm,
    avgPaceSecPerKm: parsed.modality === 'run' ? parsed.avgPaceSecPerKm : 0,
    cadenceSpm: parsed.cadenceSpm,
    avgHr: parsed.avgHr,
    splits: parsed.splits,
    pullupsTotal: parsed.pullupsTotal,
    totalSets: parsed.totalSets,
    effortRpe: parsed.effortRpe ?? 7,
    shoulderStatus: 'ok',
    lumbarStatus: 'ok',
    sensations: sensations.slice(0, 10),
    notes: noteSegments.join(' · ').slice(0, 600),
    source: 'apple_watch_import',
  };
}
