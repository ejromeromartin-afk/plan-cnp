import type { WeeklyScheduleData } from '../types/schedule';
import type { StudyHistoryRecord } from '../types/study';
import type { DayKey, WorkoutLog } from '../types/training';
import { buildDayHistoryEntry, getDateIsoForCurrentWeekDay } from './scheduleMetrics';
import { getDefaultTopicNumberForDay, ORDERED_DAY_KEYS } from './scheduleUtils';

export const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
] as const;

export const WEEKDAY_SHORT_MON_ES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'] as const;

export interface MonthCalendarCell {
  dateIso: string; // YYYY-MM-DD
  dayNumber: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  dayKey: DayKey;
  inCurrentWeek: boolean;
}

export interface DayCrossAppSummary {
  dateIso: string;
  dayKey: DayKey;
  totalBlocks: number;
  doneBlocks: number;
  missedBlocks: number;
  adherencePct: number | null; // null if no tracked activity & future day
  workouts: WorkoutLog[];
  studyTests: StudyHistoryRecord[];
  topicNum: number;
}

export function formatYearMonthTitle(year: number, monthIndex0: number): string {
  const safeMonth = ((monthIndex0 % 12) + 12) % 12;
  return `${MONTH_NAMES_ES[safeMonth]} ${year}`;
}

export function shiftYearMonth(
  year: number,
  monthIndex0: number,
  deltaMonths: number
): { year: number; monthIndex0: number } {
  const dt = new Date(Date.UTC(year, monthIndex0 + deltaMonths, 1, 12, 0, 0));
  return {
    year: dt.getUTCFullYear(),
    monthIndex0: dt.getUTCMonth(),
  };
}

export function getDayKeyFromIsoUtc(dateIso: string): DayKey {
  const [y, m, d] = dateIso.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0));
  const jsDay = dt.getUTCDay(); // 0=Sun..6=Sat
  const mon0 = jsDay === 0 ? 6 : jsDay - 1;
  return ORDERED_DAY_KEYS[mon0] || 'lunes';
}

function formatUtcIso(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns the 7 ISO dates (Monday..Sunday) for the week containing `todayIso`.
 */
export function getCurrentWeekDateMap(todayIso: string): Record<DayKey, string> {
  const map = {} as Record<DayKey, string>;
  for (const dk of ORDERED_DAY_KEYS) {
    map[dk] = getDateIsoForCurrentWeekDay(dk, todayIso);
  }
  return map;
}

/**
 * Builds a Monday-first calendar grid (35 or 42 cells) for the given year & 0-based month.
 */
export function buildMonthCalendarGrid(
  year: number,
  monthIndex0: number,
  todayIso: string
): MonthCalendarCell[] {
  const currentWeekDates = new Set(Object.values(getCurrentWeekDateMap(todayIso)));

  const firstOfMonth = new Date(Date.UTC(year, monthIndex0, 1, 12, 0, 0));
  const firstJsDay = firstOfMonth.getUTCDay(); // 0=Sun..6=Sat
  const leadingEmpty = firstJsDay === 0 ? 6 : firstJsDay - 1;

  const daysInMonth = new Date(Date.UTC(year, monthIndex0 + 1, 0, 12, 0, 0)).getUTCDate();
  const totalNeeded = leadingEmpty + daysInMonth;
  const totalCells = totalNeeded <= 35 ? 35 : 42;

  const startDate = new Date(Date.UTC(year, monthIndex0, 1 - leadingEmpty, 12, 0, 0));
  const cells: MonthCalendarCell[] = [];

  for (let i = 0; i < totalCells; i += 1) {
    const dt = new Date(startDate.getTime() + i * 86_400_000);
    const dateIso = formatUtcIso(dt);
    const jsDay = dt.getUTCDay();
    const mon0 = jsDay === 0 ? 6 : jsDay - 1;
    const dayKey = ORDERED_DAY_KEYS[mon0] || 'lunes';

    cells.push({
      dateIso,
      dayNumber: dt.getUTCDate(),
      inCurrentMonth: dt.getUTCMonth() === monthIndex0 && dt.getUTCFullYear() === year,
      isToday: dateIso === todayIso,
      dayKey,
      inCurrentWeek: currentWeekDates.has(dateIso),
    });
  }

  return cells;
}

/**
 * Aggregates live schedule, adherence history, workout logs, study tests,
 * and assigned Edupol topic for any calendar date.
 */
export function buildDayCrossAppSummary(params: {
  dateIso: string;
  todayIso: string;
  schedule: WeeklyScheduleData;
  logs: WorkoutLog[];
  studyHistory: StudyHistoryRecord[];
  customTopics?: Partial<Record<DayKey, number>>;
}): DayCrossAppSummary {
  const { dateIso, todayIso, schedule, logs, studyHistory, customTopics } = params;
  const dayKey = getDayKeyFromIsoUtc(dateIso);
  const currentWeekMap = getCurrentWeekDateMap(todayIso);
  const isCurrentWeekDay = currentWeekMap[dayKey] === dateIso;

  const liveBlocks = schedule.days[dayKey] || [];
  const historyEntry = schedule.dailyHistory?.[dateIso];

  let totalBlocks = liveBlocks.length;
  let doneBlocks = 0;
  let missedBlocks = 0;
  let adherencePct: number | null = null;

  if (isCurrentWeekDay) {
    const liveEntry = buildDayHistoryEntry(dateIso, liveBlocks);
    totalBlocks = liveEntry.total;
    doneBlocks = liveEntry.done;
    missedBlocks = liveEntry.missed;
    if (doneBlocks > 0 || missedBlocks > 0 || dateIso <= todayIso) {
      adherencePct = totalBlocks > 0 ? Math.round((doneBlocks / totalBlocks) * 100) : 0;
    }
  } else if (historyEntry) {
    totalBlocks = Math.max(historyEntry.total, historyEntry.done + historyEntry.missed);
    doneBlocks = historyEntry.done;
    missedBlocks = historyEntry.missed;
    adherencePct = totalBlocks > 0 ? Math.round((doneBlocks / totalBlocks) * 100) : 0;
  }

  const workouts = logs.filter((l) => l.date === dateIso);
  const studyTests = studyHistory.filter((h) => String(h.date || '').slice(0, 10) === dateIso);
  const topicNum =
    (isCurrentWeekDay && customTopics?.[dayKey]) || getDefaultTopicNumberForDay(dayKey, dateIso);

  return {
    dateIso,
    dayKey,
    totalBlocks,
    doneBlocks,
    missedBlocks,
    adherencePct,
    workouts,
    studyTests,
    topicNum,
  };
}
