import type { ScheduleBlock } from '../types/schedule';
import { getBlockStatus } from './scheduleMetrics';
import { timeToMinutes } from './scheduleUtils';

export interface ReminderSettings {
  enabled: boolean;
  preSession30Min: boolean;
  fridayWeighIn: boolean;
  fridayTime: string; // HH:MM, default '08:00'
  sundayScheduleUpdate: boolean;
  sundayScheduleTime: string; // HH:MM, default '18:00'
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: true,
  preSession30Min: true,
  fridayWeighIn: true,
  fridayTime: '08:00',
  sundayScheduleUpdate: true,
  sundayScheduleTime: '18:00',
};

export type ReminderKind =
  | 'session_30m'
  | 'friday_weigh_in'
  | 'sunday_schedule_update'
  | 'monday_schedule_followup';

export interface DueReminder {
  key: string;
  kind: ReminderKind;
  title: string;
  body: string;
  startTime?: string;
  blockId?: string;
  targetWeekIso?: string;
}

/**
 * Pure UTC-safe YYYY-MM-DD day offset helper (immune to local DST shifts).
 */
export function addDaysToIso(isoDate: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  const dt = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays)
  );
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns the Monday ISO date (`YYYY-MM-DD`) identifying the schedule week being managed:
 * - On Sunday (`dayOfWeek === 0`): tomorrow's Monday (next week's schedule).
 * - On Monday (`dayOfWeek === 1`): today's Monday (this week's schedule, same key as yesterday Sunday!).
 * - On Tuesday..Saturday (`2..6`): this week's Monday (so mid-week tweaks never falsely satisfy next Sunday's prompt).
 */
export function getTargetScheduleWeekMondayIso(
  todayIso: string,
  dayOfWeek: number
): string {
  if (dayOfWeek === 0) return addDaysToIso(todayIso, 1);
  if (dayOfWeek === 1) return todayIso;
  return addDaysToIso(todayIso, -(dayOfWeek - 1));
}

export interface EvaluateRemindersInput {
  blocks: ScheduleBlock[];
  todayIso: string;
  dayOfWeek: number; // JS getDay(): 0=Sun, 1=Mon, ..., 5=Fri, 6=Sat
  nowMinutes: number; // 0..1439
  settings: ReminderSettings;
  sentKeys: Record<string, boolean>;
  hasLoggedWeightToday: boolean;
  hasUpdatedScheduleForTargetWeek?: boolean;
}

export function evaluateScheduleReminders(input: EvaluateRemindersInput): DueReminder[] {
  const {
    blocks,
    todayIso,
    dayOfWeek,
    nowMinutes,
    settings,
    sentKeys,
    hasLoggedWeightToday,
    hasUpdatedScheduleForTargetWeek = false,
  } = input;

  if (!settings.enabled) return [];
  const due: DueReminder[] = [];
  const targetWeekIso = getTargetScheduleWeekMondayIso(todayIso, dayOfWeek);

  // 1) Monday urgent follow-up if Sunday's schedule update was not done
  if (
    settings.sundayScheduleUpdate &&
    dayOfWeek === 1 &&
    !hasUpdatedScheduleForTargetWeek
  ) {
    const key = `monday_schedule_${targetWeekIso}`;
    if (!sentKeys[key]) {
      due.push({
        key,
        kind: 'monday_schedule_followup',
        title: 'Pendiente actualizar los horarios de esta semana · Plan CNP',
        body: 'Ayer domingo no actualizaste los horarios de la semana. Revísalos ahora para empezar el lunes con todo organizado.',
        targetWeekIso,
      });
    }
  }

  // 2) Sunday notification to prepare next week's schedule
  if (
    settings.sundayScheduleUpdate &&
    dayOfWeek === 0 &&
    !hasUpdatedScheduleForTargetWeek
  ) {
    const sundayTargetMin = timeToMinutes(settings.sundayScheduleTime || '18:00');
    if (nowMinutes >= sundayTargetMin) {
      const key = `sunday_schedule_${targetWeekIso}`;
      if (!sentKeys[key]) {
        due.push({
          key,
          kind: 'sunday_schedule_update',
          title: 'Actualiza los horarios de la semana siguiente · Plan CNP',
          body: 'Es domingo: organiza y actualiza tus bloques de estudio, entrenamiento y comidas para la próxima semana.',
          startTime: settings.sundayScheduleTime || '18:00',
          targetWeekIso,
        });
      }
    }
  }

  // 3) 30-min pre-session reminders for today's pending schedule blocks
  if (settings.preSession30Min) {
    for (const blk of blocks) {
      const status = getBlockStatus(blk);
      if (status === 'done' || status === 'missed') continue;
      const startMin = timeToMinutes(blk.start);
      const delta = startMin - nowMinutes;
      if (delta >= 1 && delta <= 30) {
        const key = `sess_${todayIso}_${blk.id}_${blk.start}`;
        if (!sentKeys[key]) {
          due.push({
            key,
            kind: 'session_30m',
            title: `En ${delta} min (${blk.start}) · ${blk.title}`,
            body: blk.note || 'Prepárate para tu próxima sesión del horario Plan CNP.',
            startTime: blk.start,
            blockId: blk.id,
          });
        }
      }
    }
  }

  // 4) Friday morning weigh-in reminder
  if (settings.fridayWeighIn && dayOfWeek === 5 && !hasLoggedWeightToday) {
    const fridayTargetMin = timeToMinutes(settings.fridayTime || '08:00');
    if (nowMinutes >= fridayTargetMin) {
      const key = `friday_weight_${todayIso}`;
      if (!sentKeys[key]) {
        due.push({
          key,
          kind: 'friday_weigh_in',
          title: 'Pesaje semanal de viernes · Plan CNP',
          body: 'Toca pesarse en ayunas e introducir tu peso en Progreso para mantener actualizado tu plan.',
          startTime: settings.fridayTime || '08:00',
        });
      }
    }
  }

  return due;
}

export interface MondayModalCheckInput {
  dayOfWeek: number;
  settings: ReminderSettings;
  hasUpdatedScheduleForTargetWeek: boolean;
  snoozedThisSession: boolean;
}

/**
 * Determines whether the Monday startup modal should appear immediately upon opening the app.
 */
export function shouldShowMondayScheduleModal(input: MondayModalCheckInput): boolean {
  const {
    dayOfWeek,
    settings,
    hasUpdatedScheduleForTargetWeek,
    snoozedThisSession,
  } = input;
  if (!settings.enabled || !settings.sundayScheduleUpdate) return false;
  if (dayOfWeek !== 1) return false;
  if (hasUpdatedScheduleForTargetWeek) return false;
  if (snoozedThisSession) return false;
  return true;
}

export function getNextUpcomingReminderText(
  blocks: ScheduleBlock[],
  nowMinutes: number,
  settings: ReminderSettings,
  dayOfWeek?: number
): string {
  if (!settings.enabled) return 'Notificaciones pausadas.';
  if (settings.preSession30Min) {
    const upcoming = blocks
      .filter((b) => {
        const st = getBlockStatus(b);
        return st === 'pending' && timeToMinutes(b.start) > nowMinutes;
      })
      .sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start))[0];

    if (upcoming) {
      const alertMin = Math.max(0, timeToMinutes(upcoming.start) - 30);
      const hh = String(Math.floor(alertMin / 60)).padStart(2, '0');
      const mm = String(alertMin % 60).padStart(2, '0');
      return `Próximo aviso a las ${hh}:${mm} (30 min antes de «${upcoming.title}» a las ${upcoming.start}).`;
    }
  }
  if (settings.sundayScheduleUpdate && (dayOfWeek === 0 || dayOfWeek === 6)) {
    return `Próximo recordatorio de horarios: Domingo a las ${settings.sundayScheduleTime || '18:00'}.`;
  }
  if (settings.fridayWeighIn) {
    return `Próximo recordatorio de pesaje: Viernes a las ${settings.fridayTime || '08:00'}.`;
  }
  if (settings.sundayScheduleUpdate) {
    return `Recordatorio semanal de horarios: Domingos a las ${settings.sundayScheduleTime || '18:00'}.`;
  }
  return 'Sin avisos pendientes hoy.';
}

export async function sendBrowserNotification(
  title: string,
  body: string,
  tag: string
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag,
        });
        return true;
      }
    }
  } catch {
    // Fallback to Window Notification
  }

  try {
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      tag,
    });
    return true;
  } catch {
    return false;
  }
}
