import type { ScheduleBlock, ScheduleCategory } from '../types/schedule';
import type { DayKey } from '../types/training';
import {
  addMinutesToHHMM,
  DEFAULT_CATEGORY_DURATION_MIN,
  normalizeTimeHHMM,
  ORDERED_DAY_KEYS,
  sortScheduleBlocks,
  timeToMinutes,
} from './scheduleUtils.ts';

export type StrictScheduleCategoryEs =
  | 'Estudio'
  | 'Entreno'
  | 'Trayecto'
  | 'Comida'
  | 'Descanso';

export interface StrictColumnScheduleBlock {
  inicio: string;
  fin: string;
  titulo: string;
  categoria: StrictScheduleCategoryEs;
}

export type StrictWeeklyColumnSchedule = Record<DayKey, StrictColumnScheduleBlock[]>;

export interface NormalizedColumnScheduleResult {
  schedule: StrictWeeklyColumnSchedule;
  days: Record<DayKey, ScheduleBlock[]>;
  totalBlocks: number;
  activeDays: DayKey[];
  dailyTopics: Partial<Record<DayKey, number>>;
}

const VALID_STRICT_CATEGORIES: StrictScheduleCategoryEs[] = [
  'Estudio',
  'Entreno',
  'Trayecto',
  'Comida',
  'Descanso',
];

function stripAccents(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function normalizeFallbackCategory(raw?: string): StrictScheduleCategoryEs | null {
  if (!raw) return null;
  const norm = stripAccents(String(raw).trim());
  if (norm === 'estudio') return 'Estudio';
  if (norm === 'entreno' || norm === 'entrenamiento') return 'Entreno';
  if (norm === 'trayecto' || norm === 'desplazamiento') return 'Trayecto';
  if (norm === 'comida' || norm === 'nutricion') return 'Comida';
  if (norm === 'descanso' || norm === 'ducha' || norm === 'ocio') return 'Descanso';
  return null;
}

/**
 * Deterministic cell-title-only category classifier.
 * Never depends on adjacent cells or cross-day context.
 * Priority checks Trayecto / arrow before Estudio so "Trayecto Casa → Biblioteca"
 * is always classified as Trayecto.
 */
export function classifyScheduleBlockCategory(
  titulo: string,
  fallbackCategory?: string
): StrictScheduleCategoryEs {
  const raw = String(titulo || '').trim();
  const norm = stripAccents(raw);

  // 1. Trayecto (must be checked before Estudio/Entreno so destinations like "→ Biblioteca" or "→ Turia" stay Trayecto)
  if (/\btrayecto\b/.test(norm) || raw.includes('→') || raw.includes('->') || raw.includes('➔')) {
    return 'Trayecto';
  }

  // 2. Entreno
  if (/\b(correr|turia|gym|gimnasio|pistas?|sauna|piscina)\b/.test(norm)) {
    return 'Entreno';
  }

  // 3. Comida
  if (/\b(desayuno|comida|merienda|cena|cafe)\b/.test(norm)) {
    return 'Comida';
  }

  // 4. Descanso
  if (/\b(descanso|ducha|pausa|tiempo\s+libre|ocio|desconexion)\b/.test(norm)) {
    return 'Descanso';
  }

  // 5. Estudio
  if (
    /\b(biblioteca|tema|temas|test|tests|simulacro|simulacros|corregir|psico|psicos|repaso|revision|organizacion)\b/.test(
      norm
    )
  ) {
    return 'Estudio';
  }

  return normalizeFallbackCategory(fallbackCategory) ?? 'Estudio';
}

export function strictCategoryToScheduleCategory(
  categoria: StrictScheduleCategoryEs
): ScheduleCategory {
  switch (categoria) {
    case 'Entreno':
      return 'entreno';
    case 'Trayecto':
      return 'trayecto';
    case 'Comida':
      return 'comida';
    case 'Descanso':
      return 'descanso';
    case 'Estudio':
    default:
      return 'estudio';
  }
}

export function cleanCellTitle(rawTitle: string): string {
  return String(rawTitle || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s*->\s*/g, ' → ')
    .replace(/\s*→\s*/g, ' → ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}

function resolveDayKeyFromRaw(rawKey: string): DayKey | null {
  const norm = stripAccents(rawKey).trim();
  if (norm === 'lunes' || norm === 'lun' || norm === 'l') return 'lunes';
  if (norm === 'martes' || norm === 'mar' || norm === 'm') return 'martes';
  if (norm === 'miercoles' || norm === 'mie' || norm === 'x') return 'miercoles';
  if (norm === 'jueves' || norm === 'jue' || norm === 'j') return 'jueves';
  if (norm === 'viernes' || norm === 'vie' || norm === 'v') return 'viernes';
  if (norm === 'sabado' || norm === 'sab' || norm === 's') return 'sabado';
  if (norm === 'domingo' || norm === 'dom' || norm === 'd') return 'domingo';
  return null;
}

function extractTopicNumberFromTitle(title: string): number | null {
  const m = title.match(/\b(?:tema|t)\s*\.?\s*(\d{1,2})\b/i);
  if (!m) return null;
  const num = parseInt(m[1], 10);
  if (!Number.isFinite(num) || num < 1 || num > 45) return null;
  return num;
}

interface RawBlockLike {
  inicio?: unknown;
  fin?: unknown;
  start?: unknown;
  end?: unknown;
  titulo?: unknown;
  title?: unknown;
  categoria?: unknown;
  category?: unknown;
}

/**
 * Normalizes Gemini's strict 7-column JSON response into:
 * 1) StrictWeeklyColumnSchedule ({ lunes..domingo } with { inicio, fin, titulo, categoria })
 * 2) Complete 7-day ScheduleBlock map sorted strictly by start time (replacing all 7 days cleanly)
 * 3) Detected daily study topics (Tema 1..45)
 */
export function normalizeParsedColumnSchedule(raw: unknown): NormalizedColumnScheduleResult {
  const emptyStrict: StrictWeeklyColumnSchedule = {
    lunes: [],
    martes: [],
    miercoles: [],
    jueves: [],
    viernes: [],
    sabado: [],
    domingo: [],
  };

  const emptyDays: Record<DayKey, ScheduleBlock[]> = {
    lunes: [],
    martes: [],
    miercoles: [],
    jueves: [],
    viernes: [],
    sabado: [],
    domingo: [],
  };

  if (!raw || typeof raw !== 'object') {
    return {
      schedule: emptyStrict,
      days: emptyDays,
      totalBlocks: 0,
      activeDays: [],
      dailyTopics: {},
    };
  }

  const obj = raw as Record<string, unknown>;
  const dayRawMap: Partial<Record<DayKey, unknown[]>> = {};

  for (const [k, v] of Object.entries(obj)) {
    const dk = resolveDayKeyFromRaw(k);
    if (dk && Array.isArray(v)) {
      dayRawMap[dk] = v;
    }
  }

  const stamp = Date.now().toString(36);
  const dailyTopics: Partial<Record<DayKey, number>> = {};
  const activeDays: DayKey[] = [];
  let totalBlocks = 0;

  for (const dk of ORDERED_DAY_KEYS) {
    const rawList = Array.isArray(dayRawMap[dk]) ? dayRawMap[dk]! : [];
    const seenKeys = new Set<string>();
    const dayBlocks: ScheduleBlock[] = [];
    const strictBlocks: StrictColumnScheduleBlock[] = [];

    for (let i = 0; i < rawList.length && strictBlocks.length < 24; i += 1) {
      const item = rawList[i] as RawBlockLike | null;
      if (!item || typeof item !== 'object') continue;

      const titulo = cleanCellTitle(String(item.titulo ?? item.title ?? ''));
      if (titulo.length < 2) continue;

      const rawStart = String(item.inicio ?? item.start ?? '').trim();
      const rawEnd = String(item.fin ?? item.end ?? '').trim();
      const inicio = normalizeTimeHHMM(rawStart, '');
      if (!inicio) continue;

      const rawCat = String(item.categoria ?? item.category ?? '').trim();
      const categoria = classifyScheduleBlockCategory(
        titulo,
        VALID_STRICT_CATEGORIES.includes(rawCat as StrictScheduleCategoryEs) ? rawCat : undefined
      );
      const internalCat = strictCategoryToScheduleCategory(categoria);

      const defaultDur = DEFAULT_CATEGORY_DURATION_MIN[internalCat] || 60;
      let fin = normalizeTimeHHMM(rawEnd, '');
      if (!fin || timeToMinutes(fin) <= timeToMinutes(inicio)) {
        fin = addMinutesToHHMM(inicio, defaultDur);
      }

      const dedupeKey = `${inicio}|${fin}|${stripAccents(titulo)}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      strictBlocks.push({ inicio, fin, titulo, categoria });
      dayBlocks.push({
        id: `pdf_${dk}_${strictBlocks.length}_${stamp}`,
        start: inicio,
        end: fin,
        title: titulo,
        category: internalCat,
        note: '',
        done: false,
        status: 'pending',
      });

      if (dailyTopics[dk] === undefined) {
        const topicNum = extractTopicNumberFromTitle(titulo);
        if (topicNum !== null) {
          dailyTopics[dk] = topicNum;
        }
      }
    }

    const sortedStrict = [...strictBlocks].sort((a, b) => {
      const diff = timeToMinutes(a.inicio) - timeToMinutes(b.inicio);
      if (diff !== 0) return diff;
      return timeToMinutes(a.fin) - timeToMinutes(b.fin);
    });
    const sortedBlocks = sortScheduleBlocks(dayBlocks);

    emptyStrict[dk] = sortedStrict;
    emptyDays[dk] = sortedBlocks;

    if (sortedBlocks.length > 0) {
      activeDays.push(dk);
      totalBlocks += sortedBlocks.length;
    }
  }

  return {
    schedule: emptyStrict,
    days: emptyDays,
    totalBlocks,
    activeDays,
    dailyTopics,
  };
}
