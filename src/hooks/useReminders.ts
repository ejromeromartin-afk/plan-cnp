import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BodyWeightEntry, DayKey } from '../types/training';
import type { WeeklyScheduleData } from '../types/schedule';
import {
  DEFAULT_REMINDER_SETTINGS,
  evaluateScheduleReminders,
  getNextUpcomingReminderText,
  getTargetScheduleWeekMondayIso,
  sendBrowserNotification,
  shouldShowMondayScheduleModal,
  type DueReminder,
  type ReminderSettings,
} from '../utils/notifications';
import { getDayKeyFromDate, getTodayISO } from '../utils/trainingMath';

const SETTINGS_KEY = 'plan_cnp_reminder_settings_v1';
const SENT_KEYS_KEY = 'plan_cnp_reminder_sent_v1';
const UPDATED_SCHEDULE_WEEKS_KEY = 'plan_cnp_schedule_updated_weeks_v1';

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
      fridayTime:
        typeof parsed.fridayTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.fridayTime)
          ? parsed.fridayTime
          : '08:00',
      sundayScheduleUpdate:
        typeof parsed.sundayScheduleUpdate === 'boolean'
          ? parsed.sundayScheduleUpdate
          : true,
      sundayScheduleTime:
        typeof parsed.sundayScheduleTime === 'string' &&
        /^\d{2}:\d{2}$/.test(parsed.sundayScheduleTime)
          ? parsed.sundayScheduleTime
          : '18:00',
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

function loadUpdatedScheduleWeeks(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(UPDATED_SCHEDULE_WEEKS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, boolean>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function trimKeyMap(map: Record<string, boolean>, maxEntries = 120): Record<string, boolean> {
  const keys = Object.keys(map).slice(-maxEntries);
  const out: Record<string, boolean> = {};
  for (const k of keys) out[k] = true;
  return out;
}

export function useReminders(
  weeklySchedule: WeeklyScheduleData,
  weights: BodyWeightEntry[],
  scheduleStructureVersion = 0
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
  const [updatedScheduleWeeks, setUpdatedScheduleWeeks] = useState<Record<string, boolean>>(() =>
    loadUpdatedScheduleWeeks()
  );
  const [mondayModalSnoozed, setMondayModalSnoozed] = useState(false);

  const sentKeysRef = useRef<Record<string, boolean>>(loadSentKeys());
  const updatedScheduleWeeksRef = useRef<Record<string, boolean>>(updatedScheduleWeeks);
  updatedScheduleWeeksRef.current = updatedScheduleWeeks;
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

  const markWeeklyScheduleUpdated = useCallback(() => {
    const now = new Date();
    const todayIso = getTodayISO();
    const targetWeekIso = getTargetScheduleWeekMondayIso(todayIso, now.getDay());

    setUpdatedScheduleWeeks((prev) => {
      if (prev[targetWeekIso]) return prev;
      const next = trimKeyMap({ ...prev, [targetWeekIso]: true }, 30);
      updatedScheduleWeeksRef.current = next;
      try {
        window.localStorage.setItem(UPDATED_SCHEDULE_WEEKS_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota issues
      }
      return next;
    });

    // Clear any active Sunday or Monday schedule-update banner immediately
    setActiveBanner((prev) =>
      prev &&
      (prev.kind === 'sunday_schedule_update' || prev.kind === 'monday_schedule_followup')
        ? null
        : prev
    );
  }, []);

  // Automatically satisfy the Sunday/Monday schedule reminder when the user edits their weekly schedule
  useEffect(() => {
    if (scheduleStructureVersion > 0) {
      markWeeklyScheduleUpdated();
    }
  }, [scheduleStructureVersion, markWeeklyScheduleUpdated]);

  const snoozeMondayScheduleModal = useCallback(() => {
    setMondayModalSnoozed(true);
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
          body: 'Los avisos 30 min antes de cada sesión, los viernes de pesaje y los domingos para actualizar horarios están activos.',
        });
        return false;
      }
    }
    const delivered = await sendBrowserNotification(
      'Plan CNP · Notificaciones activas',
      'Te avisaremos 30 min antes de cada sesión, cada viernes para pesarte y cada domingo para actualizar horarios.',
      'plan_cnp_test'
    );
    setActiveBanner({
      key: `test_${Date.now()}`,
      kind: 'session_30m',
      title: 'Aviso de prueba enviado',
      body: 'Recibirás avisos 30 min antes de cada bloque, los viernes de pesaje y los domingos para actualizar horarios.',
    });
    return delivered;
  }, [permission, requestNotificationPermission]);

  const runCheck = useCallback(() => {
    const now = new Date();
    const todayIso = getTodayISO();
    const dayOfWeek = now.getDay();
    const todayKey: DayKey = getDayKeyFromDate(todayIso);
    const blocks = scheduleRef.current.days[todayKey] || [];
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const hasLoggedWeightToday = weightsRef.current.some((w) => w.date === todayIso);
    const targetWeekIso = getTargetScheduleWeekMondayIso(todayIso, dayOfWeek);
    const hasUpdatedScheduleForTargetWeek = Boolean(
      updatedScheduleWeeksRef.current[targetWeekIso]
    );

    const due = evaluateScheduleReminders({
      blocks,
      todayIso,
      dayOfWeek,
      nowMinutes,
      settings: settingsRef.current,
      sentKeys: sentKeysRef.current,
      hasLoggedWeightToday,
      hasUpdatedScheduleForTargetWeek,
    });

    if (due.length === 0) return;

    const updatedSent = { ...sentKeysRef.current };
    for (const item of due) {
      updatedSent[item.key] = true;
      void sendBrowserNotification(item.title, item.body, item.key);
    }
    sentKeysRef.current = trimKeyMap(updatedSent, 120);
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
  }, [
    runCheck,
    settings.enabled,
    settings.preSession30Min,
    settings.fridayWeighIn,
    settings.fridayTime,
    settings.sundayScheduleUpdate,
    settings.sundayScheduleTime,
  ]);

  const nowDate = new Date();
  const todayIso = getTodayISO();
  const todayDow = nowDate.getDay();
  const currentTargetWeekIso = getTargetScheduleWeekMondayIso(todayIso, todayDow);
  const hasUpdatedScheduleForTargetWeek = Boolean(
    updatedScheduleWeeks[currentTargetWeekIso]
  );

  const mondayScheduleModalOpen = shouldShowMondayScheduleModal({
    dayOfWeek: todayDow,
    settings,
    hasUpdatedScheduleForTargetWeek,
    snoozedThisSession: mondayModalSnoozed,
  });

  const nextUpcomingText = useMemo(() => {
    const now = new Date();
    const todayKey: DayKey = getDayKeyFromDate(getTodayISO());
    const blocks = weeklySchedule.days[todayKey] || [];
    return getNextUpcomingReminderText(
      blocks,
      now.getHours() * 60 + now.getMinutes(),
      settings,
      now.getDay()
    );
  }, [weeklySchedule, settings]);

  return {
    settings,
    permission,
    activeBanner,
    mondayScheduleModalOpen,
    hasUpdatedScheduleForTargetWeek,
    nextUpcomingText,
    updateSettings,
    markWeeklyScheduleUpdated,
    snoozeMondayScheduleModal,
    requestNotificationPermission,
    sendTestNotification,
    dismissBanner: () => setActiveBanner(null),
  };
}
