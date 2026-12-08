import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BodyWeightEntry, DayKey } from '../types/training';
import type { WeeklyScheduleData } from '../types/schedule';
import {
  DEFAULT_REMINDER_SETTINGS,
  evaluateScheduleReminders,
  getNextUpcomingReminderText,
  sendBrowserNotification,
  type DueReminder,
  type ReminderSettings,
} from '../utils/notifications';
import { getDayKeyFromDate, getTodayISO } from '../utils/trainingMath';

const SETTINGS_KEY = 'plan_cnp_reminder_settings_v1';
const SENT_KEYS_KEY = 'plan_cnp_reminder_sent_v1';

function loadSettings(): ReminderSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_REMINDER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<ReminderSettings>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      preSession30Min:
        typeof parsed.preSession30Min === 'boolean' ? parsed.preSession30Min : true,
      fridayWeighIn: typeof parsed.fridayWeighIn === 'boolean' ? parsed.fridayWeighIn : true,
      fridayTime: typeof parsed.fridayTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.fridayTime)
        ? parsed.fridayTime
        : '08:00',
    };
  } catch {
    return DEFAULT_REMINDER_SETTINGS;
  }
}

function loadSentKeys(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(SENT_KEYS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, boolean>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function trimSentKeys(map: Record<string, boolean>): Record<string, boolean> {
  const keys = Object.keys(map).slice(-120);
  const out: Record<string, boolean> = {};
  for (const k of keys) out[k] = true;
  return out;
}

export function useReminders(
  weeklySchedule: WeeklyScheduleData,
  weights: BodyWeightEntry[]
) {
  const [settings, setSettings] = useState<ReminderSettings>(() => loadSettings());
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() => {
    try {
      if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
      return Notification.permission;
    } catch {
      return 'unsupported';
    }
  });
  const [activeBanner, setActiveBanner] = useState<DueReminder | null>(null);

  const sentKeysRef = useRef<Record<string, boolean>>(loadSentKeys());
  const scheduleRef = useRef(weeklySchedule);
  scheduleRef.current = weeklySchedule;
  const weightsRef = useRef(weights);
  weightsRef.current = weights;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const updateSettings = useCallback((patch: Partial<ReminderSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota issues
      }
      return next;
    });
  }, []);

  const requestNotificationPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPermission('unsupported');
      return 'unsupported' as const;
    }
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      return result;
    } catch {
      return permission;
    }
  }, [permission]);

  const sendTestNotification = useCallback(async (): Promise<boolean> => {
    if (permission !== 'granted') {
      const res = await requestNotificationPermission();
      if (res !== 'granted') {
        setActiveBanner({
          key: `test_${Date.now()}`,
          kind: 'session_30m',
          title: 'Aviso de prueba · Plan CNP',
          body: 'Los avisos 30 min antes de cada sesión y los viernes de pesaje están activos dentro de la app.',
        });
        return false;
      }
    }
    const delivered = await sendBrowserNotification(
      'Plan CNP · Notificaciones activas',
      'Te avisaremos 30 min antes de cada sesión del horario y cada viernes para pesarte.',
      'plan_cnp_test'
    );
    setActiveBanner({
      key: `test_${Date.now()}`,
      kind: 'session_30m',
      title: 'Aviso de prueba enviado',
      body: 'Recibirás recordatorios 30 min antes de cada bloque y cada viernes para tu pesaje en ayunas.',
    });
    return delivered;
  }, [permission, requestNotificationPermission]);

  const runCheck = useCallback(() => {
    const now = new Date();
    const todayIso = getTodayISO();
    const todayKey: DayKey = getDayKeyFromDate(todayIso);
    const blocks = scheduleRef.current.days[todayKey] || [];
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const hasLoggedWeightToday = weightsRef.current.some((w) => w.date === todayIso);

    const due = evaluateScheduleReminders({
      blocks,
      todayIso,
      dayOfWeek: now.getDay(),
      nowMinutes,
      settings: settingsRef.current,
      sentKeys: sentKeysRef.current,
      hasLoggedWeightToday,
    });

    if (due.length === 0) return;

    const updatedSent = { ...sentKeysRef.current };
    for (const item of due) {
      updatedSent[item.key] = true;
      void sendBrowserNotification(item.title, item.body, item.key);
    }
    sentKeysRef.current = trimSentKeys(updatedSent);
    try {
      window.localStorage.setItem(SENT_KEYS_KEY, JSON.stringify(sentKeysRef.current));
    } catch {
      // Ignore quota issues
    }
    setActiveBanner(due[0]);
  }, []);

  useEffect(() => {
    runCheck();
    const id = window.setInterval(runCheck, 30_000);
    return () => window.clearInterval(id);
  }, [runCheck, settings.enabled, settings.preSession30Min, settings.fridayWeighIn, settings.fridayTime]);

  const nextUpcomingText = useMemo(() => {
    const now = new Date();
    const todayKey: DayKey = getDayKeyFromDate(getTodayISO());
    const blocks = weeklySchedule.days[todayKey] || [];
    return getNextUpcomingReminderText(
      blocks,
      now.getHours() * 60 + now.getMinutes(),
      settings
    );
  }, [weeklySchedule, settings]);

  return {
    settings,
    permission,
    activeBanner,
    nextUpcomingText,
    updateSettings,
    requestNotificationPermission,
    sendTestNotification,
    dismissBanner: () => setActiveBanner(null),
  };
}
