import { WEEKLY_MENU } from '../data/nutritionData';
import type { MealKey, NutritionDayId, NutritionDayPlan } from '../types/nutrition';
import type { ScheduleBlock, ScheduleCategory } from '../types/schedule';
import type {
  DayKey,
  RunDayId,
  RunWorkoutPlan,
  StrengthDayId,
  StrengthWorkoutPlan,
} from '../types/training';
import {
  sanitizeParsedTrainingPdf,
  type ParsedTrainingPdfResult,
  type ParsedTrainingPdfSessionRun,
  type ParsedTrainingPdfSessionStrength,
} from './planUtils';
import {
  addMinutesToHHMM,
  DAY_LABELS_ES,
  DEFAULT_CATEGORY_DURATION_MIN,
  normalizeTimeHHMM,
  ORDERED_DAY_KEYS,
  sanitizeScheduleBlock,
  sortScheduleBlocks,
} from './scheduleUtils';
import { extractTopicNumbersFromText } from './todayStudyPlan';

function stripAccents(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function cleanLines(text: string): string[] {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

const DAY_PATTERNS: Array<{ dayKey: DayKey; nutId: NutritionDayId; re: RegExp }> = [
  { dayKey: 'lunes', nutId: 'lun', re: /\b(?:lunes|lun\.?)\b/i },
  { dayKey: 'martes', nutId: 'mar', re: /\b(?:martes|mar\.?)\b/i },
  { dayKey: 'miercoles', nutId: 'mie', re: /\b(?:miercoles|mi[eé]rcoles|mie\.?|mi[eé]\.?)\b/i },
  { dayKey: 'jueves', nutId: 'jue', re: /\b(?:jueves|jue\.?)\b/i },
  { dayKey: 'viernes', nutId: 'vie', re: /\b(?:viernes|vie\.?)\b/i },
  { dayKey: 'sabado', nutId: 'sab', re: /\b(?:sabado|s[aá]bado|sab\.?|s[aá]b\.?)\b/i },
  { dayKey: 'domingo', nutId: 'dom', re: /\b(?:domingo|dom\.?)\b/i },
];

/**
 * Recognizes day headings including optional calendar dates like:
 * "LUNES", "Lunes 7", "Martes 8 de diciembre:", "Miércoles (09/12) - Tema 14"
 */
function detectDayHeading(line: string): { dayKey: DayKey; nutId: NutritionDayId; rest: string } | null {
  const norm = stripAccents(line);
  const m = norm.match(
    /^(?:[-•*·\d.)\s]*)(?:dia\s+)?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b(?:\s*,?\s*(?:\(\s*)?\d{1,2}(?:[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?|\s+de\s+[a-z]+)?(?:\s*\))?)?(?:\s*[:\-–—|·.]\s*|\s+)?(.*)$/i
  );
  if (!m) return null;
  const matched = DAY_PATTERNS.find((d) => d.dayKey === m[1].toLowerCase());
  if (!matched) return null;

  // Guard against false positives inside a normal sentence ("Estudiar el lunes por la tarde")
  const prefixBeforeDay = norm.slice(0, norm.indexOf(matched.dayKey)).trim();
  if (prefixBeforeDay && !/^(?:[-•*·\d.)\s]*)(?:dia)?$/.test(prefixBeforeDay)) {
    return null;
  }

  const origMatch = line.match(
    /^(?:[-•*·\d.)\s]*)(?:d[ií]a\s+)?(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\b(?:\s*,?\s*(?:\(\s*)?\d{1,2}(?:[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?|\s+de\s+[a-záéíóúñ]+)?(?:\s*\))?)?(?:\s*[:\-–—|·.]\s*|\s+)?(.*)$/i
  );
  return {
    dayKey: matched.dayKey,
    nutId: matched.nutId,
    rest: (origMatch?.[1] || '').trim(),
  };
}

function normalizeFlexibleHour(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/\s*h\.?$/i, '').replace('.', ':');
  if (/^\d{1,2}$/.test(cleaned)) {
    return normalizeTimeHHMM(`${cleaned}:00`, fallback);
  }
  return normalizeTimeHHMM(cleaned, fallback);
}

function inferScheduleCategory(titleAndNote: string): ScheduleCategory {
  const s = stripAccents(titleAndNote);
  if (/(desayun|comid|almuerz|meriend|cen|nutrici|batid|suplement|creatin)/.test(s)) {
    return 'comida';
  }
  if (/(duch|vestuar|aseo|higiene)/.test(s)) {
    return 'ducha';
  }
  if (/(trayect|desplaz|camino|ida|vuelta|coche|bus|metro|transporte)/.test(s)) {
    return 'trayecto';
  }
  if (
    /(entren|fuerz|gym|gimnas|correr|carrer|turia|series|dominad|piscin|sauna|nataci|pista|fisic|rodaje)/.test(
      s
    )
  ) {
    return 'entreno';
  }
  if (
    /(estudi|tema\b|t[.\-]?\d{1,2}\b|test|simulacr|repas|esquem|apunt|ley\b|derech|edupol|oposici|psicotecn|bibliotec)/.test(
      s
    )
  ) {
    return 'estudio';
  }
  return 'descanso';
}

export function extractTopicsInOrder(line: string): number[] {
  const ordered: number[] = [];
  const pushUnique = (n: number) => {
    if (n >= 1 && n <= 45 && !ordered.includes(n)) ordered.push(n);
  };
  const tokenRe =
    /\b(?:temas?\s*(?:n[º°.]?\s*)?(\d{1,2})|T[.\-]?(\d{1,2}))\b(?!\s*(?:preg(?:untas?)?\.?\b|min(?:utos?)?\.?\b|horas?\b|seg(?:undos?)?\b|km\b|kcal\b|reps?\b))/gi;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(line)) !== null) {
    const raw = m[1] || m[2];
    if (raw) pushUnique(parseInt(raw, 10));
  }
  for (const n of extractTopicNumbersFromText(line)) {
    pushUnique(n);
  }
  return ordered;
}

/**
 * Scans any weekly schedule (from PDF, Gemini dictation, or manual edits) and derives
 * each day's primary BOE topic + full topic list from its study blocks.
 */
export function extractDailyTopicsFromSchedule(days: Record<DayKey, ScheduleBlock[]>): {
  dailyTopics: Partial<Record<DayKey, number>>;
  allTopicsByDay: Partial<Record<DayKey, number[]>>;
} {
  const dailyTopics: Partial<Record<DayKey, number>> = {};
  const allTopicsByDay: Partial<Record<DayKey, number[]>> = {};

  for (const dk of ORDERED_DAY_KEYS) {
    const blocks = days[dk] || [];
    const ordered: number[] = [];
    const pushUnique = (n: number) => {
      if (n >= 1 && n <= 45 && !ordered.includes(n)) ordered.push(n);
    };

    // Prioritize explicit study blocks first
    for (const blk of blocks) {
      if (blk.category !== 'estudio') continue;
      for (const n of [
        ...extractTopicsInOrder(blk.title),
        ...extractTopicsInOrder(blk.note),
      ]) {
        pushUnique(n);
      }
    }
    // Also check any other block in case a topic was miscategorized
    for (const blk of blocks) {
      if (blk.category === 'estudio') continue;
      for (const n of [
        ...extractTopicsInOrder(blk.title),
        ...extractTopicsInOrder(blk.note),
      ]) {
        pushUnique(n);
      }
    }

    if (ordered.length > 0) {
      dailyTopics[dk] = ordered[0];
      allTopicsByDay[dk] = ordered;
    }
  }

  return { dailyTopics, allTopicsByDay };
}

// ---------------------------------------------------------------------------
// 1. HORARIOS SEMANALES (PDF -> Weekly Schedule + Daily Topics)
// ---------------------------------------------------------------------------

export interface ParsedWeeklySchedulePdfResult {
  days: Record<DayKey, ScheduleBlock[]>;
  updatedDayKeys: DayKey[];
  totalBlocks: number;
  dailyTopics: Partial<Record<DayKey, number>>;
  allTopicsByDay: Partial<Record<DayKey, number[]>>;
  summary: string;
}

export function parseWeeklySchedulePdfText(
  text: string,
  currentDays: Record<DayKey, ScheduleBlock[]>,
  fallbackDayKey: DayKey = 'lunes'
): ParsedWeeklySchedulePdfResult {
  const lines = cleanLines(text);
  const parsedByDay: Partial<Record<DayKey, ScheduleBlock[]>> = {};
  const dayHeadingTopics: Partial<Record<DayKey, number[]>> = {};
  let activeDay: DayKey | null = null;

  const pushBlock = (day: DayKey, startRaw: string, endRaw: string | null, titleRaw: string) => {
    const cleanTitle = titleRaw.replace(/^[\s\-–—:|•*]+/, '').trim();
    if (!cleanTitle || cleanTitle.length < 2) return;

    const category = inferScheduleCategory(cleanTitle);
    const start = normalizeFlexibleHour(startRaw, '08:00');
    const end = endRaw
      ? normalizeFlexibleHour(endRaw, addMinutesToHHMM(start, DEFAULT_CATEGORY_DURATION_MIN[category]))
      : addMinutesToHHMM(start, DEFAULT_CATEGORY_DURATION_MIN[category]);

    const parts = cleanTitle.split(/\s*[·|]\s*|\s+-\s+/);
    const title = (parts[0] || cleanTitle).trim().slice(0, 110);
    const note = parts.slice(1).join(' · ').trim().slice(0, 200);

    const list = parsedByDay[day] || [];
    const block = sanitizeScheduleBlock(
      {
        id: `${day}_pdf_${list.length + 1}`,
        start,
        end,
        title,
        category,
        note,
        done: false,
        status: 'pending',
      },
      `${day}_pdf_${list.length + 1}`
    );
    list.push(block);
    parsedByDay[day] = list;
  };

  for (const line of lines) {
    const dayHit = detectDayHeading(line);
    if (dayHit) {
      activeDay = dayHit.dayKey;
      if (dayHit.rest) {
        const inlineRange = dayHit.rest.match(
          /^(\d{1,2}(?:[:.]\d{2}|h))\s*(?:h\.?)?\s*(?:[-–—]|(?:\s+a\s+)|(?:\s+hasta\s+))\s*(\d{1,2}(?:[:.]\d{2}|h))\s*(?:h\.?)?\s*[:\-–—|.]?\s*(.+)$/i
        );
        if (inlineRange) {
          pushBlock(activeDay, inlineRange[1], inlineRange[2], inlineRange[3]);
        } else {
          const headingTopics = extractTopicsInOrder(dayHit.rest);
          if (headingTopics.length > 0) {
            dayHeadingTopics[activeDay] = Array.from(
              new Set([...(dayHeadingTopics[activeDay] || []), ...headingTopics])
            );
          }
        }
      }
      continue;
    }

    // Time range: "08:00 - 09:30 Estudio Tema 4", "9h - 11h Estudio", "08.30 a 10.00 ..."
    const rangeMatch = line.match(
      /^(?:[-•*·]\s*)?(\d{1,2}(?:[:.]\d{2}|h))\s*(?:h\.?)?\s*(?:[-–—]|(?:\s+a\s+)|(?:\s+hasta\s+))\s*(\d{1,2}(?:[:.]\d{2}|h))\s*(?:h\.?)?\s*[:\-–—|.]?\s*(.+)$/i
    );
    if (rangeMatch) {
      const targetDay = activeDay ?? fallbackDayKey;
      pushBlock(targetDay, rangeMatch[1], rangeMatch[2], rangeMatch[3]);
      continue;
    }

    // Single start time: "08:30 Estudio Tema 14" or "12:00h Fuerza gimnasio"
    const singleMatch = line.match(
      /^(?:[-•*·]\s*)?(\d{1,2}[:.]\d{2})\s*(?:h\.?)?\s*[:\-–—|]?\s+(.+)$/i
    );
    if (singleMatch) {
      const targetDay = activeDay ?? fallbackDayKey;
      pushBlock(targetDay, singleMatch[1], null, singleMatch[2]);
    }
  }

  const nextDays: Record<DayKey, ScheduleBlock[]> = { ...currentDays };
  const updatedDayKeys: DayKey[] = [];
  let totalBlocks = 0;

  for (const dk of ORDERED_DAY_KEYS) {
    const blocks = parsedByDay[dk];
    if (blocks && blocks.length > 0) {
      nextDays[dk] = sortScheduleBlocks(blocks).slice(0, 24);
      updatedDayKeys.push(dk);
      totalBlocks += nextDays[dk].length;
    }
  }

  // Extract daily topics from parsed days + any day headings
  const extractedFromBlocks = extractDailyTopicsFromSchedule(
    ORDERED_DAY_KEYS.reduce(
      (acc, dk) => {
        acc[dk] = parsedByDay[dk] || [];
        return acc;
      },
      {} as Record<DayKey, ScheduleBlock[]>
    )
  );

  const dailyTopics: Partial<Record<DayKey, number>> = { ...extractedFromBlocks.dailyTopics };
  const allTopicsByDay: Partial<Record<DayKey, number[]>> = {
    ...extractedFromBlocks.allTopicsByDay,
  };

  for (const dk of ORDERED_DAY_KEYS) {
    const headNums = dayHeadingTopics[dk];
    if (headNums && headNums.length > 0) {
      const combined = Array.from(new Set([...(allTopicsByDay[dk] || []), ...headNums]));
      allTopicsByDay[dk] = combined;
      if (!dailyTopics[dk]) dailyTopics[dk] = combined[0];
    }
  }

  const dayNames = updatedDayKeys.map((dk) => DAY_LABELS_ES[dk]).join(', ');
  const summary =
    updatedDayKeys.length > 0
      ? `Detectados ${totalBlocks} bloques en ${updatedDayKeys.length} día(s): ${dayNames}.`
      : 'No se detectaron bloques horarios con horas (ej. 08:00 - 09:00) en el PDF.';

  return {
    days: nextDays,
    updatedDayKeys,
    totalBlocks,
    dailyTopics,
    allTopicsByDay,
    summary,
  };
}

// ---------------------------------------------------------------------------
// 2. ENTRENAMIENTO SEMANAL (PDF -> Run + Strength Plans)
// ---------------------------------------------------------------------------

export function parseWeeklyTrainingPdfText(
  text: string,
  currentRunPlans: Record<RunDayId, RunWorkoutPlan>,
  currentStrengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>
): ParsedTrainingPdfResult {
  const lines = cleanLines(text);
  const dayBuckets: Partial<Record<DayKey, string[]>> = {};
  let activeDay: DayKey | null = null;

  for (const line of lines) {
    const dayHit = detectDayHeading(line);
    if (dayHit) {
      activeDay = dayHit.dayKey;
      if (!dayBuckets[activeDay]) dayBuckets[activeDay] = [];
      if (dayHit.rest) dayBuckets[activeDay]!.push(dayHit.rest);
      continue;
    }
    if (activeDay) {
      dayBuckets[activeDay]!.push(line);
    }
  }

  const runSessions: Array<Partial<ParsedTrainingPdfSessionRun>> = [];
  const strengthSessions: Array<Partial<ParsedTrainingPdfSessionStrength>> = [];

  const runDays: RunDayId[] = ['lunes', 'miercoles', 'viernes'];
  for (const dayId of runDays) {
    const bucket = dayBuckets[dayId];
    if (!bucket || bucket.length === 0) continue;
    const joined = bucket.join(' ');
    // Require genuine running cues so a pure study/menu PDF doesn't overwrite run plans
    const hasRunCue =
      /\b(\d+(?:[.,]\d+)?\s*km|\d{1,2}\s*[x×]\s*\d{2,4}\s*m|rodaje|carrera|series|turia|pista|correr|trote)\b/i.test(
        joined
      );
    if (!hasRunCue) continue;

    const base = currentRunPlans[dayId];

    const kmMatch = joined.match(/(\d+(?:[.,]\d+)?)\s*km\b/i);
    const targetDistanceKm = kmMatch
      ? Number(kmMatch[1].replace(',', '.'))
      : base.targetDistanceKm;

    const intervalMatch = joined.match(/(\d{1,2})\s*[x×]\s*(\d{2,4})\s*m\b/i);
    const isInterval = Boolean(intervalMatch) || /\bseries\b|\binterval/i.test(joined);
    const intervalReps = intervalMatch ? Number(intervalMatch[1]) : base.intervalReps;
    const intervalDistanceM = intervalMatch ? Number(intervalMatch[2]) : base.intervalDistanceM;

    const paceMatch = joined.match(/(\d[:']\d{2}(?:\s*[-–]\s*\d[:']\d{2})?(?:["″])?\s*(?:\/\s*km)?)/i);
    const targetPaceLabel = paceMatch ? paceMatch[1].trim() : base.targetPaceLabel;

    const locMatch = joined.match(
      /\b(turia|pista[s]?\s+[a-záéíóúñ]+|burjassot|estadio|parque\s+[a-záéíóúñ]+|cinta)\b/i
    );
    const location = locMatch ? locMatch[0] : base.location;

    const runLine =
      bucket.find((l) =>
        /\b(rodaje|carrera|series|km|correr|pista|turia|interval)\b/i.test(l)
      ) || bucket[0];
    const firstLine = runLine.replace(/^[-•*·\s]+/, '').trim();
    const title =
      firstLine.length >= 4
        ? firstLine.slice(0, 95)
        : isInterval && intervalReps && intervalDistanceM
        ? `Series ${intervalReps}×${intervalDistanceM}m`
        : `Carrera ${targetDistanceKm} km`;

    runSessions.push({
      dayId,
      title,
      subtitle: bucket.slice(0, 2).join(' · ').slice(0, 220),
      location,
      targetDistanceKm,
      targetPaceLabel,
      structure: bucket.slice(0, 8),
      cues: base.cues,
      isInterval,
      intervalReps,
      intervalDistanceM,
    });
  }

  const strengthDays: StrengthDayId[] = ['martes', 'jueves'];
  for (const dayId of strengthDays) {
    const bucket = dayBuckets[dayId];
    if (!bucket || bucket.length === 0) continue;
    const base = currentStrengthPlans[dayId];

    const exercises: ParsedTrainingPdfSessionStrength['exercises'] = [];
    let sessionName = '';

    for (const rawLine of bucket) {
      const line = rawLine.replace(/^[-•*·\d.)\s]+/, '').trim();
      if (!line) continue;

      const exMatch = line.match(
        /^(.+?)\s*[:\-–—]?\s*(\d{1,2})\s*[x×]\s*(\d{1,3})(?:\s*(?:reps?|repeticiones|s|seg|m))?(.*)$/i
      );
      if (exMatch && exMatch[1].trim().length >= 3) {
        const title = exMatch[1].replace(/[:\-–—\s]+$/, '').trim();
        const sets = Number(exMatch[2]);
        const targetReps = Number(exMatch[3]);
        const tail = (exMatch[4] || '').trim();
        let restSec = 90;
        const restMin = tail.match(/(\d+(?:[.,]\d+)?)\s*min/i);
        const restS = tail.match(/(\d{2,3})\s*(?:s|seg|")/i);
        if (restMin) restSec = Math.round(Number(restMin[1].replace(',', '.')) * 60);
        else if (restS) restSec = Number(restS[1]);

        exercises.push({
          title,
          sets,
          targetReps,
          restSec,
          cue:
            tail.replace(/^[(\s\-–—:,]+|[)\s]+$/g, '').trim() ||
            'Ejecución controlada cuidando técnica CNP.',
        });
      } else if (!sessionName && line.length >= 4 && !/^(calentamiento|fase\s)/i.test(line)) {
        sessionName = line.slice(0, 95);
      }
    }

    if (exercises.length > 0) {
      strengthSessions.push({
        dayId,
        name: sessionName || base.name,
        subtitle: `Importado desde PDF semanal (${exercises.length} ejercicios)`,
        location: base.location,
        duration: base.duration,
        exercises,
      });
    }
  }

  const totalSessions = runSessions.length + strengthSessions.length;
  return sanitizeParsedTrainingPdf(
    {
      summary:
        totalSessions > 0
          ? `Lectura local gratuita: ${totalSessions} sesión(es) detectadas (${runSessions.length} carrera, ${strengthSessions.length} fuerza).`
          : 'No se detectaron sesiones de Lunes–Viernes en el texto del PDF.',
      runSessions,
      strengthSessions,
    },
    currentRunPlans,
    currentStrengthPlans
  );
}

// ---------------------------------------------------------------------------
// 3. NUTRICIÓN SEMANAL (PDF -> Weekly Menu)
// ---------------------------------------------------------------------------

export interface ParsedWeeklyNutritionPdfResult {
  menu: NutritionDayPlan[];
  updatedDayIds: NutritionDayId[];
  totalMeals: number;
  detectedKcalGoal: number | null;
  detectedProtGoal: number | null;
  summary: string;
}

const DEFAULT_MEAL_MACROS: Record<MealKey, { kcal: number; prot: number; title: string; icon: string }> = {
  desayuno: { kcal: 520, prot: 28, title: 'Desayuno', icon: '☕' },
  comida: { kcal: 680, prot: 54, title: 'Comida', icon: '🥩' },
  merienda: { kcal: 270, prot: 18, title: 'Merienda', icon: '🥣' },
  cena: { kcal: 660, prot: 52, title: 'Cena', icon: '🍳' },
};

function detectMealHeading(line: string): { mealKey: MealKey; rest: string } | null {
  // Also allow optional leading time range like "08:00 - 09:00 Desayuno: ..."
  const strippedTime = line.replace(
    /^(?:[-•*·]\s*)?\d{1,2}[:.]\d{2}(?:\s*(?:[-–—]|a)\s*\d{1,2}[:.]\d{2})?\s*(?:h\.?)?\s*[:\-–—|.]?\s*/i,
    ''
  );
  const m = strippedTime.match(
    /^(?:[-•*·\d.)\s]*)(desayuno|almuerzo|comida|merienda|media\s+tarde|snack|cena)\b\s*(?:\([^)]*\))?\s*[:\-–—|.]?\s*(.*)$/i
  );
  if (!m) return null;
  const word = stripAccents(m[1]);
  let mealKey: MealKey = 'comida';
  if (word.startsWith('desayun')) mealKey = 'desayuno';
  else if (word.startsWith('meriend') || word.startsWith('media') || word.startsWith('snack'))
    mealKey = 'merienda';
  else if (word.startsWith('cen')) mealKey = 'cena';
  else mealKey = 'comida';
  return { mealKey, rest: (m[2] || '').trim() };
}

function extractMacrosFromText(text: string, fallback: { kcal: number; prot: number }): {
  kcal: number;
  prot: number;
  cleaned: string;
} {
  const kcalMatch = text.match(/(\d{2,4})\s*k?cal\b/i);
  const protMatch = text.match(/(\d{1,3})\s*g\.?\s*(?:de\s+)?(?:p\b|prot(?:e[ií]na[s]?)?\b)/i);
  const kcal = kcalMatch ? Math.max(50, Math.min(2500, Number(kcalMatch[1]))) : fallback.kcal;
  const prot = protMatch ? Math.max(2, Math.min(200, Number(protMatch[1]))) : fallback.prot;
  const cleaned = text
    .replace(/\(\s*\d{2,4}\s*k?cal[^)]*\)/gi, '')
    .replace(/[-·|]?\s*\d{2,4}\s*k?cal\b/gi, '')
    .replace(/[-·|]?\s*\d{1,3}\s*g\.?\s*(?:de\s+)?(?:p\b|prot(?:e[ií]na[s]?)?\b)/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-·|,]+|[\s\-·|,]+$/g, '')
    .trim();
  return { kcal, prot, cleaned: cleaned || text.trim() };
}

export function parseWeeklyNutritionPdfText(
  text: string,
  baseMenu: NutritionDayPlan[] = WEEKLY_MENU
): ParsedWeeklyNutritionPdfResult {
  const lines = cleanLines(text);

  const head = lines.slice(0, 12).join(' ');
  const goalKcalMatch = head.match(/(?:objetivo|meta|total\s+diario|dieta)[^.\n]{0,30}?(\d{4})\s*k?cal/i);
  const goalProtMatch = head.match(/(?:objetivo|meta|prote[ií]na)[^.\n]{0,30}?(\d{2,3})\s*g/i);
  const detectedKcalGoal = goalKcalMatch ? Number(goalKcalMatch[1]) : null;
  const detectedProtGoal = goalProtMatch ? Number(goalProtMatch[1]) : null;

  const byDay: Partial<Record<NutritionDayId, Partial<Record<MealKey, string[]>>>> = {};
  let activeDayId: NutritionDayId | null = null;
  let activeMealKey: MealKey | null = null;

  for (const line of lines) {
    const dayHit = detectDayHeading(line);
    if (dayHit) {
      activeDayId = dayHit.nutId;
      activeMealKey = null;
      if (!byDay[activeDayId]) byDay[activeDayId] = {};
      if (dayHit.rest) {
        const inlineMeal = detectMealHeading(dayHit.rest);
        if (inlineMeal) {
          activeMealKey = inlineMeal.mealKey;
          if (!byDay[activeDayId]![activeMealKey]) byDay[activeDayId]![activeMealKey] = [];
          if (inlineMeal.rest) byDay[activeDayId]![activeMealKey]!.push(inlineMeal.rest);
        }
      }
      continue;
    }

    const mealHit = detectMealHeading(line);
    if (mealHit) {
      const targetDay: NutritionDayId = activeDayId ?? 'lun';
      activeDayId = targetDay;
      activeMealKey = mealHit.mealKey;
      if (!byDay[targetDay]) byDay[targetDay] = {};
      if (!byDay[targetDay]![activeMealKey]) byDay[targetDay]![activeMealKey] = [];
      if (mealHit.rest) {
        byDay[targetDay]![activeMealKey]!.push(mealHit.rest);
      }
      continue;
    }

    // Stop appending non-meal schedule lines (e.g. "09:00 - 11:00 Estudio Tema 14") into the previous meal
    if (/^(?:[-•*·]\s*)?\d{1,2}[:.]\d{2}\b/.test(line)) {
      activeMealKey = null;
      continue;
    }

    if (activeDayId && activeMealKey) {
      byDay[activeDayId]![activeMealKey]!.push(line);
    }
  }

  const updatedDayIds: NutritionDayId[] = [];
  let totalMeals = 0;

  const nextMenu: NutritionDayPlan[] = baseMenu.map((baseDay) => {
    const parsedDay = byDay[baseDay.id];
    if (!parsedDay) return baseDay;

    const mealKeysPresent = (['desayuno', 'comida', 'merienda', 'cena'] as MealKey[]).filter(
      (k) => (parsedDay[k]?.join(' ').trim().length ?? 0) >= 3
    );
    if (mealKeysPresent.length === 0) return baseDay;

    updatedDayIds.push(baseDay.id);

    const nextMeals = baseDay.meals.map((baseSlot) => {
      const rawLines = parsedDay[baseSlot.key];
      if (!rawLines || rawLines.length === 0) return baseSlot;

      const joined = rawLines.join(' · ').replace(/\s+/g, ' ').trim();
      if (joined.length < 3) return baseSlot;

      totalMeals += 1;
      const defaults = DEFAULT_MEAL_MACROS[baseSlot.key];
      const baseFirst = baseSlot.options[0];
      const { kcal, prot, cleaned } = extractMacrosFromText(joined, {
        kcal: baseFirst?.kcal || defaults.kcal,
        prot: baseFirst?.prot || defaults.prot,
      });

      const shortName =
        cleaned.length > 68 ? `${cleaned.slice(0, 65).trim()}...` : cleaned;

      const importedOption = {
        name: shortName,
        kcal,
        prot,
        items: cleaned.slice(0, 320),
        prep: 'Importado desde tu PDF del menú semanal.',
      };

      return {
        ...baseSlot,
        options: [importedOption, ...baseSlot.options.slice(0, 2)],
      };
    });

    return {
      ...baseDay,
      alert: `Menú actualizado desde PDF semanal (${mealKeysPresent.length} comida(s) importadas).`,
      meals: nextMeals,
    };
  });

  const dayLabels = updatedDayIds
    .map((id) => baseMenu.find((d) => d.id === id)?.label || id)
    .join(', ');

  return {
    menu: nextMenu,
    updatedDayIds,
    totalMeals,
    detectedKcalGoal,
    detectedProtGoal,
    summary:
      updatedDayIds.length > 0
        ? `Detectadas ${totalMeals} comida(s) en ${updatedDayIds.length} día(s): ${dayLabels}.`
        : 'No se detectaron comidas (Desayuno, Comida, Merienda, Cena) en el texto del PDF.',
  };
}

// ---------------------------------------------------------------------------
// 4. ESTUDIO SEMANAL (PDF -> Weekly Topics per Day + optional Study Blocks + Cutoff)
// ---------------------------------------------------------------------------

export interface ParsedWeeklyStudyPlanPdfResult {
  dailyTopics: Partial<Record<DayKey, number>>;
  allTopicsByDay: Partial<Record<DayKey, number[]>>;
  studyBlocksByDay: Partial<Record<DayKey, ScheduleBlock[]>>;
  detectedDays: DayKey[];
  detectedCutoff: number | null;
  summary: string;
}

export function parseWeeklyStudyPlanPdfText(text: string): ParsedWeeklyStudyPlanPdfResult {
  const lines = cleanLines(text);
  const dailyTopics: Partial<Record<DayKey, number>> = {};
  const allTopicsByDay: Partial<Record<DayKey, number[]>> = {};
  const studyBlocksByDay: Partial<Record<DayKey, ScheduleBlock[]>> = {};

  let activeDay: DayKey | null = null;
  let detectedCutoff: number | null = null;

  const maybeAddTimedStudyBlock = (day: DayKey, raw: string) => {
    const rangeMatch = raw.match(
      /^(?:[-•*·]\s*)?(\d{1,2}(?:[:.]\d{2}|h))\s*(?:h\.?)?\s*(?:[-–—]|(?:\s+a\s+)|(?:\s+hasta\s+))\s*(\d{1,2}(?:[:.]\d{2}|h))\s*(?:h\.?)?\s*[:\-–—|.]?\s*(.+)$/i
    );
    if (!rangeMatch) return;
    const body = rangeMatch[3].trim();
    const topics = extractTopicsInOrder(body);
    if (topics.length === 0 && inferScheduleCategory(body) !== 'estudio') return;

    const start = normalizeFlexibleHour(rangeMatch[1], '09:00');
    const end = normalizeFlexibleHour(rangeMatch[2], addMinutesToHHMM(start, 90));
    const list = studyBlocksByDay[day] || [];
    list.push(
      sanitizeScheduleBlock(
        {
          id: `${day}_study_pdf_${list.length + 1}`,
          start,
          end,
          title: body.slice(0, 110),
          category: 'estudio',
          note: topics.length > 0 ? `Temas: ${topics.map((n) => `T${n}`).join(', ')}` : '',
          done: false,
          status: 'pending',
        },
        `${day}_study_pdf_${list.length + 1}`
      )
    );
    studyBlocksByDay[day] = sortScheduleBlocks(list);
  };

  for (const line of lines) {
    if (detectedCutoff === null) {
      const cutMatch = line.match(
        /(?:nota\s+de\s+)?corte(?:\s+[a-záéíóúñ]+){0,2}\s*[:=\-]?\s*(\d(?:[.,]\d{1,2})?)/i
      );
      if (cutMatch) {
        const val = Number(cutMatch[1].replace(',', '.'));
        if (val >= 3 && val <= 10) detectedCutoff = Number(val.toFixed(2));
      }
    }

    const dayHit = detectDayHeading(line);
    if (dayHit) {
      activeDay = dayHit.dayKey;
      if (dayHit.rest) {
        maybeAddTimedStudyBlock(activeDay, dayHit.rest);
        const nums = extractTopicsInOrder(dayHit.rest);
        if (nums.length > 0) {
          allTopicsByDay[activeDay] = Array.from(
            new Set([...(allTopicsByDay[activeDay] || []), ...nums])
          );
          if (!dailyTopics[activeDay]) dailyTopics[activeDay] = nums[0];
        }
      }
      continue;
    }

    if (activeDay) {
      maybeAddTimedStudyBlock(activeDay, line);
      const nums = extractTopicsInOrder(line);
      if (nums.length > 0) {
        allTopicsByDay[activeDay] = Array.from(
          new Set([...(allTopicsByDay[activeDay] || []), ...nums])
        );
        if (!dailyTopics[activeDay]) dailyTopics[activeDay] = nums[0];
      }
    }
  }

  // Fallback: if PDF lists topics sequentially without day names, map them across Lunes..Domingo
  const detectedDays = ORDERED_DAY_KEYS.filter((dk) => typeof dailyTopics[dk] === 'number');
  if (detectedDays.length === 0) {
    const flatNums = extractTopicsInOrder(lines.join(' '));
    if (flatNums.length > 0) {
      flatNums.slice(0, 7).forEach((topicNum, idx) => {
        const dk = ORDERED_DAY_KEYS[idx];
        dailyTopics[dk] = topicNum;
        allTopicsByDay[dk] = [topicNum];
      });
    }
  }

  const finalDays = ORDERED_DAY_KEYS.filter((dk) => typeof dailyTopics[dk] === 'number');
  const previewPairs = finalDays.map((dk) => `${DAY_LABELS_ES[dk]}: T${dailyTopics[dk]}`).join(' · ');

  return {
    dailyTopics,
    allTopicsByDay,
    studyBlocksByDay,
    detectedDays: finalDays,
    detectedCutoff,
    summary:
      finalDays.length > 0
        ? `Plan de estudio detectado para ${finalDays.length} día(s): ${previewPairs}.`
        : 'No se detectaron temas BOE (ej. Tema 4, T14) asignados a días en el PDF.',
  };
}

/**
 * Merges timed study blocks from a Study Plan PDF into the existing weekly schedule,
 * replacing only 'estudio' blocks on days that received timed study blocks while keeping meals/training intact.
 */
export function mergeStudyBlocksIntoWeeklySchedule(
  currentDays: Record<DayKey, ScheduleBlock[]>,
  studyBlocksByDay: Partial<Record<DayKey, ScheduleBlock[]>>
): { days: Record<DayKey, ScheduleBlock[]>; updatedDayKeys: DayKey[]; totalStudyBlocks: number } {
  const nextDays: Record<DayKey, ScheduleBlock[]> = { ...currentDays };
  const updatedDayKeys: DayKey[] = [];
  let totalStudyBlocks = 0;

  for (const dk of ORDERED_DAY_KEYS) {
    const incoming = studyBlocksByDay[dk];
    if (!incoming || incoming.length === 0) continue;
    const nonStudy = (currentDays[dk] || []).filter((b) => b.category !== 'estudio');
    nextDays[dk] = sortScheduleBlocks([...nonStudy, ...incoming]).slice(0, 24);
    updatedDayKeys.push(dk);
    totalStudyBlocks += incoming.length;
  }

  return { days: nextDays, updatedDayKeys, totalStudyBlocks };
}

// ---------------------------------------------------------------------------
// 5. DISTRIBUIDOR 2-PDF MAESTRO (Nutrición semanal + Horario semanal/mensual)
// ---------------------------------------------------------------------------

export type MasterPdfScope = 'all' | 'nutrition_only' | 'schedule_study_training';

export interface MasterWeeklyPdfDistribution {
  schedule: ParsedWeeklySchedulePdfResult;
  study: ParsedWeeklyStudyPlanPdfResult;
  nutrition: ParsedWeeklyNutritionPdfResult;
  training: ParsedTrainingPdfResult;
  mergedDailyTopics: Partial<Record<DayKey, number>>;
  mergedAllTopicsByDay: Partial<Record<DayKey, number[]>>;
  mergedScheduleDays: Record<DayKey, ScheduleBlock[]> | null;
  scheduleUpdatedDays: DayKey[];
  scheduleTotalBlocks: number;
  detectedPlanPeriod: 'semanal' | 'mensual';
  selectedWeekLabel: string | null;
  hasScheduleUpdate: boolean;
  hasStudyUpdate: boolean;
  hasNutritionUpdate: boolean;
  hasTrainingUpdate: boolean;
  hasAnyUpdate: boolean;
  highlights: string[];
}

/**
 * Detects whether a schedule PDF is a multi-week monthly plan ("Semana 1", "Semana 2"...)
 * and isolates the slice corresponding to the current week of the month (so 4 Mondays
 * don't pile up on top of each other).
 */
export function extractActiveWeekSliceFromMonthlyPdf(
  text: string,
  referenceDateIso?: string
): {
  activeText: string;
  detectedPlanPeriod: 'semanal' | 'mensual';
  selectedWeekLabel: string | null;
} {
  const lines = cleanLines(text);
  const weekHeaders: Array<{ index: number; weekNum: number; label: string }> = [];

  lines.forEach((line, index) => {
    const norm = stripAccents(line);
    const m = norm.match(/^(?:[-•*·\s]*)(?:semana|sem\.?)\s*([1-5])\b/i);
    if (m) {
      const weekNum = parseInt(m[1], 10);
      if (weekNum >= 1 && weekNum <= 5) {
        weekHeaders.push({ index, weekNum, label: line.slice(0, 60) });
      }
    }
  });

  // Require at least 2 distinct week headers to classify as a monthly schedule PDF
  const distinctWeeks = new Set(weekHeaders.map((w) => w.weekNum));
  if (distinctWeeks.size < 2) {
    return {
      activeText: text,
      detectedPlanPeriod: 'semanal',
      selectedWeekLabel: null,
    };
  }

  // Determine current week-of-month (1..5) from referenceDateIso or today
  const refIso = referenceDateIso || new Date().toISOString().slice(0, 10);
  const dayOfMonth = parseInt(refIso.slice(8, 10), 10) || 1;
  const targetWeekNum = Math.min(5, Math.max(1, Math.ceil(dayOfMonth / 7)));

  // Pick exact week match or closest available week header
  let chosenIdx = weekHeaders.findIndex((w) => w.weekNum === targetWeekNum);
  if (chosenIdx < 0) {
    chosenIdx = weekHeaders.reduce((best, cur, idx) => {
      const bestDist = Math.abs(weekHeaders[best].weekNum - targetWeekNum);
      const curDist = Math.abs(cur.weekNum - targetWeekNum);
      return curDist < bestDist ? idx : best;
    }, 0);
  }

  const chosen = weekHeaders[chosenIdx];
  const nextHeader = weekHeaders[chosenIdx + 1];
  const preamble = lines.slice(0, weekHeaders[0].index);
  const weekSlice = lines.slice(chosen.index, nextHeader ? nextHeader.index : lines.length);

  return {
    activeText: [...preamble, ...weekSlice].join('\n'),
    detectedPlanPeriod: 'mensual',
    selectedWeekLabel: chosen.label,
  };
}

export function parseMasterWeeklyPdfText(params: {
  text: string;
  currentDays: Record<DayKey, ScheduleBlock[]>;
  fallbackDayKey?: DayKey;
  currentMenu: NutritionDayPlan[];
  currentRunPlans: Record<RunDayId, RunWorkoutPlan>;
  currentStrengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>;
  scope?: MasterPdfScope;
  referenceDateIso?: string;
}): MasterWeeklyPdfDistribution {
  const {
    text,
    currentDays,
    fallbackDayKey = 'lunes',
    currentMenu,
    currentRunPlans,
    currentStrengthPlans,
    scope = 'all',
    referenceDateIso,
  } = params;

  const monthlySlice =
    scope === 'nutrition_only'
      ? { activeText: text, detectedPlanPeriod: 'semanal' as const, selectedWeekLabel: null }
      : extractActiveWeekSliceFromMonthlyPdf(text, referenceDateIso);

  const allowScheduleAndStudy = scope === 'all' || scope === 'schedule_study_training';
  const allowTraining = scope === 'all' || scope === 'schedule_study_training';
  const allowNutrition = scope === 'all' || scope === 'nutrition_only';

  const schedule: ParsedWeeklySchedulePdfResult = allowScheduleAndStudy
    ? parseWeeklySchedulePdfText(monthlySlice.activeText, currentDays, fallbackDayKey)
    : {
        days: currentDays,
        updatedDayKeys: [],
        totalBlocks: 0,
        dailyTopics: {},
        allTopicsByDay: {},
        summary: '',
      };

  const study: ParsedWeeklyStudyPlanPdfResult = allowScheduleAndStudy
    ? parseWeeklyStudyPlanPdfText(monthlySlice.activeText)
    : {
        dailyTopics: {},
        allTopicsByDay: {},
        studyBlocksByDay: {},
        detectedDays: [],
        detectedCutoff: null,
        summary: '',
      };

  const nutrition: ParsedWeeklyNutritionPdfResult = allowNutrition
    ? parseWeeklyNutritionPdfText(text, currentMenu)
    : {
        menu: currentMenu,
        updatedDayIds: [],
        totalMeals: 0,
        detectedKcalGoal: null,
        detectedProtGoal: null,
        summary: '',
      };

  const training: ParsedTrainingPdfResult = allowTraining
    ? parseWeeklyTrainingPdfText(monthlySlice.activeText, currentRunPlans, currentStrengthPlans)
    : {
        runPlans: {},
        strengthPlans: {},
        summary: '',
      };

  // Merge daily topics from schedule blocks and study plan lines
  const mergedDailyTopics: Partial<Record<DayKey, number>> = allowScheduleAndStudy
    ? {
        ...study.dailyTopics,
        ...schedule.dailyTopics,
      }
    : {};
  const mergedAllTopicsByDay: Partial<Record<DayKey, number[]>> = {};
  if (allowScheduleAndStudy) {
    for (const dk of ORDERED_DAY_KEYS) {
      const combined = Array.from(
        new Set([...(schedule.allTopicsByDay[dk] || []), ...(study.allTopicsByDay[dk] || [])])
      );
      if (combined.length > 0) {
        mergedAllTopicsByDay[dk] = combined;
        if (!mergedDailyTopics[dk]) mergedDailyTopics[dk] = combined[0];
      }
    }
  }

  // Resolve schedule update: full schedule blocks take precedence; else merge timed study blocks
  let mergedScheduleDays: Record<DayKey, ScheduleBlock[]> | null = null;
  let scheduleUpdatedDays: DayKey[] = [];
  let scheduleTotalBlocks = 0;

  if (allowScheduleAndStudy) {
    if (schedule.updatedDayKeys.length > 0 && schedule.totalBlocks > 0) {
      mergedScheduleDays = schedule.days;
      scheduleUpdatedDays = schedule.updatedDayKeys;
      scheduleTotalBlocks = schedule.totalBlocks;
    } else if (Object.keys(study.studyBlocksByDay).length > 0) {
      const mergedStudy = mergeStudyBlocksIntoWeeklySchedule(currentDays, study.studyBlocksByDay);
      if (mergedStudy.updatedDayKeys.length > 0) {
        mergedScheduleDays = mergedStudy.days;
        scheduleUpdatedDays = mergedStudy.updatedDayKeys;
        scheduleTotalBlocks = mergedStudy.totalStudyBlocks;
      }
    }
  }

  const topicDaysCount = Object.keys(mergedDailyTopics).length;
  const trainingSessionsCount =
    Object.keys(training.runPlans).length + Object.keys(training.strengthPlans).length;

  const hasScheduleUpdate = mergedScheduleDays !== null;
  const hasStudyUpdate = allowScheduleAndStudy && (topicDaysCount > 0 || study.detectedCutoff !== null);
  const hasNutritionUpdate = allowNutrition && nutrition.updatedDayIds.length > 0 && nutrition.totalMeals > 0;
  const hasTrainingUpdate = allowTraining && trainingSessionsCount > 0;

  const highlights: string[] = [];
  if (monthlySlice.detectedPlanPeriod === 'mensual' && monthlySlice.selectedWeekLabel) {
    highlights.push(`Plan mensual detectado · Semana activa aplicada: ${monthlySlice.selectedWeekLabel}`);
  }
  if (hasScheduleUpdate) {
    highlights.push(
      `Horarios y Hoy: ${scheduleTotalBlocks} bloque(s) en ${scheduleUpdatedDays.length} día(s)`
    );
  }
  if (topicDaysCount > 0) {
    const pairs = ORDERED_DAY_KEYS.filter((dk) => mergedDailyTopics[dk])
      .map((dk) => `${DAY_LABELS_ES[dk].slice(0, 3)} T${mergedDailyTopics[dk]}`)
      .join(', ');
    highlights.push(`Estudio (temas asignados): ${topicDaysCount} día(s) (${pairs})`);
  }
  if (study.detectedCutoff !== null) {
    highlights.push(`Nota de corte actualizada a ${study.detectedCutoff.toFixed(2)}`);
  }
  if (hasNutritionUpdate) {
    highlights.push(
      `Nutrición y Hoy: ${nutrition.totalMeals} comida(s) en ${nutrition.updatedDayIds.length} día(s)`
    );
  }
  if (hasTrainingUpdate) {
    highlights.push(`Entrenamiento: ${trainingSessionsCount} sesión(es) actualizadas`);
  }

  return {
    schedule,
    study,
    nutrition,
    training,
    mergedDailyTopics,
    mergedAllTopicsByDay,
    mergedScheduleDays,
    scheduleUpdatedDays,
    scheduleTotalBlocks,
    detectedPlanPeriod: monthlySlice.detectedPlanPeriod,
    selectedWeekLabel: monthlySlice.selectedWeekLabel,
    hasScheduleUpdate,
    hasStudyUpdate,
    hasNutritionUpdate,
    hasTrainingUpdate,
    hasAnyUpdate:
      hasScheduleUpdate || hasStudyUpdate || hasNutritionUpdate || hasTrainingUpdate,
    highlights,
  };
}
