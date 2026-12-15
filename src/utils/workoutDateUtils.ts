import type { DayKey, WorkoutLog } from '../types/training';
import { getDayKeyFromDate } from './trainingMath';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DAY_KEY_LABELS_ES: Record<DayKey, string> = {
  lunes: 'Lun',
  martes: 'Mar',
  miercoles: 'Mié',
  jueves: 'Jue',
  viernes: 'Vie',
  sabado: 'Sáb',
  domingo: 'Dom',
};

/**
 * Validates a YYYY-MM-DD calendar date string strictly (rejects e.g. 2026-02-30).
 */
export function isValidIsoCalendarDate(dateStr: string): boolean {
  const trimmed = String(dateStr || '').trim();
  if (!ISO_DATE_RE.test(trimmed)) return false;
  const [y, m, d] = trimmed.split('-').map(Number);
  if (y < 2020 || y > 2035 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const probe = new Date(y, m - 1, d);
  return (
    probe.getFullYear() === y &&
    probe.getMonth() === m - 1 &&
    probe.getDate() === d
  );
}

/**
 * Shifts a YYYY-MM-DD calendar date by `offsetDays` (e.g. -1 for yesterday).
 */
export function shiftIsoCalendarDate(baseIso: string, offsetDays: number): string {
  const safeBase = isValidIsoCalendarDate(baseIso) ? baseIso.trim() : '2026-01-01';
  const [y, m, d] = safeBase.split('-').map(Number);
  const dt = new Date(y, m - 1, d + Math.trunc(offsetDays));
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Formats a short Spanish weekday + DD/MM/YYYY label, e.g. "Lun 14/12/2026".
 */
export function formatWeekdayShortDateES(isoDate: string): string {
  const trimmed = String(isoDate || '').trim();
  if (!isValidIsoCalendarDate(trimmed)) return trimmed;
  const dayKey = getDayKeyFromDate(trimmed);
  const [y, m, d] = trimmed.split('-');
  return `${DAY_KEY_LABELS_ES[dayKey]} ${d}/${m}/${y}`;
}

/**
 * Pure update helper: changes a registered workout's date + derived dayKey
 * and returns the updated workout and chronologically sorted log array.
 * Returns null if the date is invalid, the workout isn't found, or the date didn't change.
 */
export function applyWorkoutDateChange(
  logs: WorkoutLog[],
  logId: string,
  newDateIso: string
): { updatedLog: WorkoutLog; nextLogs: WorkoutLog[] } | null {
  const safeDate = String(newDateIso || '').trim();
  if (!isValidIsoCalendarDate(safeDate)) return null;

  const existing = logs.find((item) => item.id === logId);
  if (!existing) return null;

  const nextDayKey = getDayKeyFromDate(safeDate);
  if (existing.date === safeDate && existing.dayKey === nextDayKey) {
    return null;
  }

  const updatedLog: WorkoutLog = {
    ...existing,
    date: safeDate,
    dayKey: nextDayKey,
  };

  const nextLogs = logs
    .map((item) => (item.id === logId ? updatedLog : item))
    .sort((a, b) => b.date.localeCompare(a.date));

  return { updatedLog, nextLogs };
}
