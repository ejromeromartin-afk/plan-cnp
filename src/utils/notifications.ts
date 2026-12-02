import type { ScheduleBlock } from '../types/schedule';
import { getBlockStatus } from './scheduleMetrics';
import { timeToMinutes } from './scheduleUtils';

export interface ReminderSettings {
  enabled: boolean;
  preSession30Min: boolean;
  fridayWeighIn: boolean;
  fridayTime: string; // HH:MM, default '08:00'
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: true,
  preSession30Min: true,
  fridayWeighIn: true,
  fridayTime: '08:00',
};

export interface DueReminder {
  key: string;
  kind: 'session_30m' | 'friday_weigh_in';
  title: string;
  body: string;
  startTime?: string;
  blockId?: string;
}

export interface EvaluateRemindersInput {
  blocks: ScheduleBlock[];
  todayIso: string;
  dayOfWeek: number; // JS getDay(): 0=Sun, ..., 5=Fri, 6=Sat
  nowMinutes: number; // 0..1439
  settings: ReminderSettings;
  sentKeys: Record<string, boolean>;
  hasLoggedWeightToday: boolean;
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
  } = input;

  if (!settings.enabled) return [];
  const due: DueReminder[] = [];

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

export function getNextUpcomingReminderText(
  blocks: ScheduleBlock[],
  nowMinutes: number,
  settings: ReminderSettings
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
  if (settings.fridayWeighIn) {
    return `Próximo recordatorio de pesaje: Viernes a las ${settings.fridayTime || '08:00'}.`;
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
